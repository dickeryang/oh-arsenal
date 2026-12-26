/**
 * OH-Arsenal 工厂组合工具
 *
 * 提供工厂装饰器组合能力：包装基础工厂添加横切行为（日志/缓存/校验/重试），
 * 与 Container 的 register/registerConditional 协同——组合后的工厂可直接注册。
 *
 * @packageDocumentation
 *
 * @example
 * ```typescript
 * import { decorateFactory, memoizeFactory } from '@oh-arsenal/inject';
 *
 * // 基础工厂
 * const createDatabase = (config: any) => new Database(config);
 *
 * // 装饰器：添加日志
 * const withLogging = (next) => (config) => {
 *   console.log('creating database', config);
 *   return next(config);
 * };
 *
 * // 组合：日志包裹基础工厂
 * const loggedCreate = decorateFactory(createDatabase, withLogging);
 *
 * // 注册组合后的工厂
 * container.register('database', loggedCreate, 'singleton', [], { url: '/db' });
 * ```
 */

/**
 * 工厂函数类型（接收参数对象，返回实例）
 */
export type FactoryFn<T = any> = (args?: Record<string, any>) => T;

/**
 * 工厂装饰器类型
 *
 * 接收下一个工厂（内层），返回新工厂（外层）。
 * 装饰器可转换参数、包装返回值、添加副作用（日志/缓存/校验）。
 *
 * @example
 * ```typescript
 * // 缓存装饰器
 * const withCache = (next) => {
 *   const cache = new Map();
 *   return (args) => {
 *     const key = JSON.stringify(args ?? {});
 *     if (!cache.has(key)) cache.set(key, next(args));
 *     return cache.get(key);
 *   };
 * };
 * ```
 */
export type FactoryDecorator<T = any> = (next: FactoryFn<T>) => FactoryFn<T>;

/**
 * 组合工厂装饰器（从内到外应用）
 *
 * `decorateFactory(base, d1, d2, d3)` 等价于 `d1(d2(d3(base))`：
 * d3 最先包裹 base（最内层），d1 最后包裹（最外层）。
 * 读取顺序自顶向下：d1 → d2 → d3 → base（调用时 d1 先执行）。
 *
 * 与 Container 协同：组合后的工厂可直接传给 register/registerConditional/registerLazy。
 *
 * @param base - 基础工厂（最内层）
 * @param decorators - 装饰器列表（按参数顺序从外到内应用）
 * @returns 组合后的工厂函数
 *
 * @example
 * ```typescript
 * // 调用顺序：logging → caching → base（logging 最外层）
 * const composed = decorateFactory(baseFactory, loggingDecorator, cachingDecorator);
 * container.register('svc', composed, 'singleton');
 * ```
 */
export function decorateFactory<T>(
  base: FactoryFn<T>,
  ...decorators: Array<FactoryDecorator<T>>
): FactoryFn<T> {
  if (typeof base !== 'function') {
    throw new TypeError('decorateFactory: base must be a function');
  }
  // 从内到外应用：base → d[n] → ... → d[1]（d[1] 最外层）
  return decorators.reduceRight(
    (next, decorator) => {
      if (typeof decorator !== 'function') {
        throw new TypeError('decorateFactory: each decorator must be a function');
      }
      return decorator(next);
    },
    base
  );
}

/**
 * 内置装饰器：记忆化（结果缓存，同参数返回同实例）
 *
 * 注意：记忆化按参数 JSON 序列化作键；参数含循环引用/不可序列化值时退化为不缓存（每次新建）。
 * singleton 作用域下与 Container 内置缓存语义重叠——记忆化装饰器更适合 transient 作用域
 * 或需显式控制缓存键的场景。
 *
 * @param next - 内层工厂
 * @returns 记忆化工厂（同参数返回缓存实例）
 *
 * @example
 * ```typescript
 * const memoized = decorateFactory(baseFactory, memoizeFactory);
 * // 同参数调用返回同一实例（即使 transient 作用域）
 * ```
 */
export function memoizeFactory<T>(next: FactoryFn<T>): FactoryFn<T> {
  const cache = new Map<string, T>();
  return (args?: Record<string, any>): T => {
    let key: string;
    try {
      key = JSON.stringify(args ?? {});
    } catch {
      // 参数不可序列化：退化为不缓存（每次新建）
      return next(args);
    }
    if (cache.has(key)) {
      return cache.get(key) as T;
    }
    const instance = next(args);
    cache.set(key, instance);
    return instance;
  };
}

/**
 * 内置装饰器：参数校验（校验失败抛错，不创建实例）
 *
 * @param next - 内层工厂
 * @param validator - 校验函数（接收参数，返回是否合法；抛错或返回 false 均拒绝）
 * @returns 校验化工厂
 *
 * @example
 * ```typescript
 * const validated = decorateFactory(baseFactory, (next) =>
 *   validateFactory(next, (args) => args && typeof args.url === 'string')
 * );
 * ```
 */
export function validateFactory<T>(
  next: FactoryFn<T>,
  validator: (args?: Record<string, any>) => boolean
): FactoryFn<T> {
  return (args?: Record<string, any>): T => {
    if (!validator(args)) {
      throw new TypeError('validateFactory: arguments failed validation');
    }
    return next(args);
  };
}

/**
 * 内置装饰器：错误包装（捕获工厂错误并包装为带上下文的消息）
 *
 * @param next - 内层工厂
 * @param context - 上下文标识（错误消息前缀，如 'database'）
 * @returns 错误包装工厂（原错误保留为 cause）
 *
 * @example
 * ```typescript
 * const safe = decorateFactory(baseFactory, (next) =>
 *   wrapFactoryErrors(next, 'database')
 * );
 * // 工厂抛错时：错误消息含 'database' 上下文，原错误为 cause
 * ```
 */
export function wrapFactoryErrors<T>(
  next: FactoryFn<T>,
  context: string
): FactoryFn<T> {
  return (args?: Record<string, any>): T => {
    try {
      return next(args);
    } catch (error) {
      const wrapped = new Error(`[${context}] Factory error: ${error instanceof Error ? error.message : String(error)}`);
      (wrapped as Error & { cause?: unknown }).cause = error;
      throw wrapped;
    }
  };
}