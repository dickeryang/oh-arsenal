import type { StoreDefinition, Store, PersistConfig, SubscribeOptions, UpdateOptions } from './types';
import { StateError, StateErrorCode } from './types';
import { ReactiveState } from './reactive';

/**
 * Store 实现
 */
export class StoreImpl<S extends object> implements Store<S> {
  public readonly name: string;
  private state: ReactiveState<S>;
  private initialState: S;
  private actions: Record<string, (this: StoreImpl<S>, ...args: any[]) => any> = {};
  private getters: Record<string, (this: StoreImpl<S>) => any> = {};
  private subscribers: Set<(state: S) => void> = new Set();
  private persistConfig?: PersistConfig;
  private updateQueue: Set<string> = new Set();
  private persistTimer?: ReturnType<typeof setTimeout>;
  
  constructor(name: string, definition: StoreDefinition<S>) {
    this.name = name;
    this.initialState = definition.state();
    this.state = new ReactiveState(this.initialState);
    
    // 注册 actions
    if (definition.actions) {
      Object.entries(definition.actions).forEach(([key, action]) => {
        this.actions[key] = action.bind(this) as any;
      });
    }
    
    // 注册 getters
    if (definition.getters) {
      Object.entries(definition.getters).forEach(([key, getter]) => {
        this.getters[key] = getter.bind(this) as any;
      });
    }
    
    // 持久化配置
    this.persistConfig = definition.persist;
  }
  
  /**
   * 获取状态（只读）
   */
  get state(): S {
    return this.state.getProxy();
  }
  
  /**
   * 订阅状态变化
   */
  subscribe(callback: (state: S) => void, options: SubscribeOptions = {}): () => void {
    this.subscribers.add(callback);
    
    // 立即触发一次
    if (options.immediate) {
      callback(this.state.getProxy());
    }
    
    // 返回取消订阅函数
    return () => {
      this.subscribers.delete(callback);
    };
  }
  
  /**
   * 重置状态到初始值
   */
  reset(): void {
    this.state.batchUpdate(this.initialState);
    this.notifySubscribers();
  }
  
  /**
   * 持久化到存储
   */
  async persist(): Promise<void> {
    if (!this.persistConfig) {
      throw new StateError(
        'Persist not configured',
        StateErrorCode.PERSIST_FAILED,
        this.name
      );
    }
    
    try {
      const stateToPersist = this.getPersistState();
      // 这里应该调用实际的持久化适配器
      // 简化起见，先留空
      console.log(`[OH-Arsenal] Persisting store: ${this.name}`);
    } catch (error) {
      throw new StateError(
        `Persist failed: ${error instanceof Error ? error.message : String(error)}`,
        StateErrorCode.PERSIST_FAILED,
        this.name
      );
    }
  }
  
  /**
   * 从存储加载状态
   */
  async load(): Promise<void> {
    if (!this.persistConfig) {
      throw new StateError(
        'Persist not configured',
        StateErrorCode.LOAD_FAILED,
        this.name
      );
    }
    
    try {
      // 这里应该调用实际的持久化适配器
      // 简化起见，先留空
      console.log(`[OH-Arsenal] Loading store: ${this.name}`);
    } catch (error) {
      throw new StateError(
        `Load failed: ${error instanceof Error ? error.message : String(error)}`,
        StateErrorCode.LOAD_FAILED,
        this.name
      );
    }
  }
  
  /**
   * 清除持久化数据
   */
  async clear(): Promise<void> {
    if (!this.persistConfig) {
      return;
    }
    
    try {
      // 这里应该调用实际的持久化适配器
      console.log(`[OH-Arsenal] Clearing persisted store: ${this.name}`);
    } catch (error) {
      // 静默失败
    }
  }
  
  /**
   * 获取所有 actions 名称
   */
  getActions(): string[] {
    return Object.keys(this.actions);
  }
  
  /**
   * 获取所有 getters 名称
   */
  getGetters(): string[] {
    return Object.keys(this.getters);
  }
  
  /**
   * 调用 action
   */
  callAction(name: string, ...args: any[]): any {
    const action = this.actions[name];
    if (!action) {
      throw new StateError(
        `Action not found: ${name}`,
        StateErrorCode.ACTION_NOT_FOUND,
        this.name
      );
    }
    
    return action(...args);
  }
  
  /**
   * 访问 getter
   */
  getGetter(name: string): any {
    const getter = this.getters[name];
    if (!getter) {
      throw new StateError(
        `Getter not found: ${name}`,
        StateErrorCode.GETTER_NOT_FOUND,
        this.name
      );
    }
    
    return getter();
  }
  
  /**
   * 获取要持久化的状态
   */
  private getPersistState(): Partial<S> {
    if (!this.persistConfig?.pick) {
      return this.state.getRaw();
    }
    
    const raw = this.state.getRaw();
    const persisted: Partial<S> = {};
    
    this.persistConfig.pick.forEach(key => {
      if (key in raw) {
        persisted[key as keyof S] = raw[key as keyof S];
      }
    });
    
    return persisted;
  }
  
  /**
   * 通知订阅者
   */
  private notifySubscribers(): void {
    const state = this.state.getProxy();
    this.subscribers.forEach(callback => {
      callback(state);
    });
  }
  
  /**
   * 调度持久化（延迟策略）
   */
  private schedulePersist(): void {
    if (!this.persistConfig) return;
    
    if (this.persistConfig.strategy === 'immediate') {
      this.persist();
      return;
    }
    
    if (this.persistConfig.strategy === 'lazy') {
      // 清除之前的定时器
      if (this.persistTimer) {
        clearTimeout(this.persistTimer);
      }
      
      // 设置新的定时器（500ms 后持久化）
      this.persistTimer = setTimeout(() => {
        this.persist();
      }, 500);
    }
  }
}

/**
 * 定义 Store
 * 
 * @param name - Store 名称
 * @param definition - Store 定义
 * @returns Store 实例
 * 
 * @example
 * ```typescript
 * const counterStore = defineStore('counter', {
 *   state: () => ({ count: 0 }),
 *   actions: {
 *     increment() { this.state.count++ }
 *   },
 *   getters: {
 *     doubleCount() { return this.state.count * 2 }
 *   }
 * });
 * ```
 */
export function defineStore<S extends object>(
  name: string,
  definition: StoreDefinition<S>
): Store<S> {
  return new StoreImpl(name, definition);
}