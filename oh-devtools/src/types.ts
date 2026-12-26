/**
 * OH-Arsenal 开发者工具类型定义
 *
 * 提供跨模块统一的注册表与快照能力，供 DevTools 面板消费
 *
 * @packageDocumentation
 */

/**
 * 可注册模块类型标识
 *
 * profiler 为 oh-core Profiler 数据源（registerProfiler 接入），
 * 与四业务模块一致纳入 registeredModules 列表。
 */
export type DevToolsModule = 'inject' | 'state' | 'bridge' | 'persist' | 'profiler';

/**
 * Store 快照（oh-state 消费）
 */
export interface StoreSnapshot {
  /** Store 名称 */
  name: string;
  /** 当前状态（深拷贝，避免面板修改源状态） */
  state: Record<string, unknown>;
  /** 可用 actions 名称 */
  actions: string[];
  /** 可用 getters 名称 */
  getters: string[];
  /** 订阅者数量 */
  subscriberCount: number;
  /** 快照时间戳 */
  timestamp: number;
}

/**
 * Container 快照（oh-inject 消费）
 */
export interface ContainerSnapshot {
  /** 已注册 Provider 数量 */
  providerCount: number;
  /** 缓存实例数量 */
  instanceCount: number;
  /** 总解析次数 */
  resolveCount: number;
  /** 缓存命中率 */
  cacheHitRate: number;
  /** 已注册 Provider 名称列表 */
  providerNames: string[];
  /** 快照时间戳 */
  timestamp: number;
}

/**
 * Channel 快照（oh-bridge 消费）
 */
export interface ChannelSnapshot {
  /** Channel 名称 */
  name: string;
  /** 监听器总数 */
  listenerCount: number;
  /** 事件名称列表 */
  eventNames: string[];
  /** 每个事件的监听器数量 */
  listenersByEvent: Record<string, number>;
  /** 快照时间戳 */
  timestamp: number;
}

/**
 * EventBus 快照（oh-bridge 消费）
 */
export interface EventBusSnapshot {
  /** Channel 数量 */
  channelCount: number;
  /** 总发布次数 */
  publishCount: number;
  /** 总订阅次数 */
  subscribeCount: number;
  /** 总取消订阅次数 */
  unsubscribeCount: number;
  /** 平均处理耗时（毫秒） */
  avgDuration: number;
  /** 各 Channel 快照 */
  channels: ChannelSnapshot[];
  /** 快照时间戳 */
  timestamp: number;
}

/**
 * Persistor 快照（oh-persist 消费）
 */
export interface PersistorSnapshot {
  /** 存储键名 */
  key: string;
  /** 适配器类型 */
  adapter: string;
  /** 持久化策略 */
  strategy: string;
  /** 总持久化次数 */
  persistCount: number;
  /** 总加载次数 */
  loadCount: number;
  /** 总清除次数 */
  clearCount: number;
  /** 平均持久化耗时（毫秒） */
  avgPersistDuration: number;
  /** 平均加载耗时（毫秒） */
  avgLoadDuration: number;
  /** 存储大小（字节） */
  storageSize: number;
  /** 快照时间戳 */
  timestamp: number;
}

/**
 * Profiler 性能快照（oh-core Profiler 消费）
 *
 * 与 oh-core ProfilerSnapshot 结构对齐，避免跨模块类型依赖。
 */
export interface ProfilerStatSnapshot {
  /** 操作标识 */
  operation: string;
  /** 来源模块 */
  module: string;
  /** 采样次数 */
  count: number;
  /** 平均耗时（毫秒） */
  avgDuration: number;
  /** 最小耗时（毫秒） */
  minDuration: number;
  /** 最大耗时（毫秒） */
  maxDuration: number;
  /** P95 耗时（毫秒） */
  p95Duration: number;
  /** P99 耗时（毫秒） */
  p99Duration: number;
  /** 超阈值次数 */
  exceededCount: number;
  /** 最近采样时间戳 */
  lastTimestamp: number;
}

export interface ProfilerAlertSnapshot {
  /** 操作标识 */
  operation: string;
  /** 来源模块 */
  module: string;
  /** 触发的耗时（毫秒） */
  duration: number;
  /** 阈值（毫秒） */
  threshold: number;
  /** 超出倍数 */
  excessRatio: number;
  /** 告警时间戳 */
  timestamp: number;
  /** 是否已处理 */
  handled: boolean;
}

export interface ProfilerSnapshotData {
  /** 全局聚合统计（按 operation 分组，按平均耗时降序） */
  stats: ProfilerStatSnapshot[];
  /** 最近告警列表（最新在后） */
  alerts: ProfilerAlertSnapshot[];
  /** 总采样次数 */
  totalRecords: number;
  /** 是否启用 */
  enabled: boolean;
  /** 快照时间戳 */
  timestamp: number;
}

/**
 * DevTools 全局快照（聚合所有已注册模块）
 */
export interface DevToolsSnapshot {
  /** 各模块快照（仅包含已注册模块） */
  modules: {
    inject?: ContainerSnapshot;
    state?: StoreSnapshot[];
    bridge?: EventBusSnapshot;
    persist?: PersistorSnapshot[];
    /** 性能分析数据（Profiler 已启用时包含） */
    profiler?: ProfilerSnapshotData;
  };
  /** 快照生成时间戳 */
  timestamp: number;
  /** 已注册模块列表 */
  registeredModules: DevToolsModule[];
}

/**
 * 快照订阅回调（快照变化时触发）
 */
export type SnapshotListener = (snapshot: DevToolsSnapshot) => void;

/**
 * DevTools 配置
 */
export interface DevToolsConfig {
  /** 是否启用（默认 true；生产环境应设为 false） */
  enabled?: boolean;
  /** 快照自动刷新间隔（毫秒，0 表示仅手动刷新，默认 0） */
  autoRefreshInterval?: number;
  /** 最大保留的快照历史数（默认 20） */
  maxHistory?: number;
}

/**
 * 注册器接口（各模块实现此接口接入 DevTools）
 */
export interface DevToolsRegistrar {
  /** 模块标识 */
  module: DevToolsModule;
  /** 生成当前快照 */
  snapshot(): unknown;
  /** 注销自身 */
  unregister(): void;
}