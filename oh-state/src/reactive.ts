/**
 * 响应式状态系统
 * 
 * 使用 Proxy 实现依赖追踪和自动更新通知
 */

/**
 * 依赖追踪器
 */
class DependencyTracker {
  private currentEffect: (() => void) | null = null;
  private dependencies: Map<string, Set<() => void>> = new Map();
  
  /**
   * 开始追踪依赖
   */
  startTracking(effect: () => void): void {
    this.currentEffect = effect;
  }
  
  /**
   * 停止追踪依赖
   */
  stopTracking(): void {
    this.currentEffect = null;
  }
  
  /**
   * 追踪属性访问
   */
  track(prop: string): void {
    if (!this.currentEffect) return;
    
    if (!this.dependencies.has(prop)) {
      this.dependencies.set(prop, new Set());
    }
    
    this.dependencies.get(prop)!.add(this.currentEffect);
  }
  
  /**
   * 通知属性更新
   */
  notify(prop: string): void {
    const effects = this.dependencies.get(prop);
    if (!effects || effects.size === 0) return;
    
    // 批量更新：使用微任务队列
    queueMicrotask(() => {
      effects.forEach(effect => effect());
    });
  }
  
  /**
   * 清除所有依赖
   */
  clear(): void {
    this.dependencies.clear();
    this.currentEffect = null;
  }
}

/**
 * 响应式状态代理
 */
export class ReactiveState<T extends object> {
  private target: T;
  private tracker: DependencyTracker;
  private proxy: T;
  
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
   * 创建 Proxy
   */
  private createProxy(): T {
    const self = this;
    
    return new Proxy(this.target, {
      get(target, prop as string) {
        // 追踪属性访问
        self.tracker.track(prop);
        return target[prop as keyof T];
      },
      
      set(target, prop as string, value) {
        // 检查值是否真正变化
        if (target[prop as keyof T] === value) {
          return true;
        }
        
        target[prop as keyof T] = value;
        
        // 通知属性更新
        self.tracker.notify(prop);
        
        return true;
      },
      
      deleteProperty(target, prop as string) {
        delete target[prop as keyof T];
        self.tracker.notify(prop);
        return true;
      },
      
      has(target, prop as string) {
        self.tracker.track(prop);
        return prop in target;
      },
      
      ownKeys(target) {
        self.tracker.track('__keys__');
        return Reflect.ownKeys(target);
      }
    }) as T;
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
 * 开始追踪依赖
 */
export function startTracking(effect: () => void): void {
  // 这里需要全局 tracker 实例，简化起见先留空
  // 实际实现中应该使用全局单例或上下文传递
}

/**
 * 停止追踪依赖
 */
export function stopTracking(): void {
  // 同上
}