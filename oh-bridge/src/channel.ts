import type { 
  EventPayload, 
  EventHandler, 
  SubscribeOptions, 
  PublishOptions,
  ChannelConfig 
} from './types';
import { BridgeError, BridgeErrorCode } from './types';
import { Logger } from '../../oh-core/src';

/**
 * 事件监听器包装器
 */
interface ListenerWrapper<T extends EventPayload = EventPayload> {
  handler: EventHandler<T>;
  options: Required<SubscribeOptions>;
  id: string;
}

/**
 * Channel 实现
 * 
 * 提供类型安全的事件发布和订阅机制
 */
export class Channel<TEvents extends Record<string, EventPayload> = Record<string, EventPayload>> {
  private listeners: Map<string, ListenerWrapper<any>[]> = new Map();
  private config: Required<ChannelConfig>;
  private listenerIdCounter: number = 0;
  private stats: {
    publishCount: number;
    subscribeCount: number;
    unsubscribeCount: number;
    totalDuration: number;
  } = {
    publishCount: 0,
    subscribeCount: 0,
    unsubscribeCount: 0,
    totalDuration: 0,
  };
  
  constructor(
    public readonly name: string,
    config: ChannelConfig = {}
  ) {
    this.config = {
      debug: config.debug ?? false,
      maxListeners: config.maxListeners ?? 100,
      errorHandler: config.errorHandler ?? 'log',
    };
  }
  
  /**
   * 发布事件
   * 
   * @param event - 事件名称
   * @param payload - 事件载荷
   * @param options - 发布选项
   * 
   * @example
   * ```typescript
   * channel.publish('user:login', { userId: '123', timestamp: Date.now() });
   * ```
   */
  publish<K extends keyof TEvents & string>(
    event: K,
    payload: TEvents[K],
    options: PublishOptions = {}
  ): void {
    const startTime = Date.now();
    this.stats.publishCount++;
    
    const listeners = this.listeners.get(event);
    if (!listeners || listeners.length === 0) {
      if (this.config.debug) {
        Logger.debug('bridge', `Channel "${this.name}": No listeners for event "${event}"`);
      }
      return;
    }
    
    // 按优先级排序
    const sortedListeners = [...listeners].sort((a, b) => 
      a.options.priority - b.options.priority
    );
    
    // 执行处理器
    const processListener = async (wrapper: ListenerWrapper<any>) => {
      try {
        // 检查过滤器
        if (wrapper.options.filter && !wrapper.options.filter(payload)) {
          return;
        }
        
        // 如果是 once，先自动取消订阅，确保处理器内再次 publish 同一事件时不会重复触发
        if (wrapper.options.once) {
          this.unsubscribe(event, wrapper.handler);
        }
        
        // 执行处理器
        await wrapper.handler(payload);
      } catch (error) {
        this.handleError(error, event);
      }
    };
    
    // 同步或异步执行
    if (options.async) {
      Promise.all(sortedListeners.map(processListener));
    } else {
      sortedListeners.forEach(listener => {
        processListener(listener).catch(error => this.handleError(error, event));
      });
    }
    
    this.stats.totalDuration += Date.now() - startTime;
    
    if (this.config.debug) {
      Logger.debug('bridge', `Channel "${this.name}": Published "${event}" to ${sortedListeners.length} listeners`);
    }
  }
  
  /**
   * 订阅事件
   * 
   * @param event - 事件名称
   * @param handler - 事件处理器
   * @param options - 订阅选项
   * @returns 取消订阅函数
   * 
   * @example
   * ```typescript
   * const unsubscribe = channel.subscribe('user:login', (payload) => {
   *   console.log('User logged in:', payload.userId);
   * });
   * ```
   */
  subscribe<K extends keyof TEvents & string>(
    event: K,
    handler: EventHandler<TEvents[K]>,
    options: SubscribeOptions = {}
  ): () => void {
    const requiredOptions: Required<SubscribeOptions> = {
      once: options.once ?? false,
      priority: options.priority ?? 0,
      filter: options.filter ?? (() => true),
    };
    
    // 检查监听器数量限制
    const existingListeners = this.listeners.get(event) ?? [];
    if (existingListeners.length >= this.config.maxListeners) {
      throw new BridgeError(
        `Max listeners exceeded for channel "${this.name}", event "${event}": ${this.config.maxListeners}`,
        BridgeErrorCode.SUBSCRIBE_FAILED,
        this.name,
        event
      );
    }
    
    // 创建监听器包装器
    const wrapper: ListenerWrapper<TEvents[K]> = {
      handler: handler as EventHandler<any>,
      options: requiredOptions,
      id: `listener_${++this.listenerIdCounter}`,
    };
    
    // 添加监听器
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event)!.push(wrapper as ListenerWrapper<any>);
    
    this.stats.subscribeCount++;
    
    if (this.config.debug) {
      Logger.debug('bridge', `Channel "${this.name}": Subscribed to "${event}" (${wrapper.id})`);
    }
    
    // 返回取消订阅函数
    return () => this.unsubscribe(event, handler);
  }
  
  /**
   * 取消订阅
   * 
   * @param event - 事件名称
   * @param handler - 事件处理器（可选，不传则取消所有）
   */
  unsubscribe<K extends keyof TEvents & string>(
    event: K,
    handler?: EventHandler<TEvents[K]>
  ): void {
    const listeners = this.listeners.get(event);
    if (!listeners) return;
    
    if (handler) {
      // 取消特定处理器
      const filtered = listeners.filter(l => l.handler !== handler);
      if (filtered.length !== listeners.length) {
        this.listeners.set(event, filtered);
        this.stats.unsubscribeCount++;
      }
      
      // 如果没有任何监听器了，删除事件
      if (filtered.length === 0) {
        this.listeners.delete(event);
      }
    } else {
      // 取消所有处理器
      this.listeners.delete(event);
      this.stats.unsubscribeCount += listeners.length;
    }
    
    if (this.config.debug) {
      Logger.debug('bridge', `Channel "${this.name}": Unsubscribed from "${event}"`);
    }
  }
  
  /**
   * 检查是否有监听器
   * 
   * @param event - 事件名称（可选，不传则检查所有）
   */
  hasListeners(event?: keyof TEvents & string): boolean {
    if (event) {
      const listeners = this.listeners.get(event);
      return !!listeners && listeners.length > 0;
    }
    
    // 检查所有事件
    for (const listeners of this.listeners.values()) {
      if (listeners.length > 0) return true;
    }
    return false;
  }
  
  /**
   * 获取监听器数量
   * 
   * @param event - 事件名称（可选，不传则返回总数）
   */
  listenerCount(event?: keyof TEvents & string): number {
    if (event) {
      return this.listeners.get(event)?.length ?? 0;
    }
    
    let total = 0;
    for (const listeners of this.listeners.values()) {
      total += listeners.length;
    }
    return total;
  }
  
  /**
   * 获取事件名称列表
   */
  eventNames(): string[] {
    return Array.from(this.listeners.keys());
  }
  
  /**
   * 清除所有监听器
   */
  clear(): void {
    this.stats.unsubscribeCount += this.listenerCount();
    this.listeners.clear();
    
    if (this.config.debug) {
      Logger.debug('bridge', `Channel "${this.name}": Cleared all listeners`);
    }
  }
  
  /**
   * 获取统计信息
   */
  getStats() {
    const avgDuration = this.stats.publishCount > 0 
      ? this.stats.totalDuration / this.stats.publishCount 
      : 0;
    
    return {
      ...this.stats,
      avgDuration,
      listenerCount: this.listenerCount(),
      eventCount: this.listeners.size,
    };
  }
  
  /**
   * 处理错误
   */
  private handleError(error: any, event: string): void {
    switch (this.config.errorHandler) {
      case 'throw':
        throw new BridgeError(
          `Handler error for event "${event}": ${error instanceof Error ? error.message : String(error)}`,
          BridgeErrorCode.HANDLER_ERROR,
          this.name,
          event
        );
      
      case 'log':
        Logger.error('bridge', `Channel "${this.name}": Handler error for event "${event}":`, error);
        break;
      
      case 'ignore':
        // 静默忽略
        break;
    }
  }
}