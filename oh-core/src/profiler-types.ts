/**
 * OH-Arsenal Profiler 性能基准类型定义
 *
 * 提供操作计时、聚合统计与阈值告警能力
 *
 * @packageDocumentation
 */

/**
 * 单次操作计时记录
 */
export interface ProfilerRecord {
  /** 操作标识（如 'resolve:database'、'publish:user:login'） */
  operation: string;
  /** 来源模块 */
  module: string;
  /** 耗时（毫秒，高精度小数） */
  duration: number;
  /** 开始时间戳（毫秒） */
  startTime: number;
  /** 结束时间戳（毫秒） */
  endTime: number;
  /** 是否超过阈值告警 */
  exceeded: boolean;
  /** 阈值（毫秒，记录时的配置值） */
  threshold: number;
}

/**
 * 操作聚合统计（按 operation 分组）
 */
export interface ProfilerStat {
  /** 操作标识 */
  operation: string;
  /** 来源模块 */
  module: string;
  /** 采样次数 */
  count: number;
  /** 总耗时（毫秒） */
  totalDuration: number;
  /** 平均耗时（毫秒） */
  avgDuration: number;
  /** 最小耗时（毫秒） */
  minDuration: number;
  /** 最大耗时（毫秒） */
  maxDuration: number;
  /** P95 耗时（毫秒，95 分位） */
  p95Duration: number;
  /** P99 耗时（毫秒，99 分位） */
  p99Duration: number;
  /** 超阈值次数 */
  exceededCount: number;
  /** 最近一次采样时间戳 */
  lastTimestamp: number;
}

/**
 * 阈值告警记录
 */
export interface ProfilerAlert {
  /** 操作标识 */
  operation: string;
  /** 来源模块 */
  module: string;
  /** 触发的耗时（毫秒） */
  duration: number;
  /** 阈值（毫秒） */
  threshold: number;
  /** 超出倍数（duration / threshold） */
  excessRatio: number;
  /** 告警时间戳 */
  timestamp: number;
  /** 是否已处理（防止重复告警风暴） */
  handled: boolean;
}

/**
 * Profiler 配置
 */
export interface ProfilerConfig {
  /** 是否启用（默认 true） */
  enabled?: boolean;
  /** 全局默认阈值（毫秒，0 表示不告警，默认 0） */
  defaultThreshold?: number;
  /** 每操作独立阈值映射（覆盖 defaultThreshold） */
  thresholds?: Record<string, number>;
  /** 最大记录数（环形缓冲，默认 200） */
  maxRecords?: number;
  /** 最大告警数（环形缓冲，默认 50） */
  maxAlerts?: number;
  /** 告警回调（阈值超出时触发） */
  onAlert?: (alert: ProfilerAlert) => void;
  /** 是否记录详细历史（关闭后仅保留聚合统计，默认 true） */
  recordDetail?: boolean;
  /**
   * 时间源（默认 performance.now，回退 Date.now）
   *
   * 测试时可注入确定性时钟；生产环境保持默认。
   */
  timeSource?: () => number;
}

/**
 * Profiler 快照（供 DevTools 消费）
 */
export interface ProfilerSnapshot {
  /** 全局聚合统计（按 operation 分组） */
  stats: ProfilerStat[];
  /** 最近告警列表（最新在后） */
  alerts: ProfilerAlert[];
  /** 总采样次数 */
  totalRecords: number;
  /** 是否启用 */
  enabled: boolean;
  /** 快照时间戳 */
  timestamp: number;
}