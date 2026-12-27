import type { StoreDefinition, Store, PersistConfig, SubscribeOptions, PersistorLike, SyncConfigShape, StoreSyncHandlersLike } from './types';
import { StateError, StateErrorCode } from './types';
import { ReactiveState } from './reactive';
import { HistoryManager, type HistoryEvent } from './history';
import { Logger } from '../../oh-core/src';

/**
 * Store 实现
 */
export class StoreImpl<S extends object> implements Store<S> {
  public readonly name: string;
  private reactive: ReactiveState<S>;
  private initialState: S;
  private actions: Record<string, (...args: any[]) => any> = {};
  private getters: Record<string, () => any> = {};
  private subscribers: Set<(state: S) => void> = new Set();
  private persistConfig?: PersistConfig;
  private updateQueue: Set<string> = new Set();
  private persistTimer?: ReturnType<typeof setTimeout>;
  private notifyScheduled: boolean = false;
  // 可选注入：profiler 计时源 / onError 上报（不注入时行为与 v0.1.x 一致）
  private profiler?: StoreDefinition<S>['profiler'];
  private onError?: StoreDefinition<S>['onError'];
  // 状态历史管理器（配置 history 时启用；不配置时行为与 v0.2.x 一致）
  private history?: HistoryManager<S>;
  // 历史推入去重：同一次批量通知（微任务合并）只推入一次快照
  private historyPushScheduled: boolean = false;
  // 持久化委托（persist.persistor 工厂注入时启用；不注入时内置简化持久化与 v0.2.x 一致）
  private persistor?: PersistorLike;
  // 状态同步（sync.manager 注入时启用；不配置时行为与 v0.2.x 一致）
  private syncConfig?: SyncConfigShape;
  // 同步回环抑制：应用远端状态期间标记，避免广播自身触发的变更（防回环）
  private applyingRemote: boolean = false;
  // 同步广播去重：同一次批量通知（微任务合并）只广播一次
  private syncBroadcastScheduled: boolean = false;
  // 正在从持久化加载：抑制回写（避免把刚读取的数据立即重新持久化）
  private loading: boolean = false;
  
  constructor(name: string, definition: StoreDefinition<S>) {
    this.name = name;
    this.initialState = definition.state();
    this.reactive = new ReactiveState(this.initialState);
    
    // 将属性级变更接入订阅者通知调度（批量合并 + 错误保护由 notifySubscribers 保证）
    this.reactive.onChange(() => this.notifySubscribers());
    // 状态变更自动调度持久化（immediate/lazy 策略；未配置 strategy 时为空操作）
    this.reactive.onChange(() => this.schedulePersist());
    
    // 注册 actions
    if (definition.actions) {
      Object.entries(definition.actions).forEach(([key, action]) => {
        this.actions[key] = (action as (...args: any[]) => any).bind(this);
      });
    }
    
    // 注册 getters
    if (definition.getters) {
      Object.entries(definition.getters).forEach(([key, getter]) => {
        this.getters[key] = (getter as () => any).bind(this);
      });
    }
    
    // 持久化配置
    this.persistConfig = definition.persist;
    
    // 可选注入：性能计时与错误上报
    this.profiler = definition.profiler;
    this.onError = definition.onError;
    
    // 持久化委托：persist.persistor 工厂注入时启用（真实存储 + 插件管道）；
    // 不注入时 persist/load/clear 走内置简化实现（与 v0.2.x 一致）
    if (definition.persist?.persistor) {
      this.persistor = definition.persist.persistor(definition.persist);
    }
    
    // 状态历史：配置 history 时启用，初始状态入栈作为第一个快照
    if (definition.history) {
      this.history = new HistoryManager<S>(this.reactive.getRaw(), definition.history);
      // 历史事件转发：undo/redo/travel 应用状态后同步 reactive 与订阅者
      this.history.onChange((event: HistoryEvent<S>) => {
        if (event.type === 'push') return; // push 由状态变更自动触发，无需回应用
        // 历史回退：抑制本次变更触发的历史推入（避免回退自身入栈形成死循环）
        this.applyingHistory = true;
        try {
          this.applyHistoryState(event.state);
        } finally {
          this.applyingHistory = false;
        }
      });
      // 状态变更自动推入历史：桥接 reactive 变更通知与历史栈
      this.reactive.onChange(() => this.scheduleHistoryPush());
    }

    // 状态同步：sync.manager 注入时启用（注册到 SyncManager + 桥接状态变更广播）
    if (definition.sync?.manager) {
      this.syncConfig = definition.sync;
      // 注册 Store 同步处理器到 SyncManager（getState/applyState 回调）
      definition.sync.manager.registerStore(this.name, this.buildSyncHandlers());
      // 状态变更自动广播：桥接 reactive 变更通知与同步广播（微任务合并 + 回环抑制）
      this.reactive.onChange(() => this.scheduleSyncBroadcast());
    }
  }

  /**
   * 构建 Store 同步处理器（内部方法，注册到 SyncManager 用）
   *
   * getState：读取当前状态快照（sync-response 响应用）。
   * applyState：应用远端状态到本地（回环抑制 + 应用策略）。
   */
  private buildSyncHandlers(): StoreSyncHandlersLike {
    return {
      getState: (): Record<string, unknown> | undefined => {
        // 深拷贝当前状态（隔离后续变更；SyncManager 内部也会深拷贝传输，双重保险）
        try {
          return JSON.parse(JSON.stringify(this.reactive.getRaw())) as Record<string, unknown>;
        } catch {
          // 不可序列化状态：浅拷贝兜底
          return { ...this.reactive.getRaw() } as Record<string, unknown>;
        }
      },
      applyState: (state: Record<string, unknown>): void => {
        // 回环抑制：应用远端状态期间标记，避免广播自身触发的变更（防 A→B→A 回环）
        this.applyingRemote = true;
        try {
          if (this.syncConfig?.applyStrategy === 'merge') {
            // merge 策略：远端状态浅合并到本地（Object.assign 语义）
            this.reactive.batchUpdate(state as Partial<S>);
          } else {
            // replace 策略（默认）：远端状态整体替换本地
            this.reactive.replaceState(state as S);
          }
        } finally {
          this.applyingRemote = false;
        }
        // 应用远端状态后通知订阅者（不推入历史——远端变更非本地用户操作；不广播——避免回环）
        this.notifySubscribers();
      },
    };
  }

  /**
   * 调度同步广播（微任务合并：同一批属性变更只广播一次）
   *
   * 与 notifySubscribers 调度策略一致；回环抑制（applyingRemote）期间跳过——
   * 远端变更应用触发的 reactive 变更不应再广播（防 A→B→A 回环）。
   */
  private scheduleSyncBroadcast(): void {
    if (!this.syncConfig?.manager) return;
    // 回环抑制：应用远端状态期间的变更不广播
    if (this.applyingRemote) return;
    // 单向同步：broadcastLocal=false 时不广播本地变更
    if (this.syncConfig.broadcastLocal === false) return;
    if (this.syncBroadcastScheduled) return;

    this.syncBroadcastScheduled = true;
    const schedule =
      typeof queueMicrotask === 'function'
        ? queueMicrotask
        : (fn: () => void) => setTimeout(fn, 0);

    schedule(() => {
      this.syncBroadcastScheduled = false;
      if (!this.syncConfig?.manager) return;
      if (this.applyingRemote) return;
      // 广播当前状态到远端（SyncManager 内部深拷贝传输 + senderId 回环抑制）
      this.syncConfig.manager.broadcastStateChange(this.name, this.reactive.getRaw() as Record<string, unknown>);
    });
  }

  // 历史回退进行中标志：抑制回退变更触发的历史推入（避免死循环）
  private applyingHistory: boolean = false;

  /**
   * 调度历史推入（微任务合并：同一批属性变更只推入一次快照）
   *
   * 与 notifySubscribers 调度策略一致；以下两种场景跳过：
   * - 历史回退（applyingHistory）：undo/redo/travel 回退的状态不重新入栈（避免死循环）
   * - 远端同步应用（applyingRemote）：其他标签页的变更非本地用户操作，不污染 undo 历史
   */
  private scheduleHistoryPush(): void {
    if (!this.history || this.applyingHistory || this.applyingRemote) return;
    if (this.historyPushScheduled) return;

    this.historyPushScheduled = true;
    const schedule =
      typeof queueMicrotask === 'function'
        ? queueMicrotask
        : (fn: () => void) => setTimeout(fn, 0);

    schedule(() => {
      this.historyPushScheduled = false;
      if (!this.history || this.applyingHistory || this.applyingRemote) return;
      // 推入当前状态快照（HistoryManager 内部深比较去重 + 深拷贝隔离）
      this.history.push(this.reactive.getRaw());
    });
  }
  
  /**
   * 获取状态（只读）
   * 
   * 通过 reactive 的 changeListener 回调，将属性级 set 纳入
   * 统一的订阅者通知调度。
   */
  get state(): S {
    return this.reactive.getProxy();
  }
  
  /**
   * 订阅状态变化
   */
  subscribe(callback: (state: S) => void, options: SubscribeOptions = {}): () => void {
    this.subscribers.add(callback);
    
    // 立即触发一次
    if (options.immediate) {
      callback(this.reactive.getProxy());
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
    this.reactive.batchUpdate(this.initialState);
    this.notifySubscribers();
  }
  
  /**
   * 持久化到存储
   *
   * persist.persistor 注入时委托给 Persistor（真实存储 + 插件管道 + 版本迁移）；
   * 未注入时走内置简化实现（仅日志，与 v0.2.x 一致）。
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
      if (this.persistor) {
        // 委托路径：获取待持久化状态（pick 过滤）交给 Persistor（含插件管道）
        await this.persistor.persist(this.getPersistState(), true);
        Logger.info('state', `Persisting store: ${this.name}`);
      } else {
        // 内置简化路径（未注入 persistor）：仅日志输出
        Logger.info('state', `Persisting store: ${this.name}`);
      }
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
   *
   * persist.persistor 注入时委托给 Persistor 读取并还原状态（含插件管道/版本迁移）；
   * 未注入时走内置简化实现（仅日志，与 v0.2.x 一致）。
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
      if (this.persistor) {
        // 委托路径：Persistor 读取还原（含解密/解压/迁移管道）
        const loaded = await this.persistor.load<Partial<S>>();
        if (loaded !== null && typeof loaded === 'object') {
          // 还原状态到 reactive（触发订阅者通知；不推入历史——load 是初始化而非用户变更）
          const prevApplying = this.applyingHistory;
          const prevLoading = this.loading;
          this.applyingHistory = true; // 抑制历史推入（load 不应产生历史快照）
          this.loading = true; // 抑制自动持久化回写
          try {
            this.reactive.batchUpdate(loaded);
          } finally {
            this.applyingHistory = prevApplying;
            this.loading = prevLoading;
          }
          this.notifySubscribers();
        }
        Logger.info('state', `Loading store: ${this.name}`);
      } else {
        // 内置简化路径（未注入 persistor）：仅日志输出
        Logger.info('state', `Loading store: ${this.name}`);
      }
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
   *
   * persist.persistor 注入时委托给 Persistor 清除存储；未注入时仅日志。
   */
  async clear(): Promise<void> {
    if (!this.persistConfig) {
      return;
    }

    // 取消尚未触发的 lazy 持久化定时器，避免 clear 后数据重新落盘
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
    }

    try {
      if (this.persistor) {
        await this.persistor.clear();
      }
      Logger.info('state', `Clearing persisted store: ${this.name}`);
    } catch {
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
   *
   * 注入 profiler 时自动计时（operation 格式：`callAction:<name>`）；
   * 注入 onError 时 action 执行失败自动上报（StateError 预期错误不上报）。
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
    
    // 注入 profiler 时包裹计时（time 内部 finally 保证抛错也记录）
    if (this.profiler) {
      return this.profiler.time(`callAction:${name}`, 'state', () => this.invokeAction(action, name, args));
    }
    return this.invokeAction(action, name, args);
  }
  
  /**
   * 执行 action 并处理错误上报（内部方法）
   */
  private invokeAction(action: (...args: any[]) => any, name: string, args: any[]): any {
    try {
      return action(...args);
    } catch (error) {
      // action 执行失败属非预期错误：注入 onError 时上报（StateError 已在上方拦截，不会到达此处）
      if (this.onError) {
        try {
          const reportError = error instanceof Error ? error : new Error(String(error));
          this.onError(reportError, name);
        } catch {
          // 上报回调抛错：静默，不影响主流程
        }
      }
      throw error;
    }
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
      return this.reactive.getRaw();
    }
    
    const raw = this.reactive.getRaw();
    const persisted: Partial<S> = {};
    
    this.persistConfig.pick.forEach(key => {
      if (key in raw) {
        persisted[key as keyof S] = raw[key as keyof S];
      }
    });
    
    return persisted;
  }
  
  /**
   * 通知订阅者（批量合并 + 错误保护）
   * 
   * - notifyScheduled 去重：同一轮更新只调度一次通知
   * - 每个回调独立 try/catch：单个回调抛错不影响其他订阅者
   */
  private notifySubscribers(): void {
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    
    const run = () => {
      this.notifyScheduled = false;
      const state = this.reactive.getProxy();
      this.subscribers.forEach(callback => {
        // 错误保护：单个订阅者回调抛错不中断其他订阅者
        try {
          callback(state);
        } catch (error) {
          Logger.error('state', 'Subscriber error:', error);
        }
      });
    };
    
    // 与 reactive 层保持一致的调度策略
    const schedule =
      typeof queueMicrotask === 'function'
        ? queueMicrotask
        : (fn: () => void) => setTimeout(fn, 0);
    
    schedule(run);
  }
  
  /**
   * 调度持久化（延迟策略）
   */
  private schedulePersist(): void {
    if (!this.persistConfig || this.loading) return;

    const safePersist = (): void => {
      void this.persist().catch((error) => {
        Logger.error('state', `Auto persist failed for store: ${this.name}`, error);
      });
    };

    if (this.persistConfig.strategy === 'immediate') {
      safePersist();
      return;
    }

    if (this.persistConfig.strategy === 'lazy') {
      // 清除之前的定时器
      if (this.persistTimer) {
        clearTimeout(this.persistTimer);
      }

      // 设置新的定时器（500ms 后持久化）
      this.persistTimer = setTimeout(() => {
        this.persistTimer = undefined;
        safePersist();
      }, 500);
    }
  }

  // ========== 状态历史 API（需配置 history） ==========

  /**
   * 应用历史状态（undo/redo/travel 回退后同步 reactive 与订阅者）
   *
   * 通过 reactive.replaceState 整体替换状态并触发通知调度，
   * 历史事件监听器在 HistoryManager 内已调用本方法，此处仅做状态同步。
   */
  private applyHistoryState(state: S): void {
    this.reactive.replaceState(state);
    this.notifySubscribers();
  }

  /**
   * 撤销到上一个状态快照
   *
   * @returns 撤销后的状态；无历史可撤销或未配置 history 时返回 null
   */
  undo(): S | null {
    if (!this.history) return null;
    return this.history.undo();
  }

  /**
   * 重做到下一个状态快照
   *
   * @returns 重做后的状态；无未来可重做或未配置 history 时返回 null
   */
  redo(): S | null {
    if (!this.history) return null;
    return this.history.redo();
  }

  /**
   * 时间旅行：跳转到任意历史快照点
   *
   * @param index - 目标快照索引（0 = 最早历史，past.length = 当前）
   * @returns 跳转后的状态；索引越界或已在目标点返回 null
   */
  travelTo(index: number): S | null {
    if (!this.history) return null;
    return this.history.travelTo(index);
  }

  /**
   * 是否可撤销（未配置 history 时恒为 false）
   */
  canUndo(): boolean {
    return this.history?.canUndo() ?? false;
  }

  /**
   * 是否可重做（未配置 history 时恒为 false）
   */
  canRedo(): boolean {
    return this.history?.canRedo() ?? false;
  }

  /**
   * 获取历史快照总数（含 past/present/future；未配置 history 时为 0）
   */
  historyCount(): number {
    return this.history?.totalCount() ?? 0;
  }

  /**
   * 获取历史管理器实例（高级用法：订阅历史事件、读取全部快照）
   *
   * @returns HistoryManager 实例；未配置 history 时返回 undefined
   */
  getHistory(): HistoryManager<S> | undefined {
    return this.history;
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