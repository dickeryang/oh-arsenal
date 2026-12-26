/**
 * OH-Arsenal 开发者工具类型定义
 *
 * 提供跨模块统一的注册表与快照能力，供 DevTools 面板消费
 *
 * @packageDocumentation
 */

/**
 * 可注册模块类型标识
 */
export type DevToolsModule = 'inject' | 'state' | 'bridge' | 'persist';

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
 * DevTools 全局快照（聚合所有已注册模块）
 */
export interface DevToolsSnapshot {
  /** 各模块快照（仅包含已注册模块） */
  modules: {
    inject?: ContainerSnapshot;
    state?: StoreSnapshot[];
    bridge?: EventBusSnapshot;
    persist?: PersistorSnapshot[];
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