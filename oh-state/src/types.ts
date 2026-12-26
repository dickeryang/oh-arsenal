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