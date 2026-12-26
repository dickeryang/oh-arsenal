import type { ErrorReport } from './types';
import type {
  ReporterRegistration,
  ReporterEntry,
  DispatchResult,
  ReporterCenterConfig,
} from './reporter-types';

/**
 * 错误上报注册中心
 *
 * 提供全局 reporter 注册、优先级排序、过滤分发、超时控制与分发历史。
 * 各模块的 ErrorBoundary 可共享此中心，也可独立注册专用 reporter。
 *
 * @example
 * ```typescript
 * import { ReporterCenter } from '@oh-arsenal/core';
 *
 * // 注册 Sentry reporter（高优先级）
 * ReporterCenter.register({
 *   name: 'sentry',
 *   priority: 1,
 *   handler: (report) => sentry.captureException(report),
 *   filter: (r) => r.module !== 'app', // 排除应用层错误
 * });
 *
 * // 注册控制台 reporter（低优先级，兜底）
 * ReporterCenter.register({
 *   name: 'console',
 *   priority: 99,
 *   handler: (report) => console.error('[OH-Arsenal]', report.code, report.message),
 * });
 *
 * // 分发错误报告
 * const result = await ReporterCenter.dispatch(errorReport);
 * console.log(result.results); // 各 reporter 处理结果
 * ```
 */
class ReporterCenterImpl {
  private config: Required<ReporterCenterConfig>;
  private reporters: Map<string, ReporterEntry> = new Map();
  private dispatchHistory: DispatchResult[] = [];

  constructor(config: ReporterCenterConfig = {}) {
    this.config = {
      enabled: config.enabled ?? true,
      maxDispatchHistory: config.maxDispatchHistory ?? 50,
      globalTimeout: config.globalTimeout ?? 10000,
      onDispatch: config.onDispatch ?? (() => {}),
    };
  }

  // ========== 注册管理 ==========

  /**
   * 注册 reporter（同名覆盖）
   *
   * @param registration - 注册配置
   * @returns 取消注册函数
   *
   * @example
   * ```typescript
   * const unregister = ReporterCenter.register({
   *   name: 'sentry',
   *   handler: (report) => sentry.captureException(report),
   * });
   * // 后续取消
   * unregister();
   * ```
   */
  register(registration: ReporterRegistration): () => void {
    const entry: ReporterEntry = {
      name: registration.name,
      handler: registration.handler,
      priority: registration.priority ?? 0,
      filter: registration.filter,
      enabled: registration.enabled ?? true,
      timeout: registration.timeout ?? 5000,
      registeredAt: Date.now(),
      handledCount: 0,
      failedCount: 0,
      lastHandledAt: 0,
    };

    // 同名覆盖（保留统计累计）
    const existing = this.reporters.get(registration.name);
    if (existing) {
      entry.handledCount = existing.handledCount;
      entry.failedCount = existing.failedCount;
      entry.lastHandledAt = existing.lastHandledAt;
      entry.registeredAt = existing.registeredAt;
    }

    this.reporters.set(registration.name, entry);

    return () => {
      this.reporters.delete(registration.name);
    };
  }

  /**
   * 注销 reporter
   *
   * @param name - reporter 名称
   * @returns 是否注销成功
   */
  unregister(name: string): boolean {
    return this.reporters.delete(name);
  }

  /**
   * 获取已注册 reporter 列表（按优先级排序）
   */
  getReporters(): ReporterEntry[] {
    return Array.from(this.reporters.values()).sort((a, b) => a.priority - b.priority);
  }

  /**
   * 检查 reporter 是否已注册
   */
  hasReporter(name: string): boolean {
    return this.reporters.has(name);
  }

  /**
   * 启用/禁用单个 reporter
   *
   * @param name - reporter 名称
   * @param enabled - 是否启用
   */
  setReporterEnabled(name: string, enabled: boolean): void {
    const entry = this.reporters.get(name);
    if (entry) {
      entry.enabled = enabled;
    }
  }

  // ========== 分发 ==========

  /**
   * 分发错误报告到所有已注册 reporter
   *
   * 按优先级顺序执行；每个 reporter 独立超时控制；
   * filter 不匹配的 reporter 标记为 skipped。
   *
   * @param report - 错误报告
   * @returns 分发结果（各 reporter 处理状态）
   *
   * @example
   * ```typescript
   * const result = await ReporterCenter.dispatch({
   *   message: 'Resolve failed',
   *   name: 'InjectError',
   *   code: 'PROVIDER_NOT_FOUND',
   *   module: 'inject',
   *   timestamp: Date.now(),
   *   recovered: false,
   * });
   * ```
   */
  async dispatch(report: ErrorReport): Promise<DispatchResult> {
    const startTime = Date.now();
    const results: DispatchResult['results'] = [];

    if (!this.config.enabled) {
      const emptyResult: DispatchResult = {
        report,
        results: [],
        totalDuration: 0,
        timestamp: startTime,
      };
      this.pushHistory(emptyResult);
      this.fireOnDispatch(emptyResult);
      return emptyResult;
    }

    const sortedReporters = this.getReporters();

    for (const entry of sortedReporters) {
      const reporterStart = Date.now();

      // 1. 禁用的 reporter：跳过
      if (!entry.enabled) {
        results.push({ name: entry.name, status: 'skipped' });
        continue;
      }

      // 2. filter 不匹配：跳过
      if (entry.filter && !this.safeFilter(entry.filter, report)) {
        results.push({ name: entry.name, status: 'skipped' });
        continue;
      }

      // 3. 执行 handler（带超时控制）
      try {
        const timeoutMs = Math.min(entry.timeout, this.config.globalTimeout);
        await this.withTimeout(entry.handler(report), timeoutMs, entry.name);

        entry.handledCount++;
        entry.lastHandledAt = Date.now();
        results.push({
          name: entry.name,
          status: 'success',
          duration: Date.now() - reporterStart,
        });
      } catch (error) {
        entry.failedCount++;
        entry.lastHandledAt = Date.now();
        results.push({
          name: entry.name,
          status: error instanceof Error && error.message === 'timeout' ? 'timeout' : 'failed',
          duration: Date.now() - reporterStart,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const dispatchResult: DispatchResult = {
      report,
      results,
      totalDuration: Date.now() - startTime,
      timestamp: startTime,
    };

    this.pushHistory(dispatchResult);
    this.fireOnDispatch(dispatchResult);

    return dispatchResult;
  }

  /**
   * 带超时执行 handler
   *
   * @param promise - handler 返回的 Promise（或 undefined）
   * @param timeoutMs - 超时毫秒
   * @param reporterName - reporter 名称（错误消息用）
   */
  private async withTimeout(
    promise: void | Promise<void>,
    timeoutMs: number,
    reporterName: string
  ): Promise<void> {
    // 同步 handler：直接返回
    if (promise === undefined) return;

    // 异步 handler：竞态超时
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    });

    try {
      await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }

    // 超时错误消息带上 reporter 名便于定位
    void reporterName;
  }

  /**
   * 安全执行 filter（filter 抛错视为不匹配）
   */
  private safeFilter(filter: (report: ErrorReport) => boolean, report: ErrorReport): boolean {
    try {
      return filter(report);
    } catch {
      return false;
    }
  }

  // ========== 历史管理 ==========

  /**
   * 获取分发历史（最新在后）
   *
   * @param filter - 可选过滤
   *   - `reporterName`: 仅匹配该 reporter **实际处理**（success/failed/timeout）的分发，skipped 不算
   *   - `status`: 仅匹配含该状态结果的的分发
   */
  getDispatchHistory(filter?: { reporterName?: string; status?: DispatchResult['results'][0]['status'] }): DispatchResult[] {
    let history = this.dispatchHistory;

    if (filter?.reporterName) {
      history = history.filter((d) =>
        d.results.some((r) => r.name === filter.reporterName && r.status !== 'skipped')
      );
    }
    if (filter?.status) {
      history = history.filter((d) =>
        d.results.some((r) => r.status === filter.status)
      );
    }

    return [...history];
  }

  /**
   * 清空分发历史
   */
  clearDispatchHistory(): void {
    this.dispatchHistory = [];
  }

  /**
   * 推入历史记录（环形缓冲）
   */
  private pushHistory(result: DispatchResult): void {
    this.dispatchHistory.push(result);
    if (this.dispatchHistory.length > this.config.maxDispatchHistory) {
      this.dispatchHistory.shift();
    }
  }

  /**
   * 触发 onDispatch 回调（容错）
   */
  private fireOnDispatch(result: DispatchResult): void {
    try {
      const ret = this.config.onDispatch(result) as unknown;
      if (ret instanceof Promise) {
        ret.catch(() => {
          // 回调异步失败：静默
        });
      }
    } catch {
      // 回调同步抛错：静默
    }
  }

  // ========== 配置与生命周期 ==========

  /**
   * 更新配置
   *
   * @param config - 新配置（部分字段）
   */
  configure(config: Partial<ReporterCenterConfig>): void {
    if (config.enabled !== undefined) this.config.enabled = config.enabled;
    if (config.maxDispatchHistory !== undefined) this.config.maxDispatchHistory = config.maxDispatchHistory;
    if (config.globalTimeout !== undefined) this.config.globalTimeout = config.globalTimeout;
    if (config.onDispatch !== undefined) this.config.onDispatch = config.onDispatch;
  }

  /**
   * 是否已启用
   */
  isEnabled(): boolean {
    return this.config.enabled;
  }

  /**
   * 注销所有 reporter 并清空历史
   */
  dispose(): void {
    this.reporters.clear();
    this.dispatchHistory = [];
  }
}

/**
 * 全局 ReporterCenter 单例
 *
 * 各模块 ErrorBoundary 共享此中心，保证上报通道全局一致。
 */
export const ReporterCenter = new ReporterCenterImpl();

export { ReporterCenterImpl };