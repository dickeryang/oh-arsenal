import type {
  ExperimentDefinition,
  ExperimentVariant,
  ExperimentStatus,
  VariantAssignment,
  MetricObservation,
  VariantMetricStats,
  SignificanceResult,
  ExperimentReport,
  ABTestConfig,
  ABTestStats,
} from './abtest-types';
import { Logger } from './logger';

/**
 * 默认哈希函数（FNV-1a 32 位，输出 [0, 1)）
 *
 * 与 FeatureFlagCenter 的 FNV-1a 同源（稳定分组语义一致）；AB 场景输出 [0,1) 便于权重区间映射。
 * 同输入同输出（纯函数）；替换为一致性哈希（murmurhash）可保证跨服务分组一致。
 */
function defaultABHashFn(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296; // [0, 1)
}

/**
 * 误差函数近似（Abramowitz & Stegun 7.1.26，精度 ~1.5e-7）
 *
 * 供正态 CDF 计算 p 值。erf(x) for x >= 0；x < 0 用奇对称 erf(-x) = -erf(x)。
 */
function erf(x: number): number {
  // 保存符号
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  // A&S 7.1.26 系数
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const t = 1 / (1 + p * ax);
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
  return sign * y;
}

/**
 * 标准正态 CDF Φ(z)
 *
 * Φ(z) = 0.5 * (1 + erf(z / sqrt(2))
 */
function normalCDF(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

/**
 * 标准正态逆 CDF（probit，二分法反演 Φ）
 *
 * 供置信区间 z_critical 计算（如 95% → 1.96）。二分 60 次迭代，精度足够（~1e-15）。
 *
 * @param p - 概率 [0, 1]
 * @returns z 使 Φ(z) = p
 */
function normalInverse(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  // 二分搜索：找 z 使 normalCDF(z) = p
  let lo = -10;
  let hi = 10;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (normalCDF(mid) < p) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

/**
 * 归一化分支权重为累积区间表
 *
 * @param variants - 分支列表
 * @returns [{ variant, cumulativeUpper }]，cumulativeUpper 为累积权重上界（归一化前）
 */
function normalizeWeights(variants: ExperimentVariant[]): Array<{ variant: ExperimentVariant; cumulativeUpper: number; total: number }> {
  const total = variants.reduce((sum, v) => sum + Math.max(0, v.weight), 0);
  let cumulative = 0;
  return variants.map((variant) => {
    cumulative += Math.max(0, variant.weight);
    return { variant, cumulativeUpper: cumulative, total };
  });
}

/**
 * A/B 测试管理器
 *
 * 实验管理：实验定义 + 流量分配（稳定哈希分组）+ 指标收集 + 显著性检验（z-test）。
 * 与 FeatureFlagCenter 集成（实验分组驱动 flag 评估）；与 ConfigCenter 集成（实验配置下发）。
 *
 * @example
 * ```typescript
 * import { ABTestManager } from '@oh-arsenal/core';
 *
 * const abtest = new ABTestManager({
 *   experiments: [
 *     {
 *       key: 'checkout-redesign',
 *       name: '结账页重设计',
 *       variants: [
 *         { value: 'control', weight: 50, description: '原结账页' },
 *         { value: 'treatment', weight: 50, description: '新结账页', config: { layout: 'v2' } },
 *       ],
 *       metrics: ['conversion-rate'],
 *       minSampleSize: 1000,
 *     },
 *   ],
 * });
 *
 * // 启动实验
 * abtest.start('checkout-redesign');
 *
 * // 流量分配（稳定分组：同 userId 同实验恒定）
 * const assignment = abtest.getVariant('checkout-redesign', 'user-123');
 * // → { variant: 'control' | 'treatment', ... }
 *
 * // 收集指标
 * abtest.trackMetric('checkout-redesign', 'user-123', 'conversion-rate', 1); // 转化
 * abtest.trackMetric('checkout-redesign', 'user-456', 'conversion-rate', 0); // 未转化
 *
 * // 显著性检验（control vs treatment）
 * const report = abtest.getReport('checkout-redesign');
 * console.log(report.significance[0].significant);  // 是否显著
 * console.log(report.significance[0].lift);         // 相对提升
 *
 * // 集成 FeatureFlag（分组驱动 flag 评估）
 * const flagContext = abtest.getFlagContext('checkout-redesign', 'user-123');
 * // → { attributes: { 'checkout-redesign': 'control' } }
 * flags.isEnabled('new-checkout', flagContext);
 * ```
 */
export class ABTestManager {
  private config: Required<Omit<ABTestConfig, 'experiments' | 'featureFlags' | 'onStatusChange' | 'onObservation'>> &
    Pick<ABTestConfig, 'experiments' | 'featureFlags' | 'onStatusChange' | 'onObservation'>;
  /** 实验注册表：key → 定义 */
  private experiments: Map<string, ExperimentDefinition> = new Map();
  /** 指标观测环形缓冲（最新在后） */
  private observations: MetricObservation[] = [];
  /** 流量分配缓存：`${experiment}:${userId}` → assignment（保证分组稳定） */
  private assignmentCache: Map<string, VariantAssignment> = new Map();
  /** 参与用户集合（去重统计用） */
  private participantUsers: Set<string> = new Set();
  private disposed: boolean = false;

  constructor(config: ABTestConfig = {}) {
    this.config = {
      experiments: config.experiments ?? [],
      hashFn: config.hashFn ?? defaultABHashFn,
      significanceLevel: config.significanceLevel ?? 0.05,
      defaultMinSampleSize: config.defaultMinSampleSize ?? 100,
      maxObservations: config.maxObservations ?? 10000,
      enableMetrics: config.enableMetrics ?? true,
      featureFlags: config.featureFlags,
      onStatusChange: config.onStatusChange,
      onObservation: config.onObservation,
    };

    // 初始实验注册（config.experiments 列表）
    for (const experiment of config.experiments ?? []) {
      this.registerExperiment(experiment);
    }
  }

  // ========== 实验定义管理 ==========

  /**
   * 注册/更新实验定义（同 key 覆盖；保留原状态与统计）
   *
   * @param experiment - 实验定义
   * @throws {Error} key 为空 / variants < 2 / weight 非法时
   */
  defineExperiment(experiment: ExperimentDefinition): void {
    if (this.disposed) return;
    this.registerExperiment(experiment);
  }

  /**
   * 移除实验定义（保留观测历史供报告查询；新分配停止）
   *
   * @param key - 实验标识
   * @returns 是否移除成功
   */
  removeExperiment(key: string): boolean {
    if (this.disposed) return false;
    const removed = this.experiments.delete(key);
    if (removed) {
      // 清理分配缓存（实验已移除）
      const prefix = `${key}:`;
      const keysToDelete: string[] = [];
      this.assignmentCache.forEach((_v, cacheKey) => {
        if (cacheKey.startsWith(prefix)) keysToDelete.push(cacheKey);
      });
      keysToDelete.forEach((k) => this.assignmentCache.delete(k));
    }
    return removed;
  }

  /**
   * 获取实验定义（只读副本，防外部篡改）
   */
  getExperiment(key: string): ExperimentDefinition | undefined {
    const experiment = this.experiments.get(key);
    if (!experiment) return undefined;
    return {
      ...experiment,
      variants: experiment.variants.map((v) => ({ ...v })),
      metrics: experiment.metrics ? [...experiment.metrics] : undefined,
      tags: experiment.tags ? [...experiment.tags] : undefined,
    };
  }

  /**
   * 列出所有实验（key 列表，按注册顺序）
   */
  listExperiments(): string[] {
    return Array.from(this.experiments.keys());
  }

  /**
   * 按状态过滤实验列表
   *
   * @param status - 目标状态（如 'running'）
   */
  listExperimentsByStatus(status: ExperimentStatus): string[] {
    const result: string[] = [];
    this.experiments.forEach((experiment, key) => {
      if ((experiment.status ?? 'draft') === status) result.push(key);
    });
    return result;
  }

  /**
   * 按标签过滤实验列表
   */
  listExperimentsByTag(tag: string): string[] {
    const result: string[] = [];
    this.experiments.forEach((experiment, key) => {
      if (experiment.tags?.includes(tag)) result.push(key);
    });
    return result;
  }

  /**
   * 检查实验是否已注册
   */
  hasExperiment(key: string): boolean {
    return this.experiments.has(key);
  }

  // ========== 实验生命周期 ==========

  /**
   * 启动实验（draft → running；记录 startedAt）
   *
   * @param key - 实验标识
   * @returns 是否启动成功（实验存在且状态可转换）
   */
  start(key: string): boolean {
    return this.transitionStatus(key, 'running', (exp) => {
      exp.startedAt = Date.now();
    });
  }

  /**
   * 暂停实验（running → paused；保留分组与指标，暂停新流量分配）
   */
  pause(key: string): boolean {
    return this.transitionStatus(key, 'paused');
  }

  /**
   * 完成实验（running/paused → completed；停止分配，指标定格供分析）
   */
  complete(key: string): boolean {
    return this.transitionStatus(key, 'completed', (exp) => {
      exp.endedAt = Date.now();
    });
  }

  /**
   * 归档实验（任意状态 → archived；彻底停止，仅供历史查询）
   */
  archive(key: string): boolean {
    return this.transitionStatus(key, 'archived');
  }

  /**
   * 获取实验状态
   */
  getStatus(key: string): ExperimentStatus | undefined {
    const experiment = this.experiments.get(key);
    return experiment?.status ?? 'draft';
  }

  // ========== 流量分配 ==========

  /**
   * 获取用户的实验分支分配（稳定哈希分组）
   *
   * 仅 `running` 状态实验参与新分配；其他状态返回已缓存分配（如有）或 participating=false。
   * 同 (experiment, userId) 分组恒定（哈希稳定 + 缓存）；无 userId 用随机哈希（不稳定，预留）。
   *
   * @param key - 实验标识
   * @param userId - 用户标识（分组哈希源；不传用随机）
   * @returns 分配结果或 undefined（实验未注册）
   *
   * @example
   * ```typescript
   * const assignment = abtest.getVariant('checkout-redesign', 'user-123');
   * // → { experiment: 'checkout-redesign', variant: 'control', weight: 50, participating: true, ... }
   * ```
   */
  getVariant(key: string, userId?: string): VariantAssignment | undefined {
    if (this.disposed) return undefined;

    const experiment = this.experiments.get(key);
    if (!experiment) return undefined;

    const status = experiment.status ?? 'draft';

    // 非 running：返回缓存分配（如有）或 participating=false
    if (status !== 'running') {
      const cached = userId ? this.assignmentCache.get(`${key}:${userId}`) : undefined;
      if (cached) return { ...cached, participating: false, timestamp: Date.now() };
      return {
        experiment: key,
        variant: '',
        weight: 0,
        participating: false,
        timestamp: Date.now(),
      };
    }

    // running：分配（缓存优先保证稳定）
    const cacheKey = userId ? `${key}:${userId}` : `${key}:__random__${Date.now()}`;
    const cached = this.assignmentCache.get(cacheKey);
    if (cached && userId) {
      return { ...cached, timestamp: Date.now() }; // 刷新时间戳，分组稳定
    }

    // 新分配：稳定哈希 → 权重区间映射
    const assignment = this.allocateVariant(experiment, userId);
    if (userId) {
      this.assignmentCache.set(cacheKey, assignment);
      this.participantUsers.add(userId);
    }
    return assignment;
  }

  /**
   * 获取分支配置（驱动 ConfigCenter 键值；变体 config 字段）
   *
   * @param key - 实验标识
   * @param userId - 用户标识
   * @returns 分支 config 对象或 undefined（未分配/无 config）
   *
   * @example
   * ```typescript
   * const variantConfig = abtest.getVariantConfig('checkout-redesign', 'user-123');
   * // → { layout: 'v2' }（treatment 分支的 config）
   * // 应用层合并到 ConfigCenter 或直接用
   * ```
   */
  getVariantConfig(key: string, userId?: string): Record<string, unknown> | undefined {
    const assignment = this.getVariant(key, userId);
    if (!assignment || !assignment.participating) return undefined;

    const experiment = this.experiments.get(key);
    if (!experiment) return undefined;

    const variant = experiment.variants.find((v) => v.value === assignment.variant);
    return variant?.config ? { ...variant.config } : undefined;
  }

  /**
   * 获取 FeatureFlag 集成上下文（分组驱动 flag 评估）
   *
   * 返回 `{ attributes: { [experimentKey]: variant } }`，可合并到 FeatureFlagCenter 评估 context。
   *
   * @param key - 实验标识
   * @param userId - 用户标识
   * @returns flag 上下文或 undefined（未分配）
   *
   * @example
   * ```typescript
   * const flagContext = abtest.getFlagContext('checkout-redesign', 'user-123');
   * // → { attributes: { 'checkout-redesign': 'treatment' } }
   * // 合并到 FeatureFlag 评估：
   * flags.isEnabled('new-checkout', { ...baseContext, ...flagContext });
   * ```
   */
  getFlagContext(key: string, userId?: string): { attributes: Record<string, string> } | undefined {
    const assignment = this.getVariant(key, userId);
    if (!assignment || !assignment.participating || !assignment.variant) return undefined;
    return { attributes: { [key]: assignment.variant } };
  }

  // ========== 指标收集 ==========

  /**
   * 收集指标观测（单次 trackMetric 调用）
   *
   * 仅 `running` 状态实验 + enableMetrics=true 时记录；观测入环形缓冲 + onObservation 回调。
   *
   * 分支归因：默认用 getVariant 哈希分配（与用户实际分组一致）；
   * 传入 `variant` 时覆盖哈希分配（服务端追踪/批量导入/测试场景——已知分组直接归因）。
   *
   * @param experiment - 实验标识
   * @param userId - 用户标识（分组哈希源，诊断用）
   * @param metric - 指标名称（对应 experiment.metrics 中的一项；未指定 metrics 时允许任意）
   * @param value - 观测值（数值型；如 conversion 1/0、revenue 99.5）
   * @param variant - 显式分支覆盖（可选；须存在于 experiment.variants，否则不记录）
   *
   * @example
   * ```typescript
   * // 默认：哈希归因（与用户分组一致）
   * abtest.trackMetric('checkout-redesign', 'user-123', 'conversion-rate', 1);
   *
   * // 显式覆盖：已知分组直接归因（服务端/批量/测试）
   * abtest.trackMetric('checkout-redesign', 'user-123', 'conversion-rate', 1, 'treatment');
   * ```
   */
  trackMetric(experiment: string, userId: string | undefined, metric: string, value: number, variant?: string): void {
    if (this.disposed || !this.config.enableMetrics) return;

    const exp = this.experiments.get(experiment);
    if (!exp) return; // 未注册实验：透传不记录

    const status = exp.status ?? 'draft';
    if (status !== 'running') return; // 非运行中：不记录

    // 指标白名单校验（experiment.metrics 指定时仅允许列表内指标）
    if (exp.metrics && exp.metrics.length > 0 && !exp.metrics.includes(metric)) {
      return;
    }

    // 非数值观测防御
    if (typeof value !== 'number' || !isFinite(value)) return;

    // 分支归因：显式 variant 优先（覆盖哈希）；否则 getVariant 哈希分配
    let assignedVariant: string;
    if (variant !== undefined) {
      // 显式 variant：校验存在于实验分支（无效则不记录）
      const validVariant = exp.variants.find((v) => v.value === variant);
      if (!validVariant) return;
      assignedVariant = variant;
    } else {
      // 哈希归因：与用户实际分组一致
      const assignment = this.getVariant(experiment, userId);
      if (!assignment || !assignment.participating || !assignment.variant) return;
      assignedVariant = assignment.variant;
    }

    const observation: MetricObservation = {
      experiment,
      variant: assignedVariant,
      metric,
      value,
      userId,
      timestamp: Date.now(),
    };

    this.observations.push(observation);
    // 环形缓冲：超限丢弃最旧
    while (this.observations.length > this.config.maxObservations) {
      this.observations.shift();
    }

    // 实时回调（容错：回调抛错不中断记录）
    if (this.config.onObservation) {
      this.safeInvoke(() => this.config.onObservation!(observation), 'onObservation');
    }
  }

  /**
   * 批量收集指标观测（同一实验同一指标多用户）
   *
   * @param experiment - 实验标识
   * @param metric - 指标名称
   * @param entries - 观测条目列表 [{ userId, value, variant? }]；variant 可选覆盖哈希归因
   *
   * @example
   * ```typescript
   * abtest.trackMetricBatch('checkout-redesign', 'conversion-rate', [
   *   { userId: 'user-1', value: 1 },
   *   { userId: 'user-2', value: 0 },
   * ]);
   * // 显式 variant（服务端/批量导入）
   * abtest.trackMetricBatch('checkout-redesign', 'conversion-rate', [
   *   { userId: 'user-1', value: 1, variant: 'treatment' },
   * ]);
   * ```
   */
  trackMetricBatch(experiment: string, metric: string, entries: Array<{ userId?: string; value: number; variant?: string }>): void {
    for (const entry of entries) {
      this.trackMetric(experiment, entry.userId, metric, entry.value, entry.variant);
    }
  }

  // ========== 报告与分析 ==========

  /**
   * 获取实验报告（分支统计 + 显著性检验 + 流量概况）
   *
   * control 分支约定为 variants 列表第一个；treatment 为其余各分支。
   * 显著性检验：control vs 各 treatment 分支，按指标 z-test（Welch 两样本）。
   *
   * @param key - 实验标识
   * @returns 实验报告或 undefined（实验未注册）
   *
   * @example
   * ```typescript
   * const report = abtest.getReport('checkout-redesign');
   * console.log(report.variantStats);     // 各分支指标统计
   * console.log(report.significance);     // control vs treatment 显著性
   * console.log(report.significance[0].significant);  // 是否显著
   * console.log(report.significance[0].lift);         // 相对提升
   * ```
   */
  getReport(key: string): ExperimentReport | undefined {
    const experiment = this.experiments.get(key);
    if (!experiment) return undefined;

    // 筛选该实验的观测
    const expObservations = this.observations.filter((o) => o.experiment === key);

    // 分支统计：variant → metric → stats
    const variantStats: Record<string, Record<string, VariantMetricStats>> = {};
    const metricsSet = new Set(expObservations.map((o) => o.metric));
    // 也包含实验定义的 metrics（即使无观测也展示空统计）
    if (experiment.metrics) {
      experiment.metrics.forEach((m) => metricsSet.add(m));
    }

    for (const variant of experiment.variants) {
      variantStats[variant.value] = {};
      for (const metric of metricsSet) {
        const metricObs = expObservations.filter((o) => o.variant === variant.value && o.metric === metric);
        variantStats[variant.value][metric] = this.aggregateStats(variant.value, metric, metricObs);
      }
    }

    // 显著性检验：control（第一个分支）vs 各 treatment 分支，按指标
    const significance: SignificanceResult[] = [];
    if (experiment.variants.length >= 2) {
      const control = experiment.variants[0];
      const minSampleSize = experiment.minSampleSize ?? this.config.defaultMinSampleSize;

      for (let i = 1; i < experiment.variants.length; i++) {
        const treatment = experiment.variants[i];
        for (const metric of metricsSet) {
          const controlStats = variantStats[control.value][metric];
          const treatmentStats = variantStats[treatment.value][metric];
          significance.push(this.zTest(key, metric, control.value, treatment.value, controlStats, treatmentStats, minSampleSize));
        }
      }
    }

    // 总用户数（去重）
    const userIds = new Set(expObservations.map((o) => o.userId).filter((u): u is string => !!u));

    return {
      experiment: key,
      name: experiment.name,
      status: experiment.status ?? 'draft',
      variantStats,
      significance,
      totalObservations: expObservations.length,
      totalUsers: userIds.size,
      startedAt: experiment.startedAt,
      endedAt: experiment.endedAt,
      generatedAt: Date.now(),
    };
  }

  /**
   * 获取所有实验的汇总报告（key → report）
   */
  getAllReports(): Record<string, ExperimentReport> {
    const reports: Record<string, ExperimentReport> = {};
    this.experiments.forEach((_exp, key) => {
      const report = this.getReport(key);
      if (report) reports[key] = report;
    });
    return reports;
  }

  // ========== 统计与生命周期 ==========

  /**
   * 获取 A/B 测试统计信息
   */
  getStats(): ABTestStats {
    let runningCount = 0;
    this.experiments.forEach((exp) => {
      if ((exp.status ?? 'draft') === 'running') runningCount++;
    });
    return {
      experimentCount: this.experiments.size,
      runningCount,
      observationCount: this.observations.length,
      userCount: this.participantUsers.size,
      metricsEnabled: this.config.enableMetrics,
    };
  }

  /**
   * 清除指标观测缓冲（导出后释放内存；保留实验定义与分配缓存）
   */
  clearObservations(): void {
    this.observations = [];
  }

  /**
   * 销毁管理器：清空实验/观测/缓存
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.experiments.clear();
    this.observations = [];
    this.assignmentCache.clear();
    this.participantUsers.clear();
  }

  // ========== 内部实现 ==========

  /**
   * 注册实验定义（内部，含校验）
   */
  private registerExperiment(experiment: ExperimentDefinition): void {
    if (!experiment.key || typeof experiment.key !== 'string') {
      throw new Error('ABTestManager: experiment requires a non-empty string key');
    }
    if (!experiment.variants || experiment.variants.length < 2) {
      throw new Error(`ABTestManager: experiment "${experiment.key}" requires at least 2 variants`);
    }
    const hasInvalidWeight = experiment.variants.some((v) => typeof v.weight !== 'number' || v.weight < 0);
    if (hasInvalidWeight) {
      throw new Error(`ABTestManager: experiment "${experiment.key}" has invalid variant weight (must be non-negative number)`);
    }

    const existing = this.experiments.get(experiment.key);
    // 同 key 覆盖：保留原状态与 startedAt/endedAt（生命周期不重置）
    this.experiments.set(experiment.key, {
      ...experiment,
      status: existing?.status ?? experiment.status ?? 'draft',
      startedAt: existing?.startedAt ?? experiment.startedAt,
      endedAt: existing?.endedAt,
    });
  }

  /**
   * 状态转换（内部，含合法性校验 + onStatusChange 回调）
   *
   * 合法转换：
   * - draft → running（start）
   * - running → paused（pause）/ completed（complete）/ archived（archive）
   * - paused → running（start，恢复）/ completed（complete）/ archived（archive）
   * - completed → archived（archive）
   * - archived → 终态（不可转换）
   */
  private transitionStatus(key: string, to: ExperimentStatus, onTransition?: (exp: ExperimentDefinition) => void): boolean {
    const experiment = this.experiments.get(key);
    if (!experiment) return false;

    const from = experiment.status ?? 'draft';
    if (from === to) return true; // 幂等：已是目标状态

    // 合法性校验
    if (!this.isValidTransition(from, to)) return false;

    const oldStatus = from;
    experiment.status = to;
    if (onTransition) {
      onTransition(experiment);
    }

    // 状态变更回调（容错）
    if (this.config.onStatusChange) {
      this.safeInvoke(() => this.config.onStatusChange!(key, oldStatus, to), 'onStatusChange');
    }

    return true;
  }

  /**
   * 状态转换合法性校验（内部）
   */
  private isValidTransition(from: ExperimentStatus, to: ExperimentStatus): boolean {
    // archived 终态
    if (from === 'archived') return false;
    // draft → running（start）
    if (from === 'draft' && to === 'running') return true;
    // running → paused/completed/archived
    if (from === 'running' && (to === 'paused' || to === 'completed' || to === 'archived')) return true;
    // paused → running（恢复）/completed/archived
    if (from === 'paused' && (to === 'running' || to === 'completed' || to === 'archived')) return true;
    // completed → archived
    if (from === 'completed' && to === 'archived') return true;
    return false;
  }

  /**
   * 分配分支（内部，稳定哈希 → 权重区间映射）
   */
  private allocateVariant(experiment: ExperimentDefinition, userId?: string): VariantAssignment {
    const normalized = normalizeWeights(experiment.variants);
    const total = normalized[0]?.total ?? 0;

    // 无有效权重（全 0）：返回第一个分支（degenerate 防御）
    if (total <= 0) {
      const first = experiment.variants[0];
      return {
        experiment: experiment.key,
        variant: first.value,
        weight: 0,
        participating: true,
        timestamp: Date.now(),
      };
    }

    // 哈希源：userId 存在用稳定哈希；否则随机（不稳定，预留扩展）
    const hashInput = userId ? `${experiment.key}:${userId}` : `__random__${Math.random()}`;
    const h = this.config.hashFn(hashInput); // [0, 1)
    const threshold = h * total; // [0, total)

    // 累积区间映射：找首个 cumulativeUpper > threshold 的分支
    for (const { variant, cumulativeUpper } of normalized) {
      if (threshold < cumulativeUpper) {
        return {
          experiment: experiment.key,
          variant: variant.value,
          weight: (variant.weight / total) * 100, // 归一化百分比（诊断用）
          participating: true,
          timestamp: Date.now(),
        };
      }
    }

    // 浮点边界兜底：返回最后一个分支
    const last = experiment.variants[experiment.variants.length - 1];
    return {
      experiment: experiment.key,
      variant: last.value,
      weight: (last.weight / total) * 100,
      participating: true,
      timestamp: Date.now(),
    };
  }

  /**
   * 聚合分支指标统计（内部：count/sum/mean/variance/stdDev/min/max）
   */
  private aggregateStats(variant: string, metric: string, observations: MetricObservation[]): VariantMetricStats {
    const values = observations.map((o) => o.value);
    const count = values.length;

    if (count === 0) {
      return { variant, metric, count: 0, sum: 0, mean: 0, variance: 0, stdDev: 0, min: 0, max: 0 };
    }

    const sum = values.reduce((s, v) => s + v, 0);
    const mean = sum / count;
    // 样本方差（无偏估计，n-1）
    const variance = count > 1
      ? values.reduce((s, v) => s + (v - mean) ** 2, 0) / (count - 1)
      : 0;
    const stdDev = Math.sqrt(variance);
    const min = Math.min(...values);
    const max = Math.max(...values);

    return { variant, metric, count, sum, mean, variance, stdDev, min, max };
  }

  /**
   * z-test 显著性检验（内部，Welch 两样本）
   *
   * 比较 control 与 treatment 分支的指标均值差异：
   * - z = (mean_t - mean_c) / sqrt(var_t/n_t + var_c/n_c)
   * - p-value（双侧）= 2 * (1 - Φ(|z|))
   * - 置信区间 = diff ± z_critical * SE
   * - lift = diff / mean_c（mean_c=0 → ±Infinity）
   *
   * 样本量不足（任一分支 < minSampleSize）时 sampleSufficient=false（仍计算 z/p 供参考，但标注不足）。
   */
  private zTest(
    experiment: string,
    metric: string,
    control: string,
    treatment: string,
    controlStats: VariantMetricStats,
    treatmentStats: VariantMetricStats,
    minSampleSize: number
  ): SignificanceResult {
    const { mean: mc, variance: vc, count: nc } = controlStats;
    const { mean: mt, variance: vt, count: nt } = treatmentStats;

    // 标准误（Welch）：SE = sqrt(var_c/n_c + var_t/n_t)
    const se = Math.sqrt(vc / Math.max(nc, 1) + vt / Math.max(nt, 1));
    // z 统计量
    const z = se > 0 ? (mt - mc) / se : 0;
    // p 值（双侧）
    const pValue = 2 * (1 - normalCDF(Math.abs(z)));
    const significant = pValue < this.config.significanceLevel;

    // 置信区间（z_critical 来自逆 CDF）
    const zCritical = normalInverse(1 - this.config.significanceLevel / 2);
    const diff = mt - mc;
    const confidenceInterval: [number, number] = se > 0
      ? [diff - zCritical * se, diff + zCritical * se]
      : [diff, diff];

    // 相对提升
    const lift = mc !== 0 ? diff / mc : (diff > 0 ? Infinity : diff < 0 ? -Infinity : 0);

    // 样本量充足性
    const sampleSufficient = nc >= minSampleSize && nt >= minSampleSize;

    return {
      experiment,
      metric,
      control,
      treatment,
      zScore: z,
      pValue,
      significant,
      significanceLevel: this.config.significanceLevel,
      confidenceInterval,
      lift,
      controlCount: nc,
      treatmentCount: nt,
      sampleSufficient,
      timestamp: Date.now(),
    };
  }

  /**
   * 安全调用回调（容错：回调抛错不中断主流程）
   */
  private safeInvoke(fn: () => void, callbackName: string): void {
    try {
      fn();
    } catch (error) {
      Logger.error('core', `ABTestManager ${callbackName} callback threw:`, error);
    }
  }
}

/**
 * 创建 A/B 测试管理器
 *
 * @param config - 管理器配置
 * @returns ABTestManager 实例
 *
 * @example
 * ```typescript
 * const abtest = createABTestManager({ experiments: [...] });
 * ```
 */
export function createABTestManager(config: ABTestConfig = {}): ABTestManager {
  return new ABTestManager(config);
}