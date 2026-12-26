/**
 * OH-Arsenal 事件总线类型定义
 * 
 * @packageDocumentation
 */

/**
 * 事件载荷类型（泛型约束）
 */
export type EventPayload = Record<string, any>;

/**
 * 事件注册表
 * 
 * 用于编译期类型检查
 */
export interface EventRegistry {
  [eventName: string]: EventPayload;
}

/**
 * 事件处理器类型
 */
export type EventHandler<T extends EventPayload = EventPayload> = (payload: T) => void | Promise<void>;

/**
 * 事件订阅选项
 */
export interface SubscribeOptions {
  /**
   * 是否只订阅一次（自动取消）
   * @default false
   */
  once?: boolean;
  
  /**
   * 优先级（数值越小优先级越高）
   * @default 0
   */
  priority?: number;
  
  /**
   * 过滤器函数（只处理符合条件的载荷）
   */
  filter?: (payload: EventPayload) => boolean;

  /**
   * 订阅时是否回放历史事件（需 Channel 启用 replay 录制）
   *
   * - `true`：回放全部已录制事件（按录制顺序）
   * - `number`：仅回放最近 N 条
   * - 不配置：不回放（默认，与 v0.2.x 一致）
   *
   * 回放通过异步微任务调度，不阻塞 subscribe 返回；
   * 回放事件同样经过 filter/once 语义处理。
   *
   * @example
   * ```typescript
   * // 新订阅者接入时回放最近 10 条历史事件（典型：聊天/行情场景）
   * channel.subscribe('message:new', handler, { replay: 10 });
   * ```
   */
  replay?: boolean | number;
}

/**
 * 事件录制条目
 */
export interface RecordedEvent {
  /** 事件名称 */
  event: string;
  /** 事件载荷（深拷贝快照，隔离后续变更） */
  payload: EventPayload;
  /** 录制时间戳（毫秒） */
  timestamp: number;
  /** 序列号（单调递增，用于回放排序与去重） */
  sequence: number;
}

/**
 * 事件回放配置（ChannelConfig 扩展）
 */
export interface ReplayConfig {
  /**
   * 是否启用事件录制（默认 false；启用后 publish 自动录制）
   */
  enabled?: boolean;
  
  /**
   * 录制缓冲上限（环形丢弃最旧，默认 100）
   */
  maxSize?: number;

  /**
   * 事件持久化存储（可选，鸭子类型避免循环依赖具体实现）
   *
   * 注入后录制的事件同步写入外部存储（如 preferences/文件/数据库），
   * 应用重启后可恢复历史事件。不注入时使用内置内存缓冲（与 v0.2.x 一致）。
   *
   * @example
   * ```typescript
   * // 注入持久化存储（应用重启后事件可恢复）
   * channel.publish('message:new', { text: 'hello' }, {
   *   eventStore: myPreferencesEventStore,
   * });
   * ```
   */
  eventStore?: EventStore;
}

/**
 * 事件持久化存储接口（鸭子类型）
 *
 * 实现者负责事件的序列化存储与查询；Channel 通过此接口委托持久化，
 * 不耦合具体存储后端（preferences/文件/数据库/自定义）。
 *
 * @example
 * ```typescript
 * // 自定义存储实现（如 OpenHarmony preferences）
 * const myStore: EventStore = {
 *   async save(event: RecordedEvent): Promise<void> {
 *     await preferences.put('events', event.sequence, JSON.stringify(event));
 *   },
 *   async load(limit?: number): Promise<RecordedEvent[]> {
 *     const all = await preferences.getAll('events');
 *     const events = all.map((s) => JSON.parse(s));
 *     return limit ? events.slice(-limit) : events;
 *   },
 *   async clear(): Promise<void> {
 *     await preferences.clear('events');
 *   },
 * };
 * ```
 */
export interface EventStore {
  /**
   * 保存单个事件（Channel 在录制时调用）
   *
   * @param event - 录制的事件条目（含深拷贝载荷）
   */
  save(event: RecordedEvent): void | Promise<void>;

  /**
   * 加载历史事件（按存储顺序，最新在后）
   *
   * @param limit - 仅返回最近 N 条（不传返回全部）
   * @returns 事件条目数组
   */
  load(limit?: number): Promise<RecordedEvent[]> | RecordedEvent[];

  /**
   * 清除所有存储的事件
   */
  clear(): void | Promise<void>;

  /**
   * 查询存储的事件数量（可选，用于诊断/容量管理）
   */
  count?(): number | Promise<number>;
}

/**
 * 事件持久化配置（ChannelConfig 扩展，与 ReplayConfig 协同）
 *
 * 独立于 replay：即使未启用录制回放，也可单独启用持久化
 * （如审计日志场景：事件需落盘但不需回放给新订阅者）。
 */
export interface EventPersistenceConfig {
  /**
   * 是否启用事件持久化（默认 false）
   */
  enabled?: boolean;

  /**
   * 持久化存储实例（必填当 enabled=true）
   */
  store?: EventStore;

  /**
   * 持久化上限（超出丢弃最旧，默认 1000；0 表示不限制）
   *
   * 注意：此上限作用于 store 侧容量管理；Channel 侧录制缓冲仍受 ReplayConfig.maxSize 约束。
   */
  maxSize?: number;

  /**
   * 持久化失败策略
   * - `throw`: 抛出错误（调用方感知）
   * - `log`: 记录日志（默认，不中断 publish）
   * - `ignore`: 静默忽略
   * @default 'log'
   */
  onError?: 'throw' | 'log' | 'ignore';
}

/**
 * 中间件上下文（publish 管道传递）
 *
 * 中间件通过读取/修改 context 实现拦截、转换与短路。
 */
export interface MiddlewareContext<T extends EventPayload = EventPayload> {
  /** 事件名称 */
  event: string;
  /** 事件载荷（中间件可转换替换；不可变语义见 useMiddleware 文档） */
  payload: T;
  /** 短路标志：true 时跳过本事件所有后续中间件与监听器（默认 false） */
  stopped: boolean;
  /** 已执行的中间件名称（诊断用，只读追加） */
  appliedMiddleware: string[];
}

/**
 * 中间件函数
 *
 * 按注册顺序执行；可转换 payload、短路后续管道。
 * 异步中间件（返回 Promise）会暂停管道直至 resolve，保证顺序语义。
 *
 * @example
 * ```typescript
 * // 日志中间件
 * channel.useMiddleware('logger', (ctx) => {
 *   console.log(`[event] ${ctx.event}`, ctx.payload);
 * });
 *
 * // 转换中间件：统一附加时间戳
 * channel.useMiddleware('timestamp', (ctx) => {
 *   ctx.payload = { ...ctx.payload, _ts: Date.now() };
 * });
 *
 * // 短路中间件：拦截黑名单用户
 * channel.useMiddleware('blacklist', (ctx) => {
 *   if (ctx.payload.userId === 'banned') ctx.stopped = true;
 * });
 * ```
 */
export type Middleware<T extends EventPayload = EventPayload> = (
  ctx: MiddlewareContext<T>
) => void | Promise<void>;

/**
 * 中间件注册信息
 */
export interface MiddlewareEntry<T extends EventPayload = EventPayload> {
  /** 中间件名称（唯一标识，重复注册覆盖） */
  name: string;
  /** 中间件函数 */
  fn: Middleware<T>;
  /** 优先级（数值越小越先执行，默认 0） */
  priority: number;
  /** 注册时间戳 */
  registeredAt: number;
}

/**
 * 过滤链函数（Channel 级全局过滤）
 *
 * 与中间件（Middleware）的区别：
 * - 中间件：可转换 payload、可短路，面向「管道编排」（日志/增强/拦截）
 * - 过滤函数：只读 payload 判定放行/拒绝，面向「准入控制」（权限/租户/黑名单）
 *
 * 返回 false 拒绝该事件（短路后续过滤函数与所有监听器）；
 * 返回 true 放行。异步过滤函数（返回 Promise<boolean>）暂停链直至 resolve。
 *
 * @example
 * ```typescript
 * // 租户隔离：仅放行本租户事件
 * channel.addFilter('tenant', (payload) => payload.tenantId === myTenantId);
 *
 * // 权限控制：仅管理员事件放行
 * channel.addFilter('admin-only', (payload) => payload.role === 'admin');
 * ```
 */
export type FilterFn<T extends EventPayload = EventPayload> = (
  payload: T,
  event: string
) => boolean | Promise<boolean>;

/**
 * 过滤链注册信息（内部）
 */
export interface FilterChainEntry<T extends EventPayload = EventPayload> {
  /** 过滤器名称（唯一标识，重复注册覆盖） */
  name: string;
  /** 过滤函数 */
  fn: FilterFn<T>;
  /** 优先级（数值越小越先执行，默认 0） */
  priority: number;
  /** 是否启用（默认 true） */
  enabled: boolean;
  /** 注册时间戳 */
  registeredAt: number;
  /** 累计执行次数（诊断用） */
  executedCount: number;
  /** 累计拒绝次数（诊断用） */
  rejectedCount: number;
}

/**
 * 过滤链执行结果
 */
export interface FilterChainResult {
  /** 是否放行（所有过滤函数通过或未配置过滤链） */
  allowed: boolean;
  /** 拒绝来源过滤器名称（allowed=false 时有值） */
  rejectedBy?: string;
  /** 已执行的过滤器名称（诊断用） */
  appliedFilters: string[];
  /** 链执行耗时（毫秒） */
  duration: number;
}

/**
 * 事件发布选项
 */
export interface PublishOptions {
  /**
   * 是否异步发布（不等待处理器完成）
   * @default false
   */
  async?: boolean;
  
  /**
   * 是否立即执行（同步）
   * @default true
   */
  immediate?: boolean;
}

/**
 * Channel 配置
 */
export interface ChannelConfig {
  /**
   * 是否启用调试模式
   * @default false
   */
  debug?: boolean;
  
  /**
   * 最大监听器数量（防止内存泄漏）
   * @default 100
   */
  maxListeners?: number;
  
  /**
   * 错误处理策略
   * - `throw`: 抛出错误
   * - `log`: 记录日志
   * - `ignore`: 忽略错误
   * @default 'log'
   */
  errorHandler?: 'throw' | 'log' | 'ignore';

  /**
   * 性能计时源（鸭子类型，避免循环依赖 oh-core 具体类）
   *
   * 注入后 publish 耗时自动记录（典型用法：传入 oh-core Profiler 单例）。
   * 不注入时行为与 v0.1.x 完全一致（零开销）。
   */
  profiler?: {
    time<T>(operation: string, module: string, fn: () => T): T;
  };

  /**
   * 处理器错误上报函数（鸭子类型）
   *
   * 注入后 handler 执行失败自动上报（典型用法：接入 oh-core ReporterCenter）。
   * 与 errorHandler 策略并行：errorHandler 决定本地行为，onError 决定上报。
   */
  onError?: (error: Error, event: string) => void;

  /**
   * 事件回放配置（可选）
   *
   * 配置后 Channel 启用事件录制：publish 自动录制事件快照（深拷贝隔离），
   * 新订阅者可通过 SubscribeOptions.replay 回放历史事件。
   *
   * 不配置时行为与 v0.2.x 完全一致（零开销）。
   *
   * @example
   * ```typescript
   * // 聊天频道：录制最近 50 条消息，新成员接入时回放
   * const channel = bus.channel('chat', { replay: { enabled: true, maxSize: 50 } });
   * channel.publish('message:new', { text: 'hello' });
   * // 新订阅者回放最近 10 条
   * channel.subscribe('message:new', handler, { replay: 10 });
   * ```
   */
  replay?: ReplayConfig;

  /**
   * 事件持久化配置（可选）
   *
   * 启用后录制的事件同步写入外部存储（preferences/文件/数据库），
   * 应用重启后可恢复历史事件。独立于 replay：未启用录制回放时也可单独启用持久化（审计日志场景）。
   *
   * 与 ReplayConfig.eventStore 协同：ReplayConfig.eventStore 是快捷注入，
   * EventPersistenceConfig 提供完整控制（上限/错误策略）。两者同时配置时
   * EventPersistenceConfig 优先。
   *
   * @example
   * ```typescript
   * const channel = bus.channel('audit', {
   *   eventPersistence: {
   *     enabled: true,
   *     store: myPreferencesEventStore,
   *     maxSize: 5000,
   *     onError: 'log',
   *   },
   * });
   * ```
   */
  eventPersistence?: EventPersistenceConfig;

  /**
   * 过滤链初始注册列表（可选，也可后续 addFilter 动态注册）
   *
   * 过滤函数在 publish 时按优先级顺序执行（中间件管道之后、监听器分发之前），
   * 只读 payload 判定放行/拒绝，面向准入控制（权限/租户/黑名单）。
   * 任一过滤函数返回 false 则拒绝该事件（短路后续过滤与所有监听器）。
   * 不配置时行为与 v0.2.x 完全一致（零开销）。
   *
   * @example
   * ```typescript
   * const channel = bus.channel('orders', {
   *   filters: [
   *     { name: 'tenant', fn: (p) => p.tenantId === myTenant, priority: 0 },
   *     { name: 'valid', fn: (p) => p.amount > 0, priority: 1 },
   *   ],
   * });
   * ```
   */
  filters?: Array<{ name: string; fn: FilterFn; priority?: number; enabled?: boolean }>;

  /**
   * 中间件初始注册列表（可选，也可后续 useMiddleware 动态注册）
   *
   * 中间件在 publish 管道中按优先级顺序执行，可拦截/转换/短路事件。
   * 不配置时行为与 v0.2.x 完全一致（零开销）。
   *
   * @example
   * ```typescript
   * const channel = bus.channel('auth', {
   *   middleware: [
   *     { name: 'logger', fn: (ctx) => console.log(ctx.event), priority: 0 },
   *   ],
   * });
   * ```
   */
  middleware?: Array<{ name: string; fn: Middleware; priority?: number }>;
}

/**
 * 事件总线统计信息
 */
export interface EventBusStats {
  /**
   * 总发布次数
   */
  publishCount: number;
  
  /**
   * 总订阅次数
   */
  subscribeCount: number;
  
  /**
   * 总取消订阅次数
   */
  unsubscribeCount: number;
  
  /**
   * 活跃 Channel 数量
   */
  channelCount: number;
  
  /**
   * 平均处理耗时（毫秒）
   */
  avgDuration: number;
}

/**
 * 错误码枚举
 */
export enum BridgeErrorCode {
  /**
   * Channel 未找到
   */
  CHANNEL_NOT_FOUND = 'CHANNEL_NOT_FOUND',
  
  /**
   * 事件未注册
   */
  EVENT_NOT_REGISTERED = 'EVENT_NOT_REGISTERED',
  
  /**
   * 处理器错误
   */
  HANDLER_ERROR = 'HANDLER_ERROR',
  
  /**
   * 订阅失败
   */
  SUBSCRIBE_FAILED = 'SUBSCRIBE_FAILED',
  
  /**
   * 发布失败
   */
  PUBLISH_FAILED = 'PUBLISH_FAILED',
  
  /**
   * 事件持久化失败（eventPersistence 存储写入错误）
   */
  PERSIST_FAILED = 'PERSIST_FAILED',
}

/**
 * 事件总线错误
 */
export class BridgeError extends Error {
  constructor(
    message: string,
    public code: BridgeErrorCode,
    public channel?: string,
    public event?: string
  ) {
    super(message);
    this.name = 'BridgeError';
  }
}