import type { 
  EventPayload, 
  EventHandler, 
  SubscribeOptions, 
  PublishOptions,
  ChannelConfig,
  RecordedEvent,
  Middleware,
  MiddlewareContext,
  MiddlewareEntry,
  EventStore,
  FilterFn,
  FilterChainEntry,
  FilterChainResult,
} from './types';
import { BridgeError, BridgeErrorCode } from './types';
import { Logger } from '../../oh-core/src';

/**
 * 事件监听器包装器
 *
 * options 仅含持久化订阅选项（once/priority/filter）；
 * replay 为订阅时一次性行为，不存入包装器（在 subscribe 内单独处理）。
 */
interface ListenerWrapper<T = EventPayload> {
  handler: EventHandler<T>;
  options: Required<Pick<SubscribeOptions, 'once' | 'priority' | 'filter'>>;
  id: string;
}

/**
 * Channel 实现
 * 
 * 提供类型安全的事件发布和订阅机制
 */
export class Channel<TEvents extends object = Record<string, EventPayload>> {
  private listeners: Map<string, ListenerWrapper<any>[]> = new Map();
  // profiler/onError/replay/middleware/eventPersistence/filters 为可选注入（Required 仅约束原有三字段），保留 undefined 语义
  private config: Required<Pick<ChannelConfig, 'debug' | 'maxListeners' | 'errorHandler'>> &
    Pick<ChannelConfig, 'profiler' | 'onError' | 'replay' | 'middleware' | 'eventPersistence' | 'filters'>;
  private listenerIdCounter: number = 0;
  // 事件录制缓冲（replay.enabled 时启用；环形丢弃最旧）
  private recordedEvents: RecordedEvent[] = [];
  // 录制序列号（单调递增，用于回放排序与去重）
  private recordSequence: number = 0;
  // 中间件注册表（按 priority 升序执行；同名覆盖）
  private middlewareEntries: MiddlewareEntry<any>[] = [];
  // 过滤链注册表（按 priority 升序执行；同名覆盖；准入控制）
  private filterChainEntries: FilterChainEntry<any>[] = [];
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
      profiler: config.profiler,
      onError: config.onError,
      replay: config.replay,
      middleware: config.middleware,
      eventPersistence: config.eventPersistence,
      filters: config.filters,
    };
    
    // 中间件初始注册（config.middleware 列表）
    if (config.middleware && config.middleware.length > 0) {
      for (const entry of config.middleware) {
        this.useMiddleware(entry.name, entry.fn as Middleware<TEvents[keyof TEvents]>, entry.priority ?? 0);
      }
    }
    
    // 过滤链初始注册（config.filters 列表）
    if (config.filters && config.filters.length > 0) {
      for (const entry of config.filters) {
        this.addFilter(entry.name, entry.fn as FilterFn<TEvents[keyof TEvents]>, entry.priority ?? 0, entry.enabled ?? true);
      }
    }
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
    const hasMiddleware = this.middlewareEntries.length > 0;
    const hasFilters = this.filterChainEntries.length > 0;
    // 管道存在性：中间件或过滤链任一配置即需走异步管道（两者函数均可能异步）
    const hasPipeline = hasMiddleware || hasFilters;
    
    // 无监听器且无管道：早退（零开销，与 v0.2.x 一致）；
    // 录制须在早退前统一执行（覆盖 no-listener 与 with-listener 两种情况，避免下游重复录制），
    // 门控：replay.enabled（回放历史）或 eventPersistence 激活（审计持久化）任一即可。
    if (!hasPipeline) {
      if (this.config.replay?.enabled || this.isPersistenceEnabled()) {
        this.recordEvent(event, payload as EventPayload);
      }
      if (!listeners || listeners.length === 0) {
        if (this.config.debug) {
          Logger.debug('bridge', `Channel "${this.name}": No listeners for event "${event}"`);
        }
        return;
      }
    }
    
    // 管道执行体：中间件转换 → 过滤链准入 → 录制（转换后的载荷）→ 分发监听器
    const pipe = async (): Promise<void> => {
      // 1. 中间件管道（无中间件时 runMiddlewarePipe 快速路径返回原 ctx）
      const ctx = await this.runMiddlewarePipe(event, payload as EventPayload);
      
      // 2. 短路：中间件设置 stopped → 跳过过滤/录制与分发
      if (ctx.stopped) {
        if (this.config.debug) {
          Logger.debug('bridge', `Channel "${this.name}": Event "${event}" stopped by middleware`);
        }
        return;
      }
      
      // 3. 过滤链准入（无过滤链时 runFilterChain 快速路径返回 allowed=true）：
      //    对中间件转换后的载荷判定放行/拒绝；拒绝则跳过录制与分发（事件被丢弃，
      //    不进入回放历史——被拒绝的事件未到达任何监听器）。
      const filterResult = await this.runFilterChain(event, ctx.payload);
      if (!filterResult.allowed) {
        return; // 拒绝日志已在 runFilterChain 内按 debug 级别记录
      }
      
      // 4. 事件录制：录制中间件转换后的载荷（确保回放/持久化的是监听器实际收到的数据）。
      //    门控：replay.enabled（回放历史）或 eventPersistence 激活（审计持久化）任一即可。
      //    深拷贝载荷隔离后续变更；环形缓冲丢弃最旧。
      //    注意：有管道时，即使无监听器也需录制（管道已执行转换，语义一致）。
      if (this.config.replay?.enabled || this.isPersistenceEnabled()) {
        this.recordEvent(event, ctx.payload);
      }
      
      // 5. 分发监听器（中间件可能转换了 payload，使用 ctx.payload）
      const currentListeners = this.listeners.get(event);
      if (!currentListeners || currentListeners.length === 0) return;
      
      // 注入 profiler 时计时调度段（排序 + 处理器发起；与 stats.totalDuration 语义一致，
      // handler 实际执行在异步微任务中，不计入调度耗时）
      const dispatch = (): void => {
        // 按优先级排序
        const sortedListeners = [...currentListeners].sort((a, b) => 
          a.options.priority - b.options.priority
        );
        
        // 执行处理器
        const processListener = async (wrapper: ListenerWrapper<any>) => {
          try {
            // 检查过滤器（对转换后的载荷生效）
            if (wrapper.options.filter && !wrapper.options.filter(ctx.payload)) {
              return;
            }
            
            // 如果是 once，先自动取消订阅，确保处理器内再次 publish 同一事件时不会重复触发
            if (wrapper.options.once) {
              this.unsubscribe(event, wrapper.handler);
            }
            
            // 执行处理器（转换后的载荷）
            await wrapper.handler(ctx.payload);
          } catch (error) {
            // 错误已在 processListener 内完整处理（handleError 含 onError 上报 + errorHandler 策略）。
            // handleError 的 throw 策略会在此抛出 BridgeError，需吞掉避免外层 .catch 重复处理
            // （否则 onError 重复上报 + BridgeError 嵌套包装）。
            try {
              this.handleError(error, event);
            } catch {
              // errorHandler='throw' 抛出的 BridgeError：已处理完毕，静默吞掉防止双重调用
            }
          }
        };
        
        // 同步或异步执行
        if (options.async) {
          Promise.all(sortedListeners.map(processListener));
        } else {
          sortedListeners.forEach(listener => {
            // 兜底 catch：processListener 内部已完整处理错误，正常路径不会触达此处；
            // 仅防御 processListener 自身（如 unsubscribe）的意外错误
            processListener(listener).catch(error => this.handleError(error, event));
          });
        }
      };

      if (this.config.profiler) {
        this.config.profiler.time(`publish:${this.name}:${event}`, 'bridge', dispatch);
      } else {
        dispatch();
      }
    };

    // 路径选择：无管道（中间件与过滤链均未配置）→ 同步快速路径（零开销，v0.2.x 语义）；
    // 有管道 → 异步管道（中间件/过滤函数可能异步转换/拒绝）。
    if (!hasPipeline) {
      // 无中间件且无过滤链：保持 v0.2.x 同步语义（分发在当前调用栈）。
      // 录制已在上方早退块统一执行（覆盖 no-listener 与 with-listener 两种情况），
      // 此处不再重复录制，避免双重记录。
      const dispatch = (): void => {
        const sortedListeners = [...(listeners ?? [])].sort((a, b) => 
          a.options.priority - b.options.priority
        );
        const processListener = async (wrapper: ListenerWrapper<any>) => {
          try {
            if (wrapper.options.filter && !wrapper.options.filter(payload as EventPayload)) {
              return;
            }
            if (wrapper.options.once) {
              this.unsubscribe(event, wrapper.handler);
            }
            await wrapper.handler(payload);
          } catch (error) {
            try {
              this.handleError(error, event);
            } catch {
              // 静默吞掉防止双重处理
            }
          }
        };
        if (options.async) {
          Promise.all(sortedListeners.map(processListener));
        } else {
          sortedListeners.forEach(listener => {
            processListener(listener).catch(error => this.handleError(error, event));
          });
        }
      };
      if (this.config.profiler) {
        this.config.profiler.time(`publish:${this.name}:${event}`, 'bridge', dispatch);
      } else {
        dispatch();
      }
    } else {
      // 有管道（中间件或过滤链）：统一走异步管道（函数可能异步转换/短路/拒绝）
      pipe().catch(error => this.handleError(error, event));
    }
    
    this.stats.totalDuration += Date.now() - startTime;
    
    if (this.config.debug) {
      Logger.debug('bridge', `Channel "${this.name}": Published "${event}" to ${(listeners ?? []).length} listeners`);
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
    const requiredOptions: Required<Pick<SubscribeOptions, 'once' | 'priority' | 'filter'>> = {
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
    
    // 事件回放（options.replay 配置且 Channel 已启用录制时）：
    // 在监听器注册之后调度，避免遗漏并发 publish；异步微任务执行不阻塞 subscribe 返回。
    if (options.replay !== undefined && this.config.replay?.enabled) {
      const limit = typeof options.replay === 'number' ? options.replay : undefined;
      this.scheduleReplay(event, wrapper, limit);
    }
    
    // 返回取消订阅函数
    return () => this.unsubscribe(event, handler);
  }

  /**
   * 调度历史事件回放（内部方法，subscribe 在 options.replay 配置时调用）
   *
   * 异步微任务执行：不阻塞 subscribe 返回，且避免遗漏注册后并发 publish 的事件。
   * 回放事件同样经过 filter/once 语义处理（复用 processListener 逻辑）。
   *
   * @param event - 订阅的事件名
   * @param wrapper - 新注册的监听器包装器
   * @param limit - 仅回放最近 N 条（undefined 表示全部）
   */
  private scheduleReplay<K extends keyof TEvents & string>(
    event: K,
    wrapper: ListenerWrapper<TEvents[K]>,
    limit?: number
  ): void {
    // 快照待回放事件（深拷贝，隔离录制缓冲后续变更）
    const toReplay = this.getRecordedEvents(limit).filter((r) => r.event === event);
    if (toReplay.length === 0) return;

    const schedule =
      typeof queueMicrotask === 'function'
        ? queueMicrotask
        : (fn: () => void) => setTimeout(fn, 0);

    schedule(() => {
      // 回放期间监听器可能已被取消订阅：检查包装器仍在监听列表中
      const currentListeners = this.listeners.get(event) ?? [];
      if (!currentListeners.includes(wrapper)) return;

      for (const record of toReplay) {
        // 检查过滤器（回放同样遵守订阅时 filter）
        if (wrapper.options.filter && !wrapper.options.filter(record.payload)) {
          continue;
        }

        const isOnce = wrapper.options.once;

        // 异步执行处理器（与实时 publish 一致的错误处理路径）
        Promise.resolve()
          .then(() => wrapper.handler(record.payload as TEvents[K]))
          .catch((error) => {
            try {
              this.handleError(error, event);
            } catch {
              // errorHandler='throw' 抛出的 BridgeError：静默吞掉防止双重处理
            }
          });

        // once 语义：先交付首条匹配事件，再取消订阅（后续历史与实时事件不再触发）。
        // 注意：必须先调用 handler 再 unsubscribe，否则 once 回放会跳过处理器执行。
        if (isOnce) {
          this.unsubscribe(event, wrapper.handler);
          break;
        }
      }
    });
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

  // ========== 事件回放 API（需配置 replay） ==========

  /**
   * 录制事件快照（内部方法，publish 在 replay.enabled 时调用）
   *
   * 深拷贝载荷隔离后续变更；序列号单调递增；环形缓冲丢弃最旧。
   */
  private recordEvent(event: string, payload: EventPayload): void {
    const maxSize = this.config.replay?.maxSize ?? 100;

    let snapshot: EventPayload;
    try {
      snapshot = JSON.parse(JSON.stringify(payload)) as EventPayload;
    } catch {
      // 不可序列化载荷：浅拷贝兜底（嵌套引用仍共享，降级可用）
      snapshot = { ...payload };
    }

    const recorded: RecordedEvent = {
      event,
      payload: snapshot,
      timestamp: Date.now(),
      sequence: ++this.recordSequence,
    };

    // 1. 内存缓冲（replay.enabled 时）
    if (this.config.replay?.enabled) {
      this.recordedEvents.push(recorded);
      // 环形缓冲：超限丢弃最旧
      while (this.recordedEvents.length > maxSize) {
        this.recordedEvents.shift();
      }
    }

    // 2. 外部持久化存储（eventPersistence.enabled 或 replay.eventStore 注入时）
    //    EventPersistenceConfig 优先于 ReplayConfig.eventStore（完整控制 > 快捷注入）
    const store = this.resolveEventStore();
    if (store) {
      this.persistToStore(store, recorded);
    }
  }

  /**
   * 解析事件持久化存储实例（内部方法）
   *
   * 优先级：eventPersistence.store > replay.eventStore。
   * 未启用持久化（两者均未配置且 eventPersistence.enabled=false）时返回 undefined。
   *
   * @returns EventStore 实例或 undefined
   */
  private resolveEventStore(): EventStore | undefined {
    const persistence = this.config.eventPersistence;
    // eventPersistence.enabled=true 且 store 存在：使用完整配置
    if (persistence?.enabled && persistence.store) {
      return persistence.store;
    }
    // replay.eventStore 快捷注入（未配置 eventPersistence 时生效）
    if (!persistence && this.config.replay?.eventStore) {
      return this.config.replay.eventStore;
    }
    return undefined;
  }

  /**
   * 持久化事件到外部存储（内部方法，容错处理）
   *
   * 错误策略遵循 eventPersistence.onError（默认 'log'）：
   * - throw: 抛出 BridgeError（调用方感知）
   * - log: 记录日志（不中断 publish）
   * - ignore: 静默忽略
   *
   * 异步存储（返回 Promise）：fire-and-forget，错误按策略处理但不阻塞 publish。
   *
   * @param store - 持久化存储实例
   * @param event - 待持久化的事件条目
   */
  private persistToStore(store: EventStore, event: RecordedEvent): void {
    const onError = this.config.eventPersistence?.onError ?? 'log';

    const handleError = (error: unknown): void => {
      const message = error instanceof Error ? error.message : String(error);
      switch (onError) {
        case 'throw':
          throw new BridgeError(
            `Event persistence failed for channel "${this.name}": ${message}`,
            BridgeErrorCode.PERSIST_FAILED,
            this.name,
            event.event
          );
        case 'log':
          Logger.error('bridge', `Channel "${this.name}": Event persistence failed for "${event.event}":`, error);
          break;
        case 'ignore':
        default:
          // 静默忽略
          break;
      }
    };

    try {
      const result = store.save(event);
      // 异步存储：fire-and-forget，错误按策略处理
      if (result instanceof Promise) {
        result.catch(handleError);
      }
    } catch (error) {
      handleError(error);
    }
  }

  /**
   * 获取已录制事件（只读副本，按录制顺序）
   *
   * @param limit - 仅返回最近 N 条（不传返回全部）
   * @returns 录制条目数组；replay 未启用时返回空数组
   *
   * @example
   * ```typescript
   * const recent = channel.getRecordedEvents(10); // 最近 10 条
   * ```
   */
  getRecordedEvents(limit?: number): RecordedEvent[] {
    const source = this.recordedEvents;
    const slice = limit !== undefined && limit >= 0 ? source.slice(-limit) : source;
    // 返回深拷贝副本，防止外部修改内部缓冲
    return slice.map((r) => ({ ...r, payload: { ...r.payload } }));
  }

  /**
   * 清除录制缓冲
   */
  clearRecordedEvents(): void {
    this.recordedEvents = [];
  }

  /**
   * 是否已启用事件录制
   */
  isReplayEnabled(): boolean {
    return this.config.replay?.enabled ?? false;
  }

  // ========== 事件持久化 API ==========

  /**
   * 是否已启用事件持久化
   *
   * eventPersistence.enabled=true 或 replay.eventStore 注入时返回 true。
   */
  isPersistenceEnabled(): boolean {
    return this.resolveEventStore() !== undefined;
  }

  /**
   * 从持久化存储加载历史事件（异步，跨重启恢复场景）
   *
   * 与 getRecordedEvents（内存缓冲）互补：本方法读取外部存储
   * （preferences/文件/数据库），用于应用重启后恢复历史事件。
   *
   * @param limit - 仅返回最近 N 条（不传返回全部）
   * @returns 事件条目数组；未启用持久化时返回空数组
   *
   * @example
   * ```typescript
   * // 应用重启后恢复最近 100 条事件
   * const events = await channel.loadPersistedEvents(100);
   * events.forEach((e) => channel.publish(e.event, e.payload));
   * ```
   */
  async loadPersistedEvents(limit?: number): Promise<RecordedEvent[]> {
    const store = this.resolveEventStore();
    if (!store) return [];
    try {
      return await store.load(limit);
    } catch {
      // 存储读取失败：返回空数组（不中断调用方）
      return [];
    }
  }

  /**
   * 清除持久化存储中的事件（异步）
   *
   * 同时清除内存缓冲（getRecordedEvents 数据源）与外部存储。
   *
   * @example
   * ```typescript
   * await channel.clearPersistedEvents(); // 清空所有持久化事件
   * ```
   */
  async clearPersistedEvents(): Promise<void> {
    // 清除内存缓冲
    this.recordedEvents = [];
    // 清除外部存储
    const store = this.resolveEventStore();
    if (!store) return;
    try {
      const result = store.clear();
      if (result instanceof Promise) {
        await result;
      }
    } catch {
      // 存储清除失败：静默（内存缓冲已清除）
    }
  }

  /**
   * 查询持久化存储的事件数量（异步，可选能力）
   *
   * @returns 事件数量；存储未实现 count 能力或未启用持久化时返回 undefined
   */
  async countPersistedEvents(): Promise<number | undefined> {
    const store = this.resolveEventStore();
    if (!store?.count) return undefined;
    try {
      return await store.count();
    } catch {
      return undefined;
    }
  }

  // ========== 事件中间件 API ==========

  /**
   * 注册中间件（同名覆盖，保留原优先级）
   *
   * 中间件在 publish 管道中按 priority 升序执行（数值越小越先）。
   * 可转换 payload（替换 ctx.payload）、短路后续管道（ctx.stopped = true）。
   *
   * @param name - 中间件名称（唯一标识）
   * @param fn - 中间件函数
   * @param priority - 优先级（默认 0）
   * @returns 注销函数
   *
   * @example
   * ```typescript
   * const off = channel.useMiddleware('logger', (ctx) => {
   *   console.log(`[event] ${ctx.event}`, ctx.payload);
   * });
   * // 后续注销
   * off();
   * ```
   */
  useMiddleware(name: string, fn: Middleware<TEvents[keyof TEvents]>, priority: number = 0): () => void {
    const existing = this.middlewareEntries.find((m) => m.name === name);
    const entry: MiddlewareEntry<any> = {
      name,
      fn,
      priority: existing ? existing.priority : priority, // 同名覆盖保留原优先级
      registeredAt: Date.now(),
    };

    if (existing) {
      // 同名覆盖：原位替换（保持排序稳定）
      const idx = this.middlewareEntries.indexOf(existing);
      this.middlewareEntries[idx] = entry;
    } else {
      this.middlewareEntries.push(entry);
      // 按 priority 升序排序（稳定：同优先级保持注册顺序）
      this.middlewareEntries.sort((a, b) => a.priority - b.priority);
    }

    return () => this.removeMiddleware(name);
  }

  /**
   * 注销中间件
   *
   * @param name - 中间件名称
   * @returns 是否注销成功
   */
  removeMiddleware(name: string): boolean {
    const idx = this.middlewareEntries.findIndex((m) => m.name === name);
    if (idx === -1) return false;
    this.middlewareEntries.splice(idx, 1);
    return true;
  }

  /**
   * 获取已注册中间件列表（按执行顺序，只读副本）
   */
  getMiddleware(): Array<{ name: string; priority: number }> {
    return this.middlewareEntries.map((m) => ({ name: m.name, priority: m.priority }));
  }

  /**
   * 清除所有中间件
   */
  clearMiddleware(): void {
    this.middlewareEntries = [];
  }

  // ========== 事件过滤链 API ==========

  /**
   * 注册过滤函数（同名覆盖，保留原优先级与统计）
   *
   * 过滤函数在 publish 时按 priority 升序执行（中间件管道之后、监听器分发之前），
   * 只读 payload 判定放行/拒绝，面向准入控制（权限/租户/黑名单）。
   * 任一过滤函数返回 false 则拒绝该事件（短路后续过滤与所有监听器）。
   *
   * @param name - 过滤器名称（唯一标识）
   * @param fn - 过滤函数（返回 boolean 或 Promise<boolean>）
   * @param priority - 优先级（默认 0，数值越小越先执行）
   * @param enabled - 是否启用（默认 true）
   * @returns 注销函数
   *
   * @example
   * ```typescript
   * const off = channel.addFilter('tenant', (payload) => payload.tenantId === myTenant);
   * // 后续注销
   * off();
   * ```
   */
  addFilter(name: string, fn: FilterFn<TEvents[keyof TEvents]>, priority: number = 0, enabled: boolean = true): () => void {
    const existing = this.filterChainEntries.find((f) => f.name === name);
    const entry: FilterChainEntry<any> = {
      name,
      fn,
      priority: existing ? existing.priority : priority, // 同名覆盖保留原优先级
      enabled: existing ? existing.enabled : enabled,
      registeredAt: Date.now(),
      executedCount: existing ? existing.executedCount : 0, // 保留统计
      rejectedCount: existing ? existing.rejectedCount : 0,
    };

    if (existing) {
      // 同名覆盖：原位替换（保持排序稳定）
      const idx = this.filterChainEntries.indexOf(existing);
      this.filterChainEntries[idx] = entry;
    } else {
      this.filterChainEntries.push(entry);
      // 按 priority 升序排序（稳定：同优先级保持注册顺序）
      this.filterChainEntries.sort((a, b) => a.priority - b.priority);
    }

    return () => this.removeFilter(name);
  }

  /**
   * 注销过滤函数
   *
   * @param name - 过滤器名称
   * @returns 是否注销成功
   */
  removeFilter(name: string): boolean {
    const idx = this.filterChainEntries.findIndex((f) => f.name === name);
    if (idx === -1) return false;
    this.filterChainEntries.splice(idx, 1);
    return true;
  }

  /**
   * 获取已注册过滤函数列表（按执行顺序，含统计）
   */
  getFilters(): Array<{ name: string; priority: number; enabled: boolean; executedCount: number; rejectedCount: number }> {
    return this.filterChainEntries.map((f) => ({
      name: f.name,
      priority: f.priority,
      enabled: f.enabled,
      executedCount: f.executedCount,
      rejectedCount: f.rejectedCount,
    }));
  }

  /**
   * 启用/禁用单个过滤函数
   */
  setFilterEnabled(name: string, enabled: boolean): void {
    const entry = this.filterChainEntries.find((f) => f.name === name);
    if (entry) {
      entry.enabled = enabled;
    }
  }

  /**
   * 清除所有过滤函数
   */
  clearFilters(): void {
    this.filterChainEntries = [];
  }

  /**
   * 执行过滤链（内部方法，publish 在中间件管道后、监听器分发前调用）
   *
   * 按 priority 顺序执行；任一过滤函数返回 false 则拒绝（短路后续过滤与所有监听器）。
   * 异步过滤函数暂停链直至 resolve（顺序语义保证）。
   * 过滤函数抛错视为拒绝（安全侧：不确定时不放行，防越权扩散）。
   *
   * @param event - 事件名称
   * @param payload - 事件载荷（只读，过滤函数不可转换）
   * @returns 过滤链结果（allowed/rejectedBy/appliedFilters/duration）
   */
  private async runFilterChain(event: string, payload: EventPayload): Promise<FilterChainResult> {
    const startTime = Date.now();
    const appliedFilters: string[] = [];

    // 无过滤链：快速放行（零开销，与 v0.2.x 一致）
    if (this.filterChainEntries.length === 0) {
      return { allowed: true, appliedFilters, duration: Date.now() - startTime };
    }

    // 快照过滤列表（链执行期间的注册/注销不影响本次）
    const snapshot = [...this.filterChainEntries];

    for (const entry of snapshot) {
      if (!entry.enabled) continue; // 禁用的过滤跳过

      try {
        // 异步过滤暂停链直至 resolve（保证顺序语义）
        const passed = await entry.fn(payload, event);
        entry.executedCount++;

        if (!passed) {
          // 拒绝：短路后续过滤，记录拒绝来源
          entry.rejectedCount++;
          if (this.config.debug) {
            Logger.debug('bridge', `Channel "${this.name}": Event "${event}" rejected by filter "${entry.name}"`);
          }
          return {
            allowed: false,
            rejectedBy: entry.name,
            appliedFilters,
            duration: Date.now() - startTime,
          };
        }

        appliedFilters.push(entry.name);
      } catch (error) {
        // 过滤函数抛错：视为拒绝（安全侧，防越权扩散）
        entry.executedCount++;
        entry.rejectedCount++;
        Logger.error('bridge', `Channel "${this.name}": Filter "${entry.name}" error for event "${event}":`, error);
        return {
          allowed: false,
          rejectedBy: entry.name,
          appliedFilters,
          duration: Date.now() - startTime,
        };
      }
    }

    return { allowed: true, appliedFilters, duration: Date.now() - startTime };
  }

  /**
   * 执行中间件管道（内部方法，publish 在分发监听器前调用）
   *
   * 按 priority 顺序执行；任一中间件设置 ctx.stopped = true 则短路
   * （跳过剩余中间件与所有监听器）。异步中间件暂停管道直至 resolve。
   *
   * @param event - 事件名称
   * @param payload - 事件载荷（可被中间件转换）
   * @returns 管道处理后的上下文（payload 可能已被转换，stopped 可能为 true）
   */
  private async runMiddlewarePipe(event: string, payload: EventPayload): Promise<MiddlewareContext<any>> {
    const ctx: MiddlewareContext<any> = {
      event,
      payload,
      stopped: false,
      appliedMiddleware: [],
    };

    if (this.middlewareEntries.length === 0) {
      return ctx; // 无中间件：快速路径（零开销）
    }

    // 快照中间件列表（管道执行期间的注册/注销不影响本次）
    const snapshot = [...this.middlewareEntries];

    for (const entry of snapshot) {
      if (ctx.stopped) break; // 短路：跳过剩余中间件

      try {
        // 异步中间件暂停管道直至 resolve（保证顺序语义）
        await entry.fn(ctx);
        ctx.appliedMiddleware.push(entry.name);
      } catch (error) {
        // 中间件抛错：走 handleError 策略，并短路管道（防止半转换状态扩散）
        Logger.error('bridge', `Channel "${this.name}": Middleware "${entry.name}" error for event "${event}":`, error);
        try {
          this.handleError(error, event);
        } catch {
          // errorHandler='throw' 抛出的 BridgeError：静默吞掉防止双重处理
        }
        ctx.stopped = true;
      }
    }

    return ctx;
  }

  /**
   * 处理错误
   */
  private handleError(error: any, event: string): void {
    // 注入 onError 时上报处理器错误（容错：上报失败不影响 errorHandler 策略执行）
    if (this.config.onError) {
      try {
        const reportError = error instanceof Error ? error : new Error(String(error));
        this.config.onError(reportError, event);
      } catch {
        // 上报回调抛错：静默，不影响主流程
      }
    }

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