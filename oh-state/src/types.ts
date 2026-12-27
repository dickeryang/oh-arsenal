/**
 * OH-Arsenal 状态管理类型定义
 * 
 * @packageDocumentation
 */

/**
 * Store 定义
 */
export interface StoreDefinition<S extends object = object> {
  /**
   * 状态定义函数
   */
  state: () => S;
  
  /**
   * Actions（同步/异步方法）
   */
  actions?: Record<string, (this: Store<S>, ...args: any[]) => any>;
  
  /**
   * Getters（计算属性）
   */
  getters?: Record<string, (this: Store<S>) => any>;
  
  /**
   * 持久化配置
   */
  persist?: PersistConfig;

  /**
   * 性能计时源（鸭子类型，避免循环依赖 oh-core 具体类）
   *
   * 注入后 callAction 耗时自动记录（典型用法：传入 oh-core Profiler 单例）。
   * 不注入时行为与 v0.1.x 完全一致（零开销）。
   */
  profiler?: {
    time<T>(operation: string, module: string, fn: () => T): T;
  };

  /**
   * 错误上报函数（鸭子类型）
   *
   * 注入后 action 执行失败自动上报（典型用法：接入 oh-core ReporterCenter）。
   * StateError（action 未找到等预期错误）不上报。
   */
  onError?: (error: Error, actionName: string) => void;

  /**
   * 状态历史配置（可选）
   *
   * 配置后 Store 启用 undo/redo 与时间旅行能力：
   * - 每次状态变更自动推入历史快照（深拷贝隔离）
   * - `store.undo()` / `store.redo()` 撤销/重做
   * - `store.travelTo(index)` 时间旅行到任意历史点
   *
   * 不配置时行为与 v0.2.x 完全一致（零开销）。
   *
   * @example
   * ```typescript
   * const store = defineStore('counter', {
   *   state: () => ({ count: 0 }),
   *   history: { maxSize: 50 },
   * });
   * store.callAction('increment');
   * store.undo(); // 回到 count: 0
   * ```
   */
  history?: HistoryConfigShape;

  /**
   * 状态同步配置（可选，跨标签页/跨窗口同步）
   *
   * 配置后 Store 启用状态同步：本地变更广播到远端（其他标签页），
   * 远端变更自动应用（回环抑制 + 序列去重由 SyncManager 内建）。
   *
   * 依赖 SyncManager 实例（应用层创建并注入，避免 oh-state 直接依赖传输层）。
   * 不配置时行为与 v0.2.x 完全一致（零开销）。
   *
   * @example
   * ```typescript
   * // 应用层：创建同步管理器（浏览器跨标签页）
   * import { SyncManager, StorageEventBridge } from '@oh-arsenal/state';
   * const syncManager = new SyncManager({
   *   bridge: new StorageEventBridge({ storage: localStorage, eventTarget: window }),
   * });
   *
   * // Store 配置 sync
   * const store = defineStore('counter', {
   *   state: () => ({ count: 0 }),
   *   sync: { manager: syncManager },
   * });
   * // 本地 increment → 广播到远端；远端变更 → 自动应用
   * ```
   */
  sync?: SyncConfigShape;
}

/**
 * 同步配置形状（结构类型，避免 types.ts 依赖 sync-manager 造成循环导入）
 *
 * SyncManager 实例满足此结构；Store 通过鸭子类型消费。
 */
export interface SyncConfigShape {
  /**
   * 同步管理器实例（必填）
   *
   * 应用层创建（决定传输机制：StorageEventBridge/BroadcastChannel/WebSocket）。
   * Store 注册到此管理器并桥接状态变更广播。
   */
  manager: SyncManagerLike;

  /**
   * 是否广播本地状态变更（默认 true）
   *
   * false 时：Store 仅接收远端变更（applyState），不主动广播（单向同步场景）。
   */
  broadcastLocal?: boolean;

  /**
   * 远端变更应用策略
   * - `replace`（默认）：远端状态整体替换本地（batchUpdate）
   * - `merge`：远端状态浅合并到本地（Object.assign 语义）
   */
  applyStrategy?: 'replace' | 'merge';
}

/**
 * 同步管理器形状（结构类型，避免 types.ts 依赖 sync-manager 造成循环导入）
 *
 * SyncManager 实例满足此结构；Store 通过鸭子类型消费。
 */
export interface SyncManagerLike {
  registerStore(store: string, handlers: StoreSyncHandlersLike): void;
  unregisterStore(store: string): boolean;
  broadcastStateChange(store: string, state: Record<string, unknown>): void;
}

/**
 * Store 同步处理器形状（结构类型）
 *
 * Store 注册到 SyncManager 时提供此回调集。
 */
export interface StoreSyncHandlersLike {
  getState: () => Record<string, unknown> | undefined;
  applyState: (state: Record<string, unknown>) => void;
}

/**
 * 历史配置形状（结构类型，避免 types.ts 依赖 history.ts 造成循环导入）
 */
export interface HistoryConfigShape {
  /** 是否启用历史记录（默认 true） */
  enabled?: boolean;
  /** 栈深上限（默认 50） */
  maxSize?: number;
}

/**
 * 持久化配置
 */
export interface PersistConfig {
  /**
   * 持久化适配器
   * - `preferences`: 系统 preferences
   * - `relationalStore`: 关系型数据库
   * - `file`: 文件存储
   */
  adapter: 'preferences' | 'relationalStore' | 'file';
  
  /**
   * 存储键名
   */
  key: string;
  
  /**
   * 持久化策略
   * - `immediate`: 立即持久化
   * - `lazy`: 延迟持久化（合并多次更新）
   * - `incremental`: 增量持久化
   */
  strategy?: 'immediate' | 'lazy' | 'incremental';
  
  /**
   * 只持久化部分字段
   */
  pick?: string[];
  
  /**
   * 版本号（用于迁移）
   */
  version?: number;
  
  /**
   * 版本迁移函数
   */
  migrate?: (state: any, fromVersion: number) => any;

  /**
   * 延迟持久化的延迟时间（毫秒）
   * @default 500
   */
  delay?: number;

  /**
   * 是否加密持久化数据（状态加密）
   * @default false
   *
   * 启用后持久化数据经 cipher 加密存储（防明文落盘）；load 时自动解密还原。
   * 需配合 encryptionKey；cipher 可注入真实算法（默认 base64 混淆，非真加密）。
   *
   * 依赖 persistor 工厂注入真实存储 + 加密管道（内置简化路径仅日志，加密无意义）。
   *
   * @example
   * ```typescript
   * persist: {
   *   adapter: 'preferences',
   *   key: 'user_store',
   *   encrypt: true,
   *   encryptionKey: 'my-secret-key',
   *   cipher: myAesCipher,  // 可选：注入真实 AES（默认 base64）
   *   persistor: (cfg) => createPersistor(cfg),  // 工厂透传 encrypt/cipher
   * }
   * ```
   */
  encrypt?: boolean;

  /**
   * 加密密钥（encrypt=true 时必填）
   */
  encryptionKey?: string;

  /**
   * 加密 cipher（可选，结构等价于 oh-persist 的 PersistCipher/StateCipher）
   *
   * 注入后加密使用此 cipher（而非默认 base64 混淆）；生产环境注入真实 AES/SM4。
   * 鸭子类型避免 oh-state 直接依赖 oh-persist（结构一致可互换）。
   *
   * @example
   * ```typescript
   * const aesCipher: StateCipherShape = {
   *   encrypt: async (data, key) => myAesEncrypt(data, key),
   *   decrypt: async (data, key) => myAesDecrypt(data, key),
   * };
   * ```
   */
  cipher?: StateCipherShape;

  /**
   * 持久化插件列表（鸭子类型，避免循环依赖 oh-persist 具体类）
   *
   * 配置后 Store 的 persist/load 委托给插件化 Persistor 执行
   * （字段过滤/加密/压缩/迁移/防抖等管道能力）。
   *
   * 典型用法：传入 oh-persist 的 createXxxPlugin 工厂产物。
   * 不配置时 Store 使用内置简化持久化（与 v0.2.x 一致）。
   *
   * @example
   * ```typescript
   * import { createFieldFilterPlugin } from '@oh-arsenal/persist';
   *
   * const store = defineStore('user', {
   *   state: () => ({ token: '', theme: 'light' }),
   *   persist: {
   *     adapter: 'preferences',
   *     key: 'user_store',
   *     plugins: [createFieldFilterPlugin({ omit: ['token'] })],
   *   },
   * });
   * ```
   */
  plugins?: PersistPluginShape[];

  /**
   * Persistor 工厂（鸭子类型，可选注入）
   *
   * 注入后 Store 的 persist/load/clear 委托给工厂创建的 Persistor 执行
   * （真实存储 + 插件管道 + 版本迁移）；不注入时 Store 使用内置简化持久化
   * （仅日志输出，与 v0.2.x 一致）。
   *
   * 依赖方向：oh-state 不直接依赖 oh-persist（避免循环依赖与包膨胀），
   * 由应用层组装注入：`persist: { ..., persistor: (cfg) => createPersistor(cfg) }`。
   *
   * @example
   * ```typescript
   * import { createPersistor } from '@oh-arsenal/persist';
   *
   * const store = defineStore('user', {
   *   state: () => ({ token: '', theme: 'light' }),
   *   persist: {
   *     adapter: 'preferences',
   *     key: 'user_store',
   *     persistor: (cfg) => createPersistor(cfg),  // 应用层注入
   *   },
   * });
   * ```
   */
  persistor?: (config: PersistConfig) => PersistorLike;
}

/**
 * Persistor 形状（结构类型，避免 types.ts 依赖 oh-persist 造成跨包耦合）
 *
 * oh-persist 的 Persistor 满足此结构；Store 通过鸭子类型消费。
 */
export interface PersistorLike {
  persist(state: any, immediate?: boolean): Promise<void>;
  load<T>(): Promise<T | null>;
  clear(): Promise<void>;
  getPluginManager?(): unknown;
}

/**
 * 加密 cipher 形状（结构类型，避免 types.ts 依赖 oh-persist 造成跨包耦合）
 *
 * oh-persist 的 StateCipher/PersistCipher 满足此结构（结构一致可互换）；
 * Store 经 persistor 工厂透传给真实 Persistor 消费。
 */
export interface StateCipherShape {
  /** 加密（输入序列化数据，输出加密数据） */
  encrypt: (data: string | Uint8Array, key: string) => string | Uint8Array | Promise<string | Uint8Array>;
  /** 解密（输入加密数据，输出原始序列化数据） */
  decrypt: (data: string | Uint8Array, key: string) => string | Uint8Array | Promise<string | Uint8Array>;
}

/**
 * 持久化插件形状（结构类型，避免 types.ts 依赖 oh-persist 造成跨包耦合）
 *
 * oh-persist 的 PersistPlugin 满足此结构；Store 通过鸭子类型消费。
 */
export interface PersistPluginShape {
  /** 插件名称 */
  name: string;
  /** 优先级（数值越小越先执行） */
  priority?: number;
  /** 是否启用 */
  enabled?: boolean;
  [key: string]: unknown;
}

/**
 * 状态更新选项
 */
export interface UpdateOptions {
  /**
   * 是否触发更新通知
   * @default true
   */
  notify?: boolean;
  
  /**
   * 是否持久化
   * @default false
   */
  persist?: boolean;
}

/**
 * 状态订阅选项
 */
export interface SubscribeOptions {
  /**
   * 是否立即触发一次
   * @default false
   */
  immediate?: boolean;
  
  /**
   * 深度订阅（监听嵌套属性）
   * @default false
   */
  deep?: boolean;
}

/**
 * 状态卸载函数
 */
export type UnsubscribeFn = () => void;

/**
 * Store 实例接口
 */
export interface Store<S extends object = object> {
  /**
   * Store 名称
   */
  readonly name: string;
  
  /**
   * 获取状态（只读）
   */
  readonly state: S;
  
  /**
   * 订阅状态变化
   * 
   * @param callback - 回调函数
   * @param options - 订阅选项
   * @returns 取消订阅函数
   */
  subscribe(callback: (state: S) => void, options?: SubscribeOptions): UnsubscribeFn;
  
  /**
   * 重置状态到初始值
   */
  reset(): void;
  
  /**
   * 持久化到存储
   */
  persist(): Promise<void>;
  
  /**
   * 从存储加载状态
   */
  load(): Promise<void>;
  
  /**
   * 清除持久化数据
   */
  clear(): Promise<void>;
  
  /**
   * 获取所有 actions 名称
   */
  getActions(): string[];
  
  /**
   * 获取所有 getters 名称
   */
  getGetters(): string[];
  
  /**
   * 调用 action
   */
  callAction(name: string, ...args: any[]): any;
  
  /**
   * 访问 getter
   */
  getGetter(name: string): any;

  /**
   * 撤销到上一个状态快照（需配置 history）
   *
   * @returns 撤销后的状态；无历史可撤销时返回 null
   */
  undo(): S | null;

  /**
   * 重做到下一个状态快照（需配置 history）
   *
   * @returns 重做后的状态；无未来可重做时返回 null
   */
  redo(): S | null;

  /**
   * 时间旅行：跳转到任意历史快照点（需配置 history）
   *
   * @param index - 目标快照索引（0 = 最早历史，past.length = 当前）
   * @returns 跳转后的状态；索引越界或已在目标点返回 null
   */
  travelTo(index: number): S | null;

  /**
   * 是否可撤销（需配置 history）
   */
  canUndo(): boolean;

  /**
   * 是否可重做（需配置 history）
   */
  canRedo(): boolean;

  /**
   * 获取历史快照总数（含 past/present/future，需配置 history）
   */
  historyCount(): number;

  /**
   * 获取历史管理器实例（高级用法：订阅历史事件、读取全部快照）
   *
   * @returns HistoryManager 实例；未配置 history 时返回 undefined
   */
  getHistory(): HistoryManagerLike<S> | undefined;
}

/**
 * 历史管理器结构类型（避免 types.ts 依赖 history.ts 造成循环导入）
 *
 * StoreImpl.getHistory() 返回的 HistoryManager 满足此结构。
 */
export interface HistoryManagerLike<S> {
  getCurrent(): S;
  allSnapshots(): S[];
  currentIndex(): number;
  canUndo(): boolean;
  canRedo(): boolean;
  totalCount(): number;
  undo(): S | null;
  redo(): S | null;
  travelTo(index: number): S | null;
  reset(initialState?: S): void;
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
  onChange(listener: (event: { type: string; state: S; index?: number }) => void): () => void;
}

/**
 * 错误码枚举
 */
export enum StateErrorCode {
  /**
   * Store 未找到
   */
  STORE_NOT_FOUND = 'STORE_NOT_FOUND',
  
  /**
   * Action 未找到
   */
  ACTION_NOT_FOUND = 'ACTION_NOT_FOUND',
  
  /**
   * Getter 未找到
   */
  GETTER_NOT_FOUND = 'GETTER_NOT_FOUND',
  
  /**
   * 持久化失败
   */
  PERSIST_FAILED = 'PERSIST_FAILED',
  
  /**
   * 加载失败
   */
  LOAD_FAILED = 'LOAD_FAILED',
}

/**
 * 状态管理错误
 */
export class StateError extends Error {
  constructor(
    message: string,
    public code: StateErrorCode,
    public store?: string
  ) {
    super(message);
    this.name = 'StateError';
  }
}