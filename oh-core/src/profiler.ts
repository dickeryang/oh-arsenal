import type {
  ProfilerConfig,
  ProfilerRecord,
  ProfilerStat,
  ProfilerAlert,
  ProfilerSnapshot,
} from './profiler-types';

/**
 * 默认高精度时间源（优先 performance.now，回退 Date.now）
 *
 * 仅在未注入 timeSource 时使用；实例化后可通过配置覆盖（测试注入确定性时钟）。
 */
function defaultTimeSource(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

/**
 * 计算分位数（线性插值法，与主流 APM 对齐）
 *
 * @param sorted - 已升序排列的耗时数组
 * @param p - 分位（0-100）
 */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const rank = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  if (lower === upper) return sorted[lower];
  const weight = rank - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

/**
 * Profiler 性能基准工具
 *
 * 提供操作计时、聚合统计（avg/min/max/P95/P99）与阈值告警。
 * 单例模式，四模块共享；也可创建独立实例用于测试。
 *
 * @example
 * ```typescript
 * import { Profiler } from '@oh-arsenal/core';
 *
 * // 配置阈值
 * Profiler.configure({ defaultThreshold: 5, thresholds: { 'resolve:database': 10 } });
 *
 * // 包裹计时
 * const db = Profiler.time('resolve:database', 'inject', () => {
 *   return container.resolve('database');
 * });
 *
 * // 手动计时（异步场景）
 * const stop = Profiler.start('fetchCount', 'state');
 * await api.fetchCount();
 * stop();
 *
 * // 查看统计
 * console.log(Profiler.getStats());       // ProfilerStat[]
 * console.log(Profiler.getAlerts());     // ProfilerAlert[]
 * ```
 */
class ProfilerImpl {
  private config: Required<Omit<ProfilerConfig, 'thresholds' | 'onAlert' | 'timeSource'>> &
    Pick<ProfilerConfig, 'thresholds' | 'onAlert'> & { timeSource: () => number };
  private records: ProfilerRecord[] = [];
  private alerts: ProfilerAlert[] = [];
  /** 按 operation 分组的耗时数组（用于分位数计算） */
  private durations: Map<string, number[]> = new Map();
  /** 按 operation 分组的聚合统计 */
  private statsMap: Map<string, ProfilerStat> = new Map();
  /** 进行中的手动计时（start/stop 配对） */
  private pendingTimers: Map<string, { startTime: number; module: string }> = new Map();
  /** 告警防抖：同一 operation 在冷却期（1s）内不重复告警 */
  private alertCooldown: Map<string, number> = new Map();
  private static readonly ALERT_COOLDOWN_MS = 1000;

  constructor(config: ProfilerConfig = {}) {
    this.config = {
      enabled: config.enabled ?? true,
      defaultThreshold: config.defaultThreshold ?? 0,
      thresholds: config.thresholds ?? {},
      maxRecords: config.maxRecords ?? 200,
      maxAlerts: config.maxAlerts ?? 50,
      onAlert: config.onAlert,
      recordDetail: config.recordDetail ?? true,
      timeSource: config.timeSource ?? defaultTimeSource,
    };
  }

  /**
   * 获取当前时间（实例方法，使用注入的 timeSource）
   *
   * 测试时可注入确定性时钟；生产环境默认 performance.now。
   */
  private now(): number {
    return this.config.timeSource();
  }

  // ========== 计时 API ==========

  /**
   * 包裹同步操作计时
   *
   * @param operation - 操作标识
   * @param module - 来源模块
   * @param fn - 被计时函数
   * @returns fn 的返回值
   *
   * @example
   * ```typescript
   * const db = Profiler.time('resolve:database', 'inject', () => container.resolve('database'));
   * ```
   */
  time<T>(operation: string, module: string, fn: () => T): T {
    if (!this.config.enabled) return fn();

    const startTime = this.now();
    try {
      return fn();
    } finally {
      this.record(operation, module, this.now() - startTime);
    }
  }

  /**
   * 异步包裹计时（自动 await）
   *
   * @param operation - 操作标识
   * @param module - 来源模块
   * @param fn - 被计时异步函数
   * @returns fn 的返回值（Promise）
   *
   * @example
   * ```typescript
   * await Profiler.timeAsync('fetchCount', 'state', () => api.fetchCount());
   * ```
   */
  async timeAsync<T>(operation: string, module: string, fn: () => Promise<T>): Promise<T> {
    if (!this.config.enabled) return fn();

    const startTime = this.now();
    try {
      return await fn();
    } finally {
      this.record(operation, module, this.now() - startTime);
    }
  }

  /**
   * 开始手动计时（与 stop 配对，适用于无法包裹的场景）
   *
   * @param operation - 操作标识
   * @param module - 来源模块
   * @returns 计时 token（传给 stop 完成计时）
   *
   * @example
   * ```typescript
   * const token = Profiler.start('persist:userStore', 'persist');
   * await persistor.persist(state);
   * Profiler.stop(token);
   * ```
   */
  start(operation: string, module: string): string {
    const token = `${operation}::${module}::${this.now()}::${Math.random().toString(36).slice(2, 8)}`;
    if (this.config.enabled) {
      this.pendingTimers.set(token, { startTime: this.now(), module });
    }
    return token;
  }

  /**
   * 结束手动计时（记录耗时）
   *
   * @param token - start 返回的计时 token
   *
   * @example
   * ```typescript
   * Profiler.stop(Profiler.start('op', 'mod')); // 立即结束（耗时≈0）
   * ```
   */
  stop(token: string): void {
    const pending = this.pendingTimers.get(token);
    if (!pending) return;
    this.pendingTimers.delete(token);
    if (this.config.enabled) {
      this.record(this.operationOf(token), pending.module, this.now() - pending.startTime);
    }
  }

  /**
   * 从 token 提取 operation 标识
   */
  private operationOf(token: string): string {
    // token 格式: operation::module::timestamp::random
    const parts = token.split('::');
    return parts.slice(0, -3).join('::') || token;
  }

  // ========== 记录与统计 ==========

  /**
   * 记录一次计时（内部方法）
   *
   * 健壮性：校验 duration 有效性（NaN/Infinity/负值一律钳制为 0），
   * 防止异常 timeSource 污染统计（avg/min/max 变为 NaN 或 Infinity）。
   */
  private record(operation: string, module: string, duration: number): void {
    // 耗时有效性校验：非有限数或负值钳制为 0（时钟回拨/异常时间源防护）
    const safeDuration = Number.isFinite(duration) && duration >= 0 ? duration : 0;

    const threshold = this.thresholdOf(operation);
    const exceeded = threshold > 0 && safeDuration > threshold;

    // 1. 详细记录（环形缓冲，可关闭节省内存）
    if (this.config.recordDetail) {
      const endTime = this.now();
      this.records.push({
        operation,
        module,
        duration: safeDuration,
        startTime: endTime - safeDuration,
        endTime,
        exceeded,
        threshold,
      });
      if (this.records.length > this.config.maxRecords) {
        this.records.shift();
      }
    }

    // 2. 耗时数组（分位数计算用，上限与 maxRecords 一致）
    let durations = this.durations.get(operation);
    if (!durations) {
      durations = [];
      this.durations.set(operation, durations);
    }
    durations.push(safeDuration);
    if (durations.length > this.config.maxRecords) {
      durations.shift();
    }

    // 3. 更新聚合统计
    this.updateStat(operation, module, safeDuration, exceeded);

    // 4. 阈值告警（带冷却防抖）
    if (exceeded) {
      this.maybeAlert(operation, module, safeDuration, threshold);
    }
  }

  /**
   * 更新聚合统计
   */
  private updateStat(operation: string, module: string, duration: number, exceeded: boolean): void {
    let stat = this.statsMap.get(operation);
    if (!stat) {
      stat = {
        operation,
        module,
        count: 0,
        totalDuration: 0,
        avgDuration: 0,
        minDuration: Infinity,
        maxDuration: 0,
        p95Duration: 0,
        p99Duration: 0,
        exceededCount: 0,
        lastTimestamp: 0,
      };
      this.statsMap.set(operation, stat);
    }

    stat.count++;
    stat.totalDuration += duration;
    stat.avgDuration = stat.totalDuration / stat.count;
    stat.minDuration = Math.min(stat.minDuration, duration);
    stat.maxDuration = Math.max(stat.maxDuration, duration);
    if (exceeded) stat.exceededCount++;
    stat.lastTimestamp = this.now();

    // 分位数从耗时数组重算（O(n log n)，n 上限 200 可接受）
    const durations = this.durations.get(operation);
    if (durations && durations.length > 1) {
      const sorted = [...durations].sort((a, b) => a - b);
      stat.p95Duration = percentile(sorted, 95);
      stat.p99Duration = percentile(sorted, 99);
    } else if (durations && durations.length === 1) {
      stat.p95Duration = durations[0];
      stat.p99Duration = durations[0];
    }
  }

  /**
   * 阈值告警（冷却期内同一 operation 不重复告警）
   *
   * 健壮性：用 undefined 区分「从未告警」（立即放行）与「刚告警过」（冷却拦截）。
   * 旧实现 `?? 0` 会把首次告警误判为冷却期内（now() - 0 < 1000 恒成立），
   * 导致首次告警永远被跳过。
   */
  private maybeAlert(operation: string, module: string, duration: number, threshold: number): void {
    const lastAlert = this.alertCooldown.get(operation);
    // 从未告警（undefined）→ 立即放行；已告警 → 检查冷却期
    if (lastAlert !== undefined) {
      const elapsed = this.now() - lastAlert;
      if (elapsed < ProfilerImpl.ALERT_COOLDOWN_MS) return;
    }

    this.alertCooldown.set(operation, this.now());

    const alert: ProfilerAlert = {
      operation,
      module,
      duration,
      threshold,
      excessRatio: threshold > 0 ? duration / threshold : 0,
      timestamp: this.now(),
      handled: false,
    };

    this.alerts.push(alert);
    if (this.alerts.length > this.config.maxAlerts) {
      this.alerts.shift();
    }

    // 告警回调（容错：回调抛错不影响计时主流程）
    if (this.config.onAlert) {
      try {
        this.config.onAlert(alert);
      } catch {
        // 静默
      }
    }
  }

  /**
   * 获取操作的阈值（独立映射优先，否则全局默认）
   */
  private thresholdOf(operation: string): number {
    return this.config.thresholds?.[operation] ?? this.config.defaultThreshold;
  }

  // ========== 查询 API ==========

  /**
   * 获取全局聚合统计（按 operation 分组）
   *
   * @param filter - 可选过滤（module 或 operation 子串）
   */
  getStats(filter?: { module?: string; operation?: string }): ProfilerStat[] {
    let stats = Array.from(this.statsMap.values());
    if (filter?.module) {
      stats = stats.filter((s) => s.module === filter.module);
    }
    if (filter?.operation) {
      stats = stats.filter((s) => s.operation.includes(filter.operation!));
    }
    // 按平均耗时降序（最慢的操作在前，便于定位瓶颈）
    return stats.sort((a, b) => b.avgDuration - a.avgDuration);
  }

  /**
   * 获取单个操作的统计
   */
  getStat(operation: string): ProfilerStat | undefined {
    const stat = this.statsMap.get(operation);
    return stat ? { ...stat } : undefined;
  }

  /**
   * 获取详细记录（最新在后）
   */
  getRecords(filter?: { operation?: string; exceeded?: boolean }): ProfilerRecord[] {
    let records = this.records;
    if (filter?.operation) {
      records = records.filter((r) => r.operation.includes(filter.operation!));
    }
    if (filter?.exceeded !== undefined) {
      records = records.filter((r) => r.exceeded === filter.exceeded);
    }
    return [...records];
  }

  /**
   * 获取告警列表（最新在后）
   */
  getAlerts(unhandledOnly?: boolean): ProfilerAlert[] {
    let alerts = this.alerts;
    if (unhandledOnly) {
      alerts = alerts.filter((a) => !a.handled);
    }
    return [...alerts];
  }

  /**
   * 标记告警已处理（防止重复处理）
   */
  markAlertHandled(operation: string): void {
    this.alerts.forEach((a) => {
      if (a.operation === operation && !a.handled) {
        a.handled = true;
      }
    });
  }

  /**
   * 获取 Profiler 快照（供 DevTools 消费）
   */
  snapshot(): ProfilerSnapshot {
    return {
      stats: this.getStats(),
      alerts: this.getAlerts(),
      totalRecords: this.records.length,
      enabled: this.config.enabled,
      timestamp: this.now(),
    };
  }

  // ========== 配置与生命周期 ==========

  /**
   * 更新配置
   *
   * @param config - 新配置（部分字段）
   */
  configure(config: Partial<ProfilerConfig>): void {
    if (config.enabled !== undefined) this.config.enabled = config.enabled;
    if (config.defaultThreshold !== undefined) this.config.defaultThreshold = config.defaultThreshold;
    if (config.thresholds !== undefined) this.config.thresholds = { ...this.config.thresholds, ...config.thresholds };
    if (config.maxRecords !== undefined) this.config.maxRecords = config.maxRecords;
    if (config.maxAlerts !== undefined) this.config.maxAlerts = config.maxAlerts;
    if (config.onAlert !== undefined) this.config.onAlert = config.onAlert;
    if (config.recordDetail !== undefined) this.config.recordDetail = config.recordDetail;
  }

  /**
   * 是否已启用
   */
  isEnabled(): boolean {
    return this.config.enabled;
  }

  /**
   * 重置所有数据（保留配置）
   */
  reset(): void {
    this.records = [];
    this.alerts = [];
    this.durations.clear();
    this.statsMap.clear();
    this.pendingTimers.clear();
    this.alertCooldown.clear();
  }

  /**
   * 销毁 Profiler：重置数据并禁用
   */
  dispose(): void {
    this.reset();
    this.config.enabled = false;
  }
}

/**
 * 全局 Profiler 单例
 *
 * 四模块共享同一实例，保证统计/告警全局一致。
 */
export const Profiler = new ProfilerImpl();

export { ProfilerImpl };