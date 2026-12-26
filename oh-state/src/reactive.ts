/**
 * 响应式状态系统
 * 
 * 使用 Proxy 实现依赖追踪和自动更新通知
 */
import { Logger } from '../../oh-core/src';

/**
 * 依赖追踪器
 * 
 * 采用 effect 栈支持多个 effect 同时追踪；
 * startTracking 立即执行一次 effect 以收集其依赖（响应式系统标准语义），
 * effect 执行带错误保护，单个 effect 抛错不会中断其他 effect 的通知。
 */
class DependencyTracker {
  private effectStack: (() => void)[] = [];
  private dependencies: Map<string, Set<() => void>> = new Map();
  
  /**
   * 开始追踪依赖：压栈并立即执行一次 effect 收集依赖
   */
  startTracking(effect: () => void): void {
    this.effectStack.push(effect);
    try {
      effect();
    } catch (error) {
      Logger.error('state', 'Effect error during initial run:', error);
    }
  }
  
  /**
   * 停止追踪依赖：弹出栈顶 effect
   */
  stopTracking(): void {
    this.effectStack.pop();
  }
  
  /**
   * 追踪属性访问（同步注册：追踪期间访问的属性立即与栈中所有 effect 关联）
   */
  track(prop: string): void {
    if (this.effectStack.length === 0) return;
    
    if (!this.dependencies.has(prop)) {
      this.dependencies.set(prop, new Set());
    }
    
    this.effectStack.forEach(effect => {
      this.dependencies.get(prop)!.add(effect);
    });
  }
  
  /**
   * 通知属性更新
   */
  notify(prop: string): void {
    const effects = this.dependencies.get(prop);
    if (!effects || effects.size === 0) return;
    
    // 批量更新：优先使用微任务，环境不支持时回退到宏任务
    const schedule =
      typeof queueMicrotask === 'function'
        ? queueMicrotask
        : (fn: () => void) => setTimeout(fn, 0);
    
    schedule(() => {
      effects.forEach(effect => {
        // 错误保护：单个 effect 抛错不中断其他 effect 的通知
        try {
          effect();
        } catch (error) {
          Logger.error('state', 'Effect error during notify:', error);
        }
      });
    });
  }
  
  /**
   * 清除所有依赖
   */
  clear(): void {
    this.dependencies.clear();
    this.effectStack = [];
  }
}

/**
 * 响应式状态代理
 */
export class ReactiveState<T extends object> {
  private target: T;
  private tracker: DependencyTracker;
  private proxy: T;
  private changeListeners: Set<(prop: string) => void> = new Set();
  
  constructor(initialState: T) {
    this.target = { ...initialState };
    this.tracker = new DependencyTracker();
    this.proxy = this.createProxy();
  }
  
  /**
   * 获取代理对象
   */
  getProxy(): T {
    return this.proxy;
  }
  
  /**
   * 获取原始对象（只读）
   */
  getRaw(): T {
    return { ...this.target };
  }
  
  /**
   * 注册属性变更监听器
   * 
   * 任何属性级 set/delete 都会触发（同步调用，由调用方自行调度）。
   */
  onChange(listener: (prop: string) => void): () => void {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }
  
  /**
   * 创建 Proxy
   */
  private createProxy(): T {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    
    return new Proxy(this.target, {
      get(target: T, prop: string): any {
        // 追踪属性访问
        self.tracker.track(prop);
        return target[prop as keyof T];
      },
      
      set(target: T, prop: string, value: any): boolean {
        // 检查值是否真正变化
        if (target[prop as keyof T] === value) {
          return true;
        }
        
        target[prop as keyof T] = value;
        
        // 通知属性更新（tracker effects + change listeners）
        self.tracker.notify(prop);
        self.notifyChangeListeners(prop);
        
        return true;
      },
      
      deleteProperty(target: T, prop: string): boolean {
        delete target[prop as keyof T];
        self.tracker.notify(prop);
        self.notifyChangeListeners(prop);
        return true;
      },
      
      has(target: T, prop: string): boolean {
        self.tracker.track(prop);
        return prop in target;
      },
      
      ownKeys(target: T): ArrayLike<string | symbol> {
        self.tracker.track('__keys__');
        return Reflect.ownKeys(target);
      }
    }) as T;
  }
  
  /**
   * 通知变更监听器（带错误保护）
   */
  private notifyChangeListeners(prop: string): void {
    this.changeListeners.forEach(listener => {
      try {
        listener(prop);
      } catch (error) {
        Logger.error('state', 'Change listener error:', error);
      }
    });
  }
  
  /**
   * 开始追踪依赖
   */
  startTracking(effect: () => void): void {
    this.tracker.startTracking(effect);
  }
  
  /**
   * 停止追踪依赖
   */
  stopTracking(): void {
    this.tracker.stopTracking();
  }
  
  /**
   * 清除所有依赖
   */
  clearDependencies(): void {
    this.tracker.clear();
  }
  
  /**
   * 批量更新状态
   */
  batchUpdate(updates: Partial<T>): void {
    Object.assign(this.target, updates);
    
    // 通知所有属性更新
    Object.keys(updates).forEach(prop => {
      this.tracker.notify(prop);
    });
    
    // 通知所有依赖更新（深度订阅）
    this.tracker.notify('__keys__');
  }
  
  /**
   * 整体替换状态（历史 undo/redo/travel 使用）
   *
   * 与 batchUpdate 不同：完全替换 target（包括删除目标中不存在的键），
   * 替换后通知所有已追踪属性 + __keys__ + changeListeners，
   * 确保订阅者与历史监听器收到完整更新。
   *
   * @param newState - 新状态（内部不拷贝，调用方需保证不可变性或传入副本）
   */
  replaceState(newState: T): void {
    // 记录旧键集合（用于通知已删除的键）
    const oldKeys = new Set(Object.keys(this.target));
    
    // 整体替换
    const newKeys = new Set(Object.keys(newState));
    // 清空旧 target 的所有键（含将被删除的键）
    for (const key of oldKeys) {
      delete (this.target as Record<string, unknown>)[key];
    }
    // 写入新状态
    Object.assign(this.target, newState);
    
    // 通知所有受影响属性（旧键 ∪ 新键）+ __keys__
    const allKeys = new Set([...oldKeys, ...newKeys]);
    allKeys.forEach(prop => {
      this.tracker.notify(prop);
    });
    this.tracker.notify('__keys__');
    
    // 通知 changeListeners（历史回退也需触发订阅者通知）
    this.notifyChangeListeners('__replace__');
  }
}

/**
 * 创建响应式状态
 * 
 * @param initialState - 初始状态
 * @returns 响应式状态代理对象
 * 
 * @example
 * ```typescript
 * const state = createReactiveState({ count: 0, name: 'test' });
 * 
 * // 追踪依赖
 * startTracking(() => {
 *   console.log(state.count); // 追踪 count
 * });
 * 
 * // 更新状态
 * state.count++; // 触发通知
 * ```
 */
export function createReactiveState<T extends object>(initialState: T): T {
  const reactive = new ReactiveState(initialState);
  return reactive.getProxy();
}

/**
 * 开始追踪依赖（全局便捷入口，实际追踪由 ReactiveState 实例管理）
 */
export function startTracking(_effect: () => void): void {
  // 全局 tracker 实例需要上下文传递，当前版本由 ReactiveState.startTracking 承载
}

/**
 * 停止追踪依赖
 */
export function stopTracking(): void {
  // 同上
}