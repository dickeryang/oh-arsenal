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

    const copy = [...subscriptions];
    this.subscriptions.delete(componentId);
    copy.forEach((sub) => sub.unsubscribe());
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

interface TargetDecoratorState {
  componentId: string;
  instance?: unknown;
}

/** 每个类原型共享一份装饰器状态（同一组件的所有 @Subscribe 共用一个 componentId） */
const targetStates = new WeakMap<object, TargetDecoratorState>();
const lifecycleWrapped = new WeakSet<object>();

/**
 * @Subscribe 装饰器
 *
 * 自动管理事件订阅的生命周期，组件销毁时自动取消订阅。
 * 同一类上的多个 @Subscribe 共享 componentId，aboutToDisappear 会一次性取消全部订阅；
 * 处理器调用时自动绑定组件实例作为 this。
 *
 * @param channel - Channel 实例
 * @param event - 事件名称
 * @param options - 订阅选项
 * @returns 装饰器函数
 */
export function Subscribe<TEvents extends object>(
  channel: Channel<TEvents>,
  event: keyof TEvents & string,
  options?: SubscribeOptions
) {
  return function (
    target: object,
    propertyKey: string,
    descriptor: TypedPropertyDescriptor<(...args: any[]) => any>
  ): void {
    const originalMethod = descriptor.value;
    if (typeof originalMethod !== 'function') {
      throw new Error(`@Subscribe decorator requires a method: ${propertyKey}`);
    }

    let state = targetStates.get(target);
    if (!state) {
      state = { componentId: subscriptionManager.nextComponentId() };
      targetStates.set(target, state);
    }
    const componentId = state.componentId;

    // 事件分发时动态读取当前组件实例作为 this，保证装饰器方法可访问组件字段
    const wrappedHandler: EventHandler<any> = (payload: unknown): unknown => {
      return originalMethod.apply(state!.instance ?? target, [payload]);
    };

    // 订阅事件
    const unsubscribe = channel.subscribe(event, wrappedHandler, options);

    // 注册订阅信息（同一组件所有订阅共用 componentId）
    subscriptionManager.register(componentId, {
      channel,
      event,
      handler: wrappedHandler,
      unsubscribe,
    });

    // 用 getter 返回绑定实例的方法，记录最近访问的组件实例
    Object.defineProperty(target, propertyKey, {
      configurable: true,
      enumerable: descriptor.enumerable,
      get(this: unknown) {
        state!.instance = this;
        const bound = (...args: unknown[]): unknown => originalMethod.apply(this, args);
        (bound as { __componentId?: string }).__componentId = componentId;
        return bound;
      },
    });

    // 修改 aboutToDisappear 生命周期钩子（每个原型只包装一次）
    if (!lifecycleWrapped.has(target) && typeof (target as { aboutToDisappear?: unknown }).aboutToDisappear === 'function') {
      lifecycleWrapped.add(target);
      const proto = target as { aboutToDisappear: () => void };
      const originalAboutToDisappear = proto.aboutToDisappear;
      proto.aboutToDisappear = function (this: unknown): void {
        subscriptionManager.unregisterAll(componentId);
        originalAboutToDisappear.call(this);
      };
    }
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
