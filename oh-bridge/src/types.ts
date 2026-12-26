/**
 * OH-Arsenal 事件总线类型定义
 * 
 * @packageDocumentation
 */

/**
 * 事件载荷类型（泛型约束）
 */
export type EventPayload = Record<string, any>;

/**
 * 事件注册表
 * 
 * 用于编译期类型检查
 */
export interface EventRegistry {
  [eventName: string]: EventPayload;
}

/**
 * 事件处理器类型
 */
export type EventHandler<T extends EventPayload = EventPayload> = (payload: T) => void | Promise<void>;

/**
 * 事件订阅选项
 */
export interface SubscribeOptions {
  /**
   * 是否只订阅一次（自动取消）
   * @default false
   */
  once?: boolean;
  
  /**
   * 优先级（数值越小优先级越高）
   * @default 0
   */
  priority?: number;
  
  /**
   * 过滤器函数（只处理符合条件的载荷）
   */
  filter?: (payload: EventPayload) => boolean;
}

/**
 * 事件发布选项
 */
export interface PublishOptions {
  /**
   * 是否异步发布（不等待处理器完成）
   * @default false
   */
  async?: boolean;
  
  /**
   * 是否立即执行（同步）
   * @default true
   */
  immediate?: boolean;
}

/**
 * Channel 配置
 */
export interface ChannelConfig {
  /**
   * 是否启用调试模式
   * @default false
   */
  debug?: boolean;
  
  /**
   * 最大监听器数量（防止内存泄漏）
   * @default 100
   */
  maxListeners?: number;
  
  /**
   * 错误处理策略
   * - `throw`: 抛出错误
   * - `log`: 记录日志
   * - `ignore`: 忽略错误
   * @default 'log'
   */
  errorHandler?: 'throw' | 'log' | 'ignore';

  /**
   * 性能计时源（鸭子类型，避免循环依赖 oh-core 具体类）
   *
   * 注入后 publish 耗时自动记录（典型用法：传入 oh-core Profiler 单例）。
   * 不注入时行为与 v0.1.x 完全一致（零开销）。
   */
  profiler?: {
    time<T>(operation: string, module: string, fn: () => T): T;
  };

  /**
   * 处理器错误上报函数（鸭子类型）
   *
   * 注入后 handler 执行失败自动上报（典型用法：接入 oh-core ReporterCenter）。
   * 与 errorHandler 策略并行：errorHandler 决定本地行为，onError 决定上报。
   */
  onError?: (error: Error, event: string) => void;
}

/**
 * 事件总线统计信息
 */
export interface EventBusStats {
  /**
   * 总发布次数
   */
  publishCount: number;
  
  /**
   * 总订阅次数
   */
  subscribeCount: number;
  
  /**
   * 总取消订阅次数
   */
  unsubscribeCount: number;
  
  /**
   * 活跃 Channel 数量
   */
  channelCount: number;
  
  /**
   * 平均处理耗时（毫秒）
   */
  avgDuration: number;
}

/**
 * 错误码枚举
 */
export enum BridgeErrorCode {
  /**
   * Channel 未找到
   */
  CHANNEL_NOT_FOUND = 'CHANNEL_NOT_FOUND',
  
  /**
   * 事件未注册
   */
  EVENT_NOT_REGISTERED = 'EVENT_NOT_REGISTERED',
  
  /**
   * 处理器错误
   */
  HANDLER_ERROR = 'HANDLER_ERROR',
  
  /**
   * 订阅失败
   */
  SUBSCRIBE_FAILED = 'SUBSCRIBE_FAILED',
  
  /**
   * 发布失败
   */
  PUBLISH_FAILED = 'PUBLISH_FAILED',
}

/**
 * 事件总线错误
 */
export class BridgeError extends Error {
  constructor(
    message: string,
    public code: BridgeErrorCode,
    public channel?: string,
    public event?: string
  ) {
    super(message);
    this.name = 'BridgeError';
  }
}