import { Channel } from './channel';
import type { EventHandler, SubscribeOptions } from './types';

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
  /** 该原型下所有活跃组件实例；事件逐个分发到各实例，避免多实例互相覆盖 */
  instances: Set<object>;
}

/** 每个类原型共享一份装饰器状态（同一组件的所有 @Subscribe 共用一个 componentId） */
const targetStates = new WeakMap<object, TargetDecoratorState>();
const appearWrapped = new WeakSet<object>();
const disappearWrapped = new WeakSet<object>();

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
  ): TypedPropertyDescriptor<(...args: any[]) => any> {
    const originalMethod = descriptor.value;
    if (typeof originalMethod !== 'function') {
      throw new Error(`@Subscribe decorator requires a method: ${propertyKey}`);
    }

    let state = targetStates.get(target);
    if (!state) {
      state = { componentId: subscriptionManager.nextComponentId(), instances: new Set<object>() };
      targetStates.set(target, state);
    }
    const decoratorState = state;
    const componentId = decoratorState.componentId;

    // 事件分发时逐个分发到所有活跃组件实例，保证多实例组件的 this 与字段互不覆盖
    const wrappedHandler: EventHandler<any> = (payload: any): void => {
      for (const instance of Array.from(decoratorState.instances)) {
        void originalMethod.apply(instance, [payload]);
      }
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

    // 修改 aboutToAppear 生命周期钩子（每个原型只包装一次；无显式访问装饰器方法时也能注册实例）
    if (!appearWrapped.has(target) && typeof (target as { aboutToAppear?: unknown }).aboutToAppear === 'function') {
      appearWrapped.add(target);
      const proto = target as { aboutToAppear: () => void };
      const originalAboutToAppear = proto.aboutToAppear;
      proto.aboutToAppear = function (this: unknown): void {
        if (this !== undefined && this !== null && typeof this === 'object') {
          decoratorState.instances.add(this as object);
        }
        originalAboutToAppear.call(this);
      };
    }

    // 修改 aboutToDisappear 生命周期钩子（每个原型只包装一次；最后一个实例销毁时统一退订）
    if (!disappearWrapped.has(target) && typeof (target as { aboutToDisappear?: unknown }).aboutToDisappear === 'function') {
      disappearWrapped.add(target);
      const proto = target as { aboutToDisappear: () => void };
      const originalAboutToDisappear = proto.aboutToDisappear;
      proto.aboutToDisappear = function (this: unknown): void {
        decoratorState.instances.delete(this as object);
        if (decoratorState.instances.size === 0) {
          subscriptionManager.unregisterAll(componentId);
        }
        originalAboutToDisappear.call(this);
      };
    }

    // 返回新描述符（供 TS __decorate 应用）：getter 登记访问该方法的组件实例并返回绑定方法
    return {
      configurable: true,
      enumerable: descriptor.enumerable,
      get(this: unknown) {
        if (this !== undefined && this !== null && typeof this === 'object') {
          decoratorState.instances.add(this as object);
        }
        const receiver = this ?? target;
        const bound = (...args: unknown[]): unknown => originalMethod.apply(receiver, args);
        (bound as { __componentId?: string }).__componentId = componentId;
        return bound;
      },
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
