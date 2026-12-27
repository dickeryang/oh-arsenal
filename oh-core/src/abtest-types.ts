/**
 * OH-Arsenal A/B 测试类型定义
 *
 * 实验管理：实验定义 + 流量分配（稳定哈希分组）+ 指标收集 + 显著性检验（z-test）。
 * 与 FeatureFlagCenter 集成（实验分组驱动 flag 评估）；与 ConfigCenter 集成（实验配置下发）。
 *
 * @packageDocumentation
 */

/**
 * 实验状态
 *
 * - `draft`：草稿（未启动，不参与流量分配）
 * - `running`：运行中（参与流量分配与指标收集）
 * - `paused`：暂停（保留分组与指标，暂停新流量分配）
 * - `completed`：完成（停止分配，指标定格供分析）
 * - `archived`：归档（彻底停止，仅供历史查询）
 */
export type ExperimentStatus = 'draft' | 'running' | 'paused' | 'completed' | 'archived';

/**
 * 实验分支（变体）定义
 *
 * 每个实验至少 2 个分支（control 对照组 + treatment 处理组，或更多变体）。
 * `weight` 决定流量分配比例（归一化后为百分比）；`value` 为分支标识（驱动 flag/config）。
 */
export interface ExperimentVariant {
  /** 分支标识（如 'control' / 'treatment-a'；驱动 FeatureFlag 评估或 config 选择） */
  value: string;
  /** 流量权重（相对值，归一化为百分比；如 control:50, treatment:50 或 control:90, treatment:10） */
  weight: number;
  /** 分支描述（诊断/UI 用，可选） */
  description?: string;
  /** 分支附加配置（可选；驱动 ConfigCenter 键值，如 { buttonColor: 'red' }） */
  config?: Record<string, unknown>;
}

/**
 * 实验定义
 *
 * 单个 A/B 实验的完整配置：分支 + 流量 + 指标 + 生命周期。
 *
 * 流量分配：`hashFn(experimentKey:userId)` 稳定哈希 → 按 weight 归一化区间映射分支
 * （同 userId 同实验分组恒定，与 FeatureFlagCenter percent 灰度语义一致）。
 *
 * @example
 * ```typescript
 * {
 *   key: 'checkout-redesign',
 *   name: '结账页重设计实验',
 *   variants: [
 *     { value: 'control', weight: 50, description: '原结账页' },
 *     { value: 'treatment', weight: 50, description: '新结账页', config: { layout: 'v2' } },
 *   ],
 *   metrics: ['conversion-rate', 'avg-order-value'],  // 关注的指标
 *   minSampleSize: 1000,  // 最小样本量（显著性检验前置条件）
 * }
 * ```
 */
export interface ExperimentDefinition {
  /** 实验唯一标识 */
  key: string;
  /** 实验名称（诊断/UI 用） */
  name?: string;
  /** 分支列表（至少 2 个；weight 归一化为百分比） */
  variants: ExperimentVariant[];
  /** 初始状态（默认 'draft'；start() 转 'running'） */
  status?: ExperimentStatus;
  /** 关注的指标名称列表（trackMetric 收集用） */
  metrics?: string[];
  /** 最小样本量（显著性检验前置；每分支至少此样本数，默认 100） */
  minSampleSize?: number;
  /** 实验描述（诊断用，可选） */
  description?: string;
  /** 标签（分类/过滤用，可选） */
  tags?: string[];
  /** 开始时间戳（start() 时记录） */
  startedAt?: number;
  /** 结束时间戳（complete() 时记录） */
  endedAt?: number;
}

/**
 * 流量分配结果
 *
 * `getVariant` 返回：用户被分配到的分支（稳定哈希，同用户同实验恒定）。
 */
export interface VariantAssignment {
  /** 实验 key */
  experiment: string;
  /** 分配的分支 value */
  variant: string;
  /** 分支权重（归一化百分比，诊断用） */
  weight: number;
  /** 是否参与实验（false 表示用户未命中实验流量——如灰度外用户；当前实现全部命中，预留扩展） */
  participating: boolean;
  /** 分配时间戳 */
  timestamp: number;
}

/**
 * 指标观测记录（单次 trackMetric 调用）
 *
 * 收集用户在某实验某分支上的指标观测值（如 conversion=1/0、orderValue=99.5）。
 */
export interface MetricObservation {
  /** 实验 key */
  experiment: string;
  /** 分支 value */
  variant: string;
  /** 指标名称（对应 ExperimentDefinition.metrics 中的一项） */
  metric: string;
  /** 观测值（数值型；如 conversion 1/0、revenue 99.5） */
  value: number;
  /** 用户标识（分组哈希源，诊断用） */
  userId?: string;
  /** 观测时间戳 */
  timestamp: number;
}

/**
 * 分支指标统计（聚合单分支的指标观测）
 *
 * count/sum/mean/variance 供显著性检验（z-test）计算。
 */
export interface VariantMetricStats {
  /** 分支 value */
  variant: string;
  /** 指标名称 */
  metric: string;
  /** 样本数（观测次数） */
  count: number;
  /** 观测值总和 */
  sum: number;
  /** 均值（sum/count） */
  mean: number;
  /** 样本方差（无偏估计，n-1） */
  variance: number;
  /** 标准差（sqrt(variance)） */
  stdDev: number;
  /** 最小观测值 */
  min: number;
  /** 最大观测值 */
  max: number;
}

/**
 * 显著性检验结果（z-test，两比例/两均值）
 *
 * 比较 control 与 treatment 分支的指标均值差异是否统计显著。
 *
 * - `zScore`：z 统计量（|z| > 1.96 对应 95% 置信度显著）
 * - `pValue`：p 值（双侧；< 0.05 显著）
 * - `significant`：是否显著（pValue < significanceLevel）
 * - `confidenceInterval`：均值差异的置信区间 [lower, upper]
 * - `lift`：相对提升幅度（(treatment-mean - control-mean) / control-mean，control-mean=0 时为 Infinity）
 */
export interface SignificanceResult {
  /** 实验 key */
  experiment: string;
  /** 指标名称 */
  metric: string;
  /** control 分支 value */
  control: string;
  /** treatment 分支 value */
  treatment: string;
  /** z 统计量 */
  zScore: number;
  /** p 值（双侧） */
  pValue: number;
  /** 是否显著（pValue < significanceLevel） */
  significant: boolean;
  /** 显著性水平（默认 0.05 → 95% 置信度） */
  significanceLevel: number;
  /** 均值差异置信区间 [lower, upper] */
  confidenceInterval: [number, number];
  /** 相对提升幅度（(treatment - control) / control；control=0 时 Infinity） */
  lift: number;
  /** control 样本数（minSampleSize 校验用） */
  controlCount: number;
  /** treatment 样本数 */
  treatmentCount: number;
  /** 样本量是否充足（两分支均 ≥ minSampleSize） */
  sampleSufficient: boolean;
  /** 检验时间戳 */
  timestamp: number;
}

/**
 * 实验报告（单实验完整分析）
 *
 * 含分支统计 + 显著性检验 + 流量分配概况，供实验分析与决策。
 */
export interface ExperimentReport {
  /** 实验 key */
  experiment: string;
  /** 实验名称 */
  name?: string;
  /** 实验状态 */
  status: ExperimentStatus;
  /** 各分支指标统计（variant → metric → stats） */
  variantStats: Record<string, Record<string, VariantMetricStats>>;
  /** 显著性检验结果（control vs 各 treatment 分支，按指标） */
  significance: SignificanceResult[];
  /** 总观测数（所有分支所有指标） */
  totalObservations: number;
  /** 总参与用户数（去重 userId；无 userId 观测不计入） */
  totalUsers: number;
  /** 实验开始时间 */
  startedAt?: number;
  /** 实验结束时间 */
  endedAt?: number;
  /** 报告生成时间 */
  generatedAt: number;
}

/**
 * A/B 测试管理器配置
 */
export interface ABTestConfig {
  /**
   * 实验定义列表（初始注册；也可后续 defineExperiment 动态注册）
   */
  experiments?: ExperimentDefinition[];

  /**
   * 自定义哈希函数（流量分配用；默认 FNV-1a 32 位，与 FeatureFlagCenter 一致）
   *
   * 替换为一致性哈希（murmurhash）可保证跨服务分组一致。
   * 输入 `${experimentKey}:${userId}` → 输出 [0, 1) 区间数值（内部 ×100 映射权重区间）。
   */
  hashFn?: (input: string) => number;

  /**
   * 默认显著性水平（默认 0.05 → 95% 置信度）
   */
  significanceLevel?: number;

  /**
   * 默认最小样本量（默认 100；实验未指定 minSampleSize 时用此值）
   */
  defaultMinSampleSize?: number;

  /**
   * 指标观测环形缓冲上限（默认 10000；超限丢弃最旧）
   *
   * 观测缓冲供统计聚合；内存敏感场景调小或定期 export 后 clear。
   */
  maxObservations?: number;

  /**
   * 是否启用指标收集（默认 true；禁用时 trackMetric 透传但不记录）
   */
  enableMetrics?: boolean;

  /**
   * FeatureFlagCenter 实例（可选；注入后 getVariant 可驱动 flag 评估集成）
   *
   * 集成模式：实验分组 → 映射到 FeatureFlag 条件 context（如 attributes.experimentVariant）。
   * 不注入时 ABTest 独立运行（手动集成）。
   */
  featureFlags?: unknown; // FeatureFlagCenterLike 鸭子类型，避免紧耦合

  /**
   * 实验状态变更回调（start/pause/complete/archive 时触发）
   */
  onStatusChange?: (experiment: string, from: ExperimentStatus, to: ExperimentStatus) => void;

  /**
   * 指标观测回调（每次 trackMetric 触发；实时分析/导出用）
   */
  onObservation?: (observation: MetricObservation) => void;
}

/**
 * A/B 测试统计信息
 */
export interface ABTestStats {
  /** 已注册实验数 */
  experimentCount: number;
  /** 运行中实验数 */
  runningCount: number;
  /** 总观测数 */
  observationCount: number;
  /** 总参与用户数（去重） */
  userCount: number;
  /** 是否启用指标收集 */
  metricsEnabled: boolean;
}