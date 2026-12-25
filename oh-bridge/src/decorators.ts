import { Channel } from './channel';
import type { EventHandler, SubscribeOptions, EventPayload } from './types';

/**
 * 订阅信息记录
 */
interface SubscriptionInfo {
  channel: Channel<any>;
  event: string;
  handler: EventHandler<any>;
  unsubscribe: () => void;
}

/**
 * 组件订阅管理器
 */
class ComponentSubscriptionManager {
  private subscriptions: Map<string, SubscriptionInfo[]> = new Map();
  private componentIdCounter: number = 0;
  
  /**
   * 生成新的组件 ID
   */
  nextComponentId(): string {
    return `component_${++this.componentIdCounter}`;
  }
  
  /**
   * 注册订阅
   */
  register(componentId: string, subscription: SubscriptionInfo): void {
    if (!this.subscriptions.has(componentId)) {
      this.subscriptions.set(componentId, []);
    }
    this.subscriptions.get(componentId)!.push(subscription);
  }
  
  /**
   * 取消组件的所有订阅
   */
  unregisterAll(componentId: string): void {
    const subscriptions = this.subscriptions.get(componentId);
    if (!subscriptions) return;
    
    subscriptions.forEach(sub => sub.unsubscribe());
    this.subscriptions.delete(componentId);
  }
  
  /**
   * 获取组件的订阅数量
   */
  getSubscriptionCount(componentId: string): number {
    return this.subscriptions.get(componentId)?.length ?? 0;
  }
}

// 全局订阅管理器实例
const subscriptionManager = new ComponentSubscriptionManager();

/**
 * @Subscribe 装饰器
 * 
 * 自动管理事件订阅的生命周期，组件销毁时自动取消订阅
 * 
 * @param channel - Channel 实例
 * @param event - 事件名称
 * @param options - 订阅选项
 * @returns 装饰器函数
 * 
 * @example
 * ```typescript
 * @Entry
 * @Component
 * struct UserProfile {
 *   @Subscribe(authChannel, 'user:login')
 *   onUserLoggedIn(event: UserLoggedInEvent) {
 *     console.log('User logged in:', event.userId);
 *   }
 *   
 *   @Subscribe(cartChannel, 'cart:updated', { once: true })
 *   onCartUpdated(event: CartUpdatedEvent) {
 *     console.log('Cart updated:', event.itemCount);
 *   }
 *   
 *   build() {
 *     // ...
 *   }
 * }
 * ```
 */
export function Subscribe<TEvents extends Record<string, EventPayload>>(
  channel: Channel<TEvents>,
  event: keyof TEvents & string,
  options?: SubscribeOptions
) {
  return function (
    target: any,
    propertyKey: string,
    descriptor: TypedPropertyDescriptor<(...args: any[]) => any>
  ): void {
    const originalMethod = descriptor.value;
    if (!originalMethod) {
      throw new Error(`@Subscribe decorator requires a method: ${propertyKey}`);
    }
    
    // 生成组件 ID
    const componentId = subscriptionManager.nextComponentId();
    
    // 包装方法以绑定 this 上下文
    const wrappedHandler: EventHandler<any> = function (this: any, ...args: any[]) {
      return originalMethod.apply(this, args);
    };
    
    // 订阅事件
    const unsubscribe = channel.subscribe(event, wrappedHandler, options);
    
    // 注册订阅信息
    subscriptionManager.register(componentId, {
      channel,
      event,
      handler: wrappedHandler,
      unsubscribe,
    });
    
    // 保存组件 ID 到方法上，以便生命周期钩子使用
    if (!descriptor.value) {
      descriptor.value = function (this: any, ...args: any[]) {
        return wrappedHandler.apply(this, args as [any]);
      };
    }
    
    // 添加组件 ID 到方法
    (descriptor.value as any).__componentId = componentId;
    
    // 修改 aboutToDisappear 生命周期钩子（如果存在）
    // 注意：这里需要框架支持，实际实现可能需要 Hook 机制
    const originalAboutToDisappear = target.aboutToDisappear;
    target.aboutToDisappear = function (this: any) {
      // 取消所有订阅
      subscriptionManager.unregisterAll((this as any).__componentId ?? componentId);
      
      // 调用原始钩子
      if (originalAboutToDisappear) {
        originalAboutToDisappear.call(this);
      }
    };
  };
}

/**
 * 手动取消订阅（用于非装饰器场景）
 * 
 * @param componentId - 组件 ID
 */
export function unsubscribeAll(componentId: string): void {
  subscriptionManager.unregisterAll(componentId);
}

/**
 * 获取组件订阅数量（用于调试）
 * 
 * @param componentId - 组件 ID
 */
export function getSubscriptionCount(componentId: string): number {
  return subscriptionManager.getSubscriptionCount(componentId);
}