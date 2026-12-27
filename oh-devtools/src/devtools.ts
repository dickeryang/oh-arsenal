import type {
  DevToolsConfig,
  DevToolsModule,
  DevToolsSnapshot,
  DevToolsRegistrar,
  SnapshotListener,
  StoreSnapshot,
  ContainerSnapshot,
  EventBusSnapshot,
  ChannelSnapshot,
  PersistorSnapshot,
} from './types';

/**
 * DevTools 核心：注册表 + 快照聚合 + 历史管理
 *
 * 单例模式，各模块（inject/state/bridge/persist）通过 register() 接入，
 * snapshot() 聚合所有已注册模块的当前状态，供 DevTools 面板渲染。
 *
 * @example
 * ```typescript
 * import { DevTools } from '@oh-arsenal/devtools';
 *
 * // 注册 Store（oh-state）
 * DevTools.registerStore('counter', store);
 *
 * // 注册 Container（oh-inject）
 * DevTools.registerContainer('main', container);
 *
 * // 获取聚合快照
 * const snap = DevTools.snapshot();
 * console.log(snap.modules.state); // StoreSnapshot[]
 *
 * // 订阅快照变化
 * const unsubscribe = DevTools.subscribe((s) => console.log(s.timestamp));
 * ```
 */
class DevToolsImpl {
  private config: Required<DevToolsConfig>;
  private listeners: Set<SnapshotListener> = new Set();
  private history: DevToolsSnapshot[] = [];
  private autoRefreshTimer?: ReturnType<typeof setInterval>;
  private disposed = false;

  // 模块注册表（按模块类型分组）
  private stores: Map<string, StoreRegistrar> = new Map();
  private containers: Map<string, ContainerRegistrar> = new Map();
  private eventBuses: Map<string, EventBusRegistrar> = new Map();
  private persistors: Map<string, PersistorRegistrar> = new Map();

  /**
   * Profiler 数据源（鸭子类型接口，避免循环依赖 oh-core）
   *
   * 通过 registerProfiler() 注入，snapshot() 时自动拉取性能数据。
   */
  private profiler?: ProfilerDataSource;

  constructor(config: DevToolsConfig = {}) {
    this.config = {
      enabled: config.enabled ?? true,
      autoRefreshInterval: config.autoRefreshInterval ?? 0,
      maxHistory: config.maxHistory ?? 20,
    };

    if (this.config.enabled && this.config.autoRefreshInterval > 0) {
      this.startAutoRefresh();
    }
  }

  // ========== Store 注册（oh-state） ==========

  /**
   * 注册 Store 到 DevTools
   *
   * @param name - Store 名称（需与 defineStore 的 name 一致）
   * @param store - StoreImpl 实例（需暴露 getActions/getGetters/subscribe）
   */
  registerStore(name: string, store: StoreLike): void {
    if (this.disposed || !this.config.enabled) return;
    this.stores.set(name, new StoreRegistrar(name, store));
    this.notifyListeners();
  }

  /**
   * 注销 Store
   */
  unregisterStore(name: string): void {
    const reg = this.stores.get(name);
    if (reg) {
      reg.dispose();
      this.stores.delete(name);
      this.notifyListeners();
    }
  }

  // ========== Container 注册（oh-inject） ==========

  /**
   * 注册 Container 到 DevTools
   *
   * @param name - Container 标识（如 'main'、'test'）
   * @param container - Container 实例（需暴露 getStats）
   */
  registerContainer(name: string, container: ContainerLike): void {
    if (this.disposed || !this.config.enabled) return;
    this.containers.set(name, new ContainerRegistrar(name, container));
    this.notifyListeners();
  }

  /**
   * 注销 Container
   */
  unregisterContainer(name: string): void {
    this.containers.delete(name);
    this.notifyListeners();
  }

  // ========== EventBus 注册（oh-bridge） ==========

  /**
   * 注册 EventBus 到 DevTools
   *
   * @param name - EventBus 标识（如 'global'）
   * @param eventBus - EventBus 实例（需暴露 getStats/getChannelNames）
   */
  registerEventBus(name: string, eventBus: EventBusLike): void {
    if (this.disposed || !this.config.enabled) return;
    this.eventBuses.set(name, new EventBusRegistrar(name, eventBus));
    this.notifyListeners();
  }

  /**
   * 注销 EventBus
   */
  unregisterEventBus(name: string): void {
    this.eventBuses.delete(name);
    this.notifyListeners();
  }

  // ========== Persistor 注册（oh-persist） ==========

  /**
   * 注册 Persistor 到 DevTools
   *
   * @param name - Persistor 标识（如 'user-store'）
   * @param persistor - Persistor 实例（需暴露 getStats）
   */
  registerPersistor(name: string, persistor: PersistorLike): void {
    if (this.disposed || !this.config.enabled) return;
    this.persistors.set(name, new PersistorRegistrar(name, persistor));
    this.notifyListeners();
  }

  /**
   * 注销 Persistor
   */
  unregisterPersistor(name: string): void {
    this.persistors.delete(name);
    this.notifyListeners();
  }

  // ========== Profiler 数据源注册（oh-core） ==========

  /**
   * 注册 Profiler 数据源到 DevTools
   *
   * 注入后 snapshot() 自动拉取性能分析数据（modules.profiler）。
   * 通常传入 oh-core 的全局 Profiler 单例。
   *
   * @param profiler - Profiler 实例（需满足 ProfilerDataSource 接口）
   *
   * @example
   * ```typescript
   * import { Profiler } from '@oh-arsenal/core';
   * import { DevTools } from '@oh-arsenal/devtools';
   *
   * DevTools.registerProfiler(Profiler);
   * ```
   */
  registerProfiler(profiler: ProfilerDataSource): void {
    if (this.disposed || !this.config.enabled) return;
    this.profiler = profiler;
    this.notifyListeners();
  }

  /**
   * 注销 Profiler 数据源
   */
  unregisterProfiler(): void {
    this.profiler = undefined;
    this.notifyListeners();
  }

  // ========== 快照聚合 ==========

  /**
   * 生成当前聚合快照（所有已注册模块）
   *
   * @returns DevToolsSnapshot（仅包含已注册模块的数据）
   */
  snapshot(): DevToolsSnapshot {
    const modules: DevToolsSnapshot['modules'] = {};

    // oh-inject：取第一个注册的 Container（通常只有一个主容器）
    if (this.containers.size > 0) {
      const firstContainer = Array.from(this.containers.values())[0];
      modules.inject = firstContainer.snapshot();
    }

    // oh-state：所有已注册 Store
    if (this.stores.size > 0) {
      modules.state = Array.from(this.stores.values()).map((reg) => reg.snapshot());
    }

    // oh-bridge：取第一个注册的 EventBus
    if (this.eventBuses.size > 0) {
      const firstBus = Array.from(this.eventBuses.values())[0];
      modules.bridge = firstBus.snapshot();
    }

    // oh-persist：所有已注册 Persistor
    if (this.persistors.size > 0) {
      modules.persist = Array.from(this.persistors.values()).map((reg) => reg.snapshot());
    }

    // oh-core Profiler：性能分析数据（已注册且启用时拉取，带错误保护）
    if (this.profiler) {
      try {
        if (this.profiler.isEnabled()) {
          const pSnap = this.profiler.snapshot();
          modules.profiler = {
            stats: pSnap.stats,
            alerts: pSnap.alerts,
            totalRecords: pSnap.totalRecords,
            enabled: pSnap.enabled,
            timestamp: pSnap.timestamp,
          };
        }
      } catch {
        // Profiler snapshot 抛错：静默，不影响其他模块快照
      }
    }

    const snap: DevToolsSnapshot = {
      modules,
      timestamp: Date.now(),
      registeredModules: this.getRegisteredModules(),
    };

    // 推入历史（环形缓冲）；dispose 后不再记录，避免销毁后快照污染历史
    if (!this.disposed) {
      this.history.push(snap);
      if (this.history.length > this.config.maxHistory) {
        this.history.shift();
      }
    }

    return snap;
  }

  /**
   * 获取已注册模块列表
   */
  private getRegisteredModules(): DevToolsModule[] {
    const modules: DevToolsModule[] = [];
    if (this.containers.size > 0) modules.push('inject');
    if (this.stores.size > 0) modules.push('state');
    if (this.eventBuses.size > 0) modules.push('bridge');
    if (this.persistors.size > 0) modules.push('persist');
    if (this.profiler) modules.push('profiler');
    return modules;
  }

  /**
   * 获取快照历史（最新在后）
   */
  getHistory(): ReadonlyArray<DevToolsSnapshot> {
    return [...this.history];
  }

  /**
   * 清空快照历史
   */
  clearHistory(): void {
    this.history = [];
  }

  // ========== 订阅机制 ==========

  /**
   * 订阅快照变化（注册/注销/手动刷新时触发）
   *
   * @param listener - 快照回调
   * @returns 取消订阅函数
   */
  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    // 立即触发一次（发送当前快照），带错误保护避免监听器抛错中断后续订阅
    try {
      listener(this.snapshot());
    } catch {
      // 监听器抛错：静默，避免级联失败
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 通知所有监听器（生成新快照并分发）
   */
  private notifyListeners(): void {
    if (this.listeners.size === 0) return;
    const snap = this.snapshot();
    this.listeners.forEach((listener) => {
      try {
        listener(snap);
      } catch {
        // 监听器抛错：静默，避免级联失败
      }
    });
  }

  // ========== 自动刷新（可选） ==========

  /**
   * 启动自动刷新定时器
   */
  private startAutoRefresh(): void {
    if (this.autoRefreshTimer) return;
    this.autoRefreshTimer = setInterval(() => {
      this.notifyListeners();
    }, this.config.autoRefreshInterval);
  }

  /**
   * 停止自动刷新
   */
  stopAutoRefresh(): void {
    if (this.autoRefreshTimer) {
      clearInterval(this.autoRefreshTimer);
      this.autoRefreshTimer = undefined;
    }
  }

  // ========== 配置与生命周期 ==========

  /**
   * 更新配置
   *
   * @param config - 新配置（部分字段）
   */
  configure(config: Partial<DevToolsConfig>): void {
    if (config.enabled !== undefined) this.config.enabled = config.enabled;
    if (config.autoRefreshInterval !== undefined) {
      this.config.autoRefreshInterval = config.autoRefreshInterval;
      if (config.autoRefreshInterval > 0 && this.config.enabled) {
        this.startAutoRefresh();
      } else {
        this.stopAutoRefresh();
      }
    }
    if (config.maxHistory !== undefined) this.config.maxHistory = config.maxHistory;
  }

  /**
   * 是否已启用
   */
  isEnabled(): boolean {
    return this.config.enabled;
  }

  /**
   * 销毁 DevTools：注销所有注册、停止自动刷新、清空历史
   *
   * 销毁后 snapshot() 仍可调用（返回空快照），但不再记录历史。
   */
  dispose(): void {
    this.stopAutoRefresh();
    this.stores.forEach((reg) => reg.dispose());
    this.stores.clear();
    this.containers.clear();
    this.eventBuses.clear();
    this.persistors.clear();
    this.profiler = undefined;
    this.listeners.clear();
    this.history = [];
    this.disposed = true;
  }
}

// ========== 内部注册器实现 ==========

/**
 * Store 注册器（包装 StoreLike 提供 snapshot）
 */
class StoreRegistrar implements DevToolsRegistrar {
  module: DevToolsModule = 'state';
  private name: string;
  private store: StoreLike;
  private unsubscribe?: () => void;

  constructor(name: string, store: StoreLike) {
    this.name = name;
    this.store = store;
    // 订阅 Store 状态变化（若支持）
    if (typeof store.subscribe === 'function') {
      this.unsubscribe = store.subscribe(() => {
        // 状态变化时触发 DevTools 监听器（通过外部 notifyListeners）
        // 此处简化：不自动触发，由手动 snapshot() 或外部调用触发
      });
    }
  }

  snapshot(): StoreSnapshot {
    const state = this.store.state as Record<string, unknown>;
    return {
      name: this.name,
      state: JSON.parse(JSON.stringify(state)), // 深拷贝避免面板修改源状态
      actions: this.store.getActions?.() ?? [],
      getters: this.store.getGetters?.() ?? [],
      subscriberCount: this.store.getSubscriberCount?.() ?? 0,
      timestamp: Date.now(),
    };
  }

  unregister(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = undefined;
    }
  }

  dispose(): void {
    this.unregister();
  }
}

/**
 * Container 注册器
 */
class ContainerRegistrar implements DevToolsRegistrar {
  module: DevToolsModule = 'inject';
  private name: string;
  private container: ContainerLike;

  constructor(name: string, container: ContainerLike) {
    this.name = name;
    this.container = container;
  }

  snapshot(): ContainerSnapshot {
    const stats = this.container.getStats();
    const providerNames = this.container.getProviderNames?.() ?? [];
    return {
      providerCount: stats.providerCount,
      instanceCount: stats.instanceCount,
      resolveCount: stats.resolveCount,
      cacheHitRate: stats.cacheHitRate,
      providerNames,
      timestamp: Date.now(),
    };
  }

  unregister(): void {
    // Container 无需清理
  }
}

/**
 * EventBus 注册器
 */
class EventBusRegistrar implements DevToolsRegistrar {
  module: DevToolsModule = 'bridge';
  private name: string;
  private eventBus: EventBusLike;

  constructor(name: string, eventBus: EventBusLike) {
    this.name = name;
    this.eventBus = eventBus;
  }

  snapshot(): EventBusSnapshot {
    const stats = this.eventBus.getStats();
    const channelNames = this.eventBus.getChannelNames?.() ?? [];
    const channels: ChannelSnapshot[] = channelNames.map((chName) => {
      const channel = this.eventBus.getChannel?.(chName);
      return {
        name: chName,
        listenerCount: channel?.listenerCount?.() ?? 0,
        eventNames: channel?.eventNames?.() ?? [],
        listenersByEvent: channel?.getListenersByEvent?.() ?? {},
        timestamp: Date.now(),
      };
    });
    return {
      channelCount: stats.channelCount,
      publishCount: stats.publishCount,
      subscribeCount: stats.subscribeCount,
      unsubscribeCount: stats.unsubscribeCount,
      avgDuration: stats.avgDuration,
      channels,
      timestamp: Date.now(),
    };
  }

  unregister(): void {
    // EventBus 无需清理
  }
}

/**
 * Persistor 注册器
 */
class PersistorRegistrar implements DevToolsRegistrar {
  module: DevToolsModule = 'persist';
  private name: string;
  private persistor: PersistorLike;

  constructor(name: string, persistor: PersistorLike) {
    this.name = name;
    this.persistor = persistor;
  }

  snapshot(): PersistorSnapshot {
    const stats = this.persistor.getStats();
    const config = this.persistor.getConfig?.() ?? {};
    return {
      key: config.key ?? this.name,
      adapter: config.adapter ?? 'unknown',
      strategy: config.strategy ?? 'unknown',
      persistCount: stats.persistCount,
      loadCount: stats.loadCount,
      clearCount: stats.clearCount,
      avgPersistDuration: stats.avgPersistDuration,
      avgLoadDuration: stats.avgLoadDuration,
      storageSize: stats.storageSize,
      timestamp: Date.now(),
    };
  }

  unregister(): void {
    // Persistor 无需清理
  }
}

// ========== 外部依赖接口（鸭子类型，避免循环导入） ==========

/**
 * Store 接口（oh-state StoreImpl 需满足）
 */
export interface StoreLike {
  state: object;
  getActions?(): string[];
  getGetters?(): string[];
  getSubscriberCount?(): number;
  subscribe?(callback: () => void): () => void;
}

/**
 * Container 接口（oh-inject Container 需满足）
 */
export interface ContainerLike {
  getStats(): {
    providerCount: number;
    instanceCount: number;
    resolveCount: number;
    cacheHitRate: number;
  };
  getProviderNames?(): string[];
}

/**
 * Channel 接口（oh-bridge Channel 需满足）
 */
export interface ChannelLike {
  listenerCount(): number;
  eventNames(): string[];
  getListenersByEvent?(): Record<string, number>;
}

/**
 * EventBus 接口（oh-bridge EventBus 需满足）
 */
export interface EventBusLike {
  getStats(): {
    channelCount: number;
    publishCount: number;
    subscribeCount: number;
    unsubscribeCount: number;
    avgDuration: number;
  };
  getChannelNames?(): string[];
  getChannel?(name: string): ChannelLike | undefined;
}

/**
 * Persistor 接口（oh-persist Persistor 需满足）
 */
export interface PersistorLike {
  getStats(): {
    persistCount: number;
    loadCount: number;
    clearCount: number;
    avgPersistDuration: number;
    avgLoadDuration: number;
    storageSize: number;
  };
  getConfig?(): { key?: string; adapter?: string; strategy?: string };
}

/**
 * Profiler 数据源接口（oh-core Profiler 需满足）
 *
 * 鸭子类型避免循环导入 oh-core；snapshot() 时拉取性能数据。
 */
export interface ProfilerDataSource {
  isEnabled(): boolean;
  snapshot(): {
    stats: Array<{
      operation: string;
      module: string;
      count: number;
      avgDuration: number;
      minDuration: number;
      maxDuration: number;
      p95Duration: number;
      p99Duration: number;
      exceededCount: number;
      lastTimestamp: number;
    }>;
    alerts: Array<{
      operation: string;
      module: string;
      duration: number;
      threshold: number;
      excessRatio: number;
      timestamp: number;
      handled: boolean;
    }>;
    totalRecords: number;
    enabled: boolean;
    timestamp: number;
  };
}

// ========== 全局单例 ==========

/**
 * 全局 DevTools 单例
 *
 * 四模块共享同一实例，保证注册表/快照/历史全局一致。
 */
export const DevTools = new DevToolsImpl();

export { DevToolsImpl };