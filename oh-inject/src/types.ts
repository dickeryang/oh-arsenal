/**
 * OH-Arsenal 依赖注入类型定义
 * 
 * @packageDocumentation
 */

/**
 * 作用域类型
 * 
 * - `singleton`: 单例模式，容器中只创建一个实例
 * - `transient`: 临时模式，每次解析都创建新实例
 * - `module`: 模块模式，每个模块一个实例
 */
export type Scope = 'singleton' | 'transient' | 'module';

/**
 * Provider 定义
 */
export interface Provider {
  /**
   * 工厂函数，用于创建依赖实例
   *
   * 同步工厂返回实例；异步工厂（registerLazy 注册）返回 Promise。
   * 工厂参数注入时（factoryArgs 配置），工厂接收参数对象作为首参。
   */
  factory: (...args: any[]) => any;
  
  /**
   * 作用域
   */
  scope: Scope;
  
  /**
   * 依赖的其他 Provider 名称列表
   */
  dependencies?: string[];

  /**
   * 工厂是否为异步（返回 Promise）
   *
   * 由 registerLazy 自动置 true；同步 register 的 Provider 为 false/undefined。
   * 异步 Provider 必须用 resolveAsync 解析（同步 resolve 会抛明确错误）。
   */
  isAsync?: boolean;

  /**
   * 工厂参数（可选，工厂模式增强）
   *
   * 配置后工厂调用时接收此参数对象作为首参（典型：配置注入、选项传递）。
   * 参数为静态快照（注册时固定）；动态参数用 resolveWithArgs(key, args) 覆盖。
   *
   * @example
   * ```typescript
   * container.register('api', (config) => new Api(config.url), 'singleton', [], { url: '/v1' });
   * // resolve 时工厂收到 { url: '/v1' }
   * ```
   */
  factoryArgs?: Record<string, any>;

  /**
   * 工厂缓存策略（可选，工厂模式增强）
   *
   * - `cache`（默认 singleton 行为）：singleton 缓存实例，transient 每次新建
   * - `no-cache`：即使 singleton 也每次新建（工厂有副作用或需最新状态时）
   * - `lazy-cache`：首次 resolve 创建并缓存，后续命中（等同 singleton 但语义显式）
   *
   * 不配置时沿用 scope 默认缓存语义（与 v0.2.x 一致）。
   */
  cachePolicy?: 'cache' | 'no-cache' | 'lazy-cache';
}

/**
 * 依赖注入配置
 */
export interface InjectionConfig {
  /**
   * 是否启用循环依赖检测
   * @default true
   */
  enableCircularDependencyDetection?: boolean;
  
  /**
   * 是否启用调试模式
   * @default false
   */
  enableDebug?: boolean;

  /**
   * 性能计时源（鸭子类型，避免循环依赖 oh-core 具体类）
   *
   * 注入后 resolve 耗时自动记录（典型用法：传入 oh-core Profiler 单例）。
   * 不注入时行为与 v0.1.x 完全一致（零开销）。
   *
   * @example
   * ```typescript
   * import { Profiler } from '@oh-arsenal/core';
   * const container = new Container({ profiler: Profiler });
   * ```
   */
  profiler?: {
    time<T>(operation: string, module: string, fn: () => T): T;
  };

  /**
   * 错误上报函数（鸭子类型）
   *
   * 注入后 resolve 失败（工厂错误）自动上报（典型用法：接入 oh-core ReporterCenter）。
   * 不注入时仅抛错（与 v0.1.x 一致）。InjectError（未找到/循环依赖）属预期错误不上报。
   */
  onError?: (error: Error, key: string) => void;
}

/**
 * 依赖解析结果
 */
export interface ResolveResult<T = any> {
  /**
   * 解析出的实例
   */
  instance: T;
  
  /**
   * 是否为缓存实例（singleton 作用域）
   */
  cached: boolean;
  
  /**
   * 解析耗时（毫秒）
   */
  duration: number;
}

/**
 * 容器统计信息
 */
export interface ContainerStats {
  /**
   * 注册的 Provider 数量
   */
  providerCount: number;
  
  /**
   * 缓存的实例数量
   */
  instanceCount: number;
  
  /**
   * 总解析次数
   */
  resolveCount: number;
  
  /**
   * 缓存命中率
   */
  cacheHitRate: number;
}

/**
 * 容器引用接口（条件谓词参数，最小结构类型避免循环依赖）
 *
 * Container 结构上满足此接口；条件谓词通过它查询环境/其他依赖以决定选用。
 */
export interface InjectContainerRef {
  resolve<T>(key: string): T;
  resolveAsync<T>(key: string): Promise<T>;
  has(key: string): boolean;
  getStats(): ContainerStats;
}

/**
 * 条件 Provider 条目（条件注入）
 *
 * 同一 key 可注册多个条件 Provider，resolve 时按 priority 顺序评估 when 谓词，
 * 首个返回 true 的 Provider 被选用；无匹配时回退到默认 Provider（register 注册）。
 * when 谓词接收容器引用（环境感知：如按 env/tenant/platform 选择实现）。
 *
 * @example
 * ```typescript
 * container.registerConditional('storage',
 *   (c) => c.resolve('env') === 'production',
 *   () => new ProdStorage(), 'singleton', [], 0);
 * container.registerConditional('storage',
 *   (c) => c.resolve('env') === 'development',
 *   () => new DevStorage(), 'singleton', [], 1);
 * container.register('storage', () => new MemoryStorage(), 'singleton'); // 默认回退
 * ```
 */
export interface ConditionalProvider {
  /**
   * 条件谓词（接收容器引用，返回是否选用此 Provider）
   *
   * 抛错视为不匹配（跳过，继续评估下一个；日志记录）。
   */
  when: (container: InjectContainerRef) => boolean;

  /**
   * 工厂函数，用于创建依赖实例
   *
   * 工厂参数注入时（factoryArgs 配置），工厂接收参数对象作为首参。
   */
  factory: (...args: any[]) => any;

  /**
   * 作用域
   */
  scope: Scope;

  /**
   * 依赖的其他 Provider 名称列表
   */
  dependencies?: string[];

  /**
   * 优先级（数值越小越先评估，默认 0）
   *
   * 同优先级保持注册顺序（稳定排序）。
   */
  priority?: number;

  /**
   * 名称（诊断用，默认 'conditional-N'，N 为注册序号）
   */
  name?: string;

  /**
   * 工厂参数（可选，工厂模式增强）
   *
   * 配置后工厂调用时接收此参数对象作为首参。
   */
  factoryArgs?: Record<string, any>;

  /**
   * 工厂缓存策略（可选，工厂模式增强）
   *
   * - `cache`（默认）：singleton 缓存实例
   * - `no-cache`：即使 singleton 也每次新建
   * - `lazy-cache`：首次 resolve 创建并缓存
   */
  cachePolicy?: 'cache' | 'no-cache' | 'lazy-cache';
}

/**
 * 错误码枚举
 */
export enum InjectErrorCode {
  /**
   * Provider 未找到
   */
  PROVIDER_NOT_FOUND = 'PROVIDER_NOT_FOUND',
  
  /**
   * 循环依赖
   */
  CIRCULAR_DEPENDENCY = 'CIRCULAR_DEPENDENCY',
  
  /**
   * 工厂函数错误
   */
  FACTORY_ERROR = 'FACTORY_ERROR',
  
  /**
   * 类型错误
   */
  TYPE_ERROR = 'TYPE_ERROR',
}

/**
 * 依赖注入错误
 */
export class InjectError extends Error {
  constructor(
    message: string,
    public code: InjectErrorCode,
    public provider?: string
  ) {
    super(message);
    this.name = 'InjectError';
  }
}