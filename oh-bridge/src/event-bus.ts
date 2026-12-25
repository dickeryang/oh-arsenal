import { Channel } from './channel';
import type { ChannelConfig, EventBusStats, EventPayload } from './types';
import { BridgeError, BridgeErrorCode } from './types';

/**
 * EventBus 实现
 * 
 * 管理多个 Channel，提供统一的事件总线
 */
export class EventBus {
  private channels: Map<string, Channel<any>> = new Map();
  private config: ChannelConfig;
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
  
  constructor(config: ChannelConfig = {}) {
    this.config = config;
  }
  
  /**
   * 创建或获取 Channel
   * 
   * @param name - Channel 名称
   * @param config - Channel 配置（可选）
   * @returns Channel 实例
   * 
   * @example
   * ```typescript
   * const authChannel = eventBus.channel('auth');
   * const cartChannel = eventBus.channel('cart');
   * ```
   */
  channel<TEvents extends Record<string, EventPayload> = Record<string, EventPayload>>(
    name: string,
    config?: ChannelConfig
  ): Channel<TEvents> {
    // 如果已存在，返回现有 Channel
    const existing = this.channels.get(name);
    if (existing) {
      return existing as Channel<TEvents>;
    }
    
    // 创建新 Channel
    const channel = new Channel<TEvents>(name, { ...this.config, ...config });
    this.channels.set(name, channel);
    
    if (this.config.debug) {
      console.log(`[OH-Arsenal] EventBus: Created channel "${name}"`);
    }
    
    return channel;
  }
  
  /**
   * 获取 Channel
   * 
   * @param name - Channel 名称
   * @returns Channel 实例，如果不存在则返回 undefined
   */
  getChannel(name: string): Channel<any> | undefined {
    return this.channels.get(name);
  }
  
  /**
   * 检查 Channel 是否存在
   * 
   * @param name - Channel 名称
   */
  hasChannel(name: string): boolean {
    return this.channels.has(name);
  }
  
  /**
   * 删除 Channel
   * 
   * @param name - Channel 名称
   * @returns 是否删除成功
   */
  removeChannel(name: string): boolean {
    const channel = this.channels.get(name);
    if (!channel) return false;
    
    channel.clear();
    this.channels.delete(name);
    
    if (this.config.debug) {
      console.log(`[OH-Arsenal] EventBus: Removed channel "${name}"`);
    }
    
    return true;
  }
  
  /**
   * 获取所有 Channel 名称
   */
  getChannelNames(): string[] {
    return Array.from(this.channels.keys());
  }
  
  /**
   * 清除所有 Channel
   */
  clear(): void {
    for (const channel of this.channels.values()) {
      channel.clear();
    }
    this.channels.clear();
    
    if (this.config.debug) {
      console.log('[OH-Arsenal] EventBus: Cleared all channels');
    }
  }
  
  /**
   * 获取统计信息
   */
  getStats(): EventBusStats {
    let publishCount = 0;
    let subscribeCount = 0;
    let unsubscribeCount = 0;
    let totalDuration = 0;
    let channelCount = 0;
    
    for (const channel of this.channels.values()) {
      const channelStats = channel.getStats();
      publishCount += channelStats.publishCount;
      subscribeCount += channelStats.subscribeCount;
      unsubscribeCount += channelStats.unsubscribeCount;
      totalDuration += channelStats.totalDuration;
      channelCount++;
    }
    
    const avgDuration = publishCount > 0 ? totalDuration / publishCount : 0;
    
    return {
      publishCount,
      subscribeCount,
      unsubscribeCount,
      channelCount,
      avgDuration,
    };
  }
}

/**
 * 创建 EventBus 实例
 * 
 * @param config - EventBus 配置
 * @returns EventBus 实例
 * 
 * @example
 * ```typescript
 * const eventBus = createEventBus();
 * const authChannel = eventBus.channel('auth');
 * ```
 */
export function createEventBus(config?: ChannelConfig): EventBus {
  return new EventBus(config);
}