/**
 * OH-Arsenal 事件总线模块
 * 
 * 提供类型安全、生命周期感知的跨模块事件通信机制
 * 
 * @packageDocumentation
 * 
 * @example
 * ```typescript
 * import { createEventBus, Subscribe } from '@oh-arsenal/bridge';
 * 
 * // 创建事件总线
 * const eventBus = createEventBus();
 * 
 * // 创建 Channel
 * const authChannel = eventBus.channel('auth');
 * 
 * // 定义事件类型
 * type UserLoggedInEvent = { userId: string; timestamp: number };
 * 
 * // 发布事件
 * authChannel.publish<UserLoggedInEvent>('user:login', {
 *   userId: '123',
 *   timestamp: Date.now()
 * });
 * 
 * // 订阅事件（手动）
 * const unsubscribe = authChannel.subscribe<UserLoggedInEvent>('user:login', (payload) => {
 *   console.log('User logged in:', payload.userId);
 * });
 * 
 * // 订阅事件（装饰器，自动生命周期管理）
 * @Subscribe(authChannel, 'user:login')
 * onUserLoggedIn(event: UserLoggedInEvent) {
 *   console.log('User logged in:', event.userId);
 * }
 * ```
 */

// 导出核心类
export { EventBus, createEventBus } from './event-bus';
export { Channel } from './channel';

// 导出事件存储
export { InMemoryEventStore, createInMemoryEventStore } from './event-store';

// 导出装饰器
export { Subscribe, unsubscribeAll, getSubscriptionCount } from './decorators';

// 导出类型定义
export type {
  EventPayload,
  EventRegistry,
  EventHandler,
  SubscribeOptions,
  PublishOptions,
  ChannelConfig,
  EventBusStats,
  RecordedEvent,
  ReplayConfig,
  EventStore,
  EventPersistenceConfig,
  FilterFn,
  FilterChainEntry,
  FilterChainResult,
  Middleware,
  MiddlewareContext,
  MiddlewareEntry,
} from './types';

// 导出错误类型
export { BridgeError, BridgeErrorCode } from './types';

// 导出版本信息
export const VERSION = '0.1.0';