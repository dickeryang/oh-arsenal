import type { Provider, Scope, ContainerStats, InjectionConfig, ConditionalProvider, InjectContainerRef, ModuleLoader, DynamicModuleConfig } from './types';
import { InjectError, InjectErrorCode } from './types';
import { Logger } from '../../oh-core/src';

/**
 * 依赖注入容器
 * 
 * 管理所有 Provider 的注册和解析，支持多种作用域。
 * 
 * @example
 * ```typescript
 * const container = new Container();
 * 
 * // 注册 Provider
 * container.register('database', () => new Database(), 'singleton');
 * 
 * // 解析依赖
 * const db = container.resolve<Database>('database');
 * ```
 */
export class Container {
  private providers: Map<string, Provider> = new Map();
  private instances: Map<string, any> = new Map();
  private resolving: Set<string> = new Set();
  // 异步 singleton 缓存 Promise（并发共享创建；失败自动清除允许重试）
  private asyncInstances: Map<string, Promise<unknown>> = new Map();
  // 工厂执行栈：工厂同步调用期间 key 入栈（机制 1：同步段嵌套解析直检父 key）。
  private asyncFactoryStack: string[] = [];
  // 异步依赖图：creator → 其工厂发起的嵌套 resolveAsync 依赖集合（有向边 creator→dep）。
  // 机制 2（时序无关循环检测）：resolveAsync(key) 创建前，若存在活跃 creator c 使得
  //   c→key 边将成环（key 经现有依赖边可达 c），则判循环。
  // 覆盖异步工厂循环：a 工厂(await 后)→resolve b 记边 a→b；b 工厂(await 后)→resolve a 时
  //   检查「a 可达 b？」——现有边 a→b 使 a 可达 b，反向 b 的创建将使 b 可达 a 且 a 已可达 b → 环。
  // 关键：依赖边在「嵌套 resolveAsync 发起时」记录（此时父 creator 在 asyncFactoryStack 或
  //   其祖先链上），与工厂同步/异步时序无关——await 后的嵌套解析仍能正确记边。
  private asyncDepGraph: Map<string, Set<string>> = new Map();
  // 解析活跃标记：resolveAsync 执行期间（含 await 等待）key 在集合中，界定「活跃 creator」范围
  private asyncPendingKeys: Set<string> = new Set();
  // 条件 Provider 注册表：key → 按 priority 升序排列的条件条目（条件注入）
  // resolve 时按序评估 when 谓词，首个 true 被选用；无匹配回退默认 providers.get(key)
  private conditionalProviders: Map<string, ConditionalProvider[]> = new Map();
  // singleton 已选身份记录：key → selectionId（条件源 'c:<name>' / 默认源 'd'）。
  // 缓存命中时比对 selectionId：身份变化（条件切换/源切换）→ 重建，避免返回过期实例。
  private conditionalSelectedId: Map<string, string> = new Map();
  // 条件注册序号（诊断名称生成用）
  private conditionalCounter: number = 0;
  // 动态模块加载配置（dynamicModule.loader 注入时启用；不配置时 registerDynamic 仍可注册但 resolveDynamic 抛错）
  private dynamicModuleConfig?: DynamicModuleConfig;
  // 动态模块 singleton Promise 缓存：key → 加载 Promise（并发共享创建；失败清除允许重试）
  private dynamicInstances: Map<string, Promise<unknown>> = new Map();
  // profiler/onError 为可选注入（Required 仅约束布尔开关），保留 undefined 语义
  private config: Required<Pick<InjectionConfig, 'enableCircularDependencyDetection' | 'enableDebug'>> &
    Pick<InjectionConfig, 'profiler' | 'onError' | 'dynamicModule'>;
  private stats: ContainerStats = {
    providerCount: 0,
    instanceCount: 0,
    resolveCount: 0,
    cacheHitRate: 0,
  };
  private cacheHits: number = 0;
  
  constructor(config: InjectionConfig = {}) {
    this.config = {
      enableCircularDependencyDetection: config.enableCircularDependencyDetection ?? true,
      enableDebug: config.enableDebug ?? false,
      profiler: config.profiler,
      onError: config.onError,
      dynamicModule: config.dynamicModule,
    };
    this.dynamicModuleConfig = config.dynamicModule;
  }
  
  /**
   * 注册一个 Provider
   * 
   * @param key - Provider 的唯一标识符
   * @param factory - Provider 的工厂函数
   * @param scope - 作用域，默认为 'transient'
   * @param dependencies - 依赖的其他 Provider 名称列表
   * @throws {InjectError} 当 key 已存在时
   * 
   * @example
   * ```typescript
   * container.register('database', () => new Database(), 'singleton');
   * container.register('userRepo', () => new UserRepository(container.resolve('database'));
   * ```
   */
  register<T>(
    key: string,
    factory: (...args: any[]) => T,
    scope: Scope = 'transient',
    dependencies: string[] = [],
    factoryArgs?: Record<string, any>,
    cachePolicy?: 'cache' | 'no-cache' | 'lazy-cache'
  ): void {
    if (this.providers.has(key)) {
      throw new InjectError(
        `Provider already registered: ${key}`,
        InjectErrorCode.PROVIDER_NOT_FOUND,
        key
      );
    }
    
    this.providers.set(key, {
      factory,
      scope,
      dependencies,
      factoryArgs,
      cachePolicy,
    });
    
    this.stats.providerCount++;
    
    if (this.config.enableDebug) {
      Logger.debug('inject', `Registered provider: ${key} (scope: ${scope})`);
    }
  }

  /**
   * 注册条件 Provider（条件注入）
   *
   * 同一 key 可注册多个条件 Provider，resolve 时按 priority 顺序评估 when 谓词，
   * 首个返回 true 的被选用；无匹配时回退到默认 Provider（register 注册）。
   * when 谓词接收容器引用（环境感知：如按 env/tenant/platform 选择实现）。
   *
   * @param key - Provider 的唯一标识符
   * @param when - 条件谓词（接收容器引用，返回是否选用；抛错视为不匹配跳过）
   * @param factory - 工厂函数
   * @param scope - 作用域，默认 'transient'
   * @param dependencies - 依赖的其他 Provider 名称列表
   * @param priority - 优先级（数值越小越先评估，默认 0；同优先级保持注册顺序）
   * @param name - 名称（诊断用，默认 'conditional-N'）
   *
   * @example
   * ```typescript
   * // 按环境选择存储实现
   * container.registerConditional('storage',
   *   (c) => c.resolve('env') === 'production',
   *   () => new ProdStorage(), 'singleton', [], 0);
   * container.registerConditional('storage',
   *   (c) => c.resolve('env') === 'development',
   *   () => new DevStorage(), 'singleton', [], 1);
   * container.register('storage', () => new MemoryStorage(), 'singleton'); // 默认回退
   *
   * // resolve 按环境选择实现
   * const storage = container.resolve<Storage>('storage');
   * ```
   */
  registerConditional<T>(
    key: string,
    when: (container: InjectContainerRef) => boolean,
    factory: (...args: any[]) => T,
    scope: Scope = 'transient',
    dependencies: string[] = [],
    priority: number = 0,
    name?: string,
    factoryArgs?: Record<string, any>,
    cachePolicy?: 'cache' | 'no-cache' | 'lazy-cache'
  ): void {
    const entry: ConditionalProvider = {
      when,
      factory,
      scope,
      dependencies,
      priority,
      name: name ?? `conditional-${++this.conditionalCounter}`,
      factoryArgs,
      cachePolicy,
    };

    let list = this.conditionalProviders.get(key);
    if (!list) {
      list = [];
      this.conditionalProviders.set(key, list);
    }
    list.push(entry);
    // 按 priority 升序排序（稳定：同优先级保持注册顺序）
    list.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));

    this.stats.providerCount++;

    if (this.config.enableDebug) {
      Logger.debug('inject', `Registered conditional provider: ${key} (${entry.name}, priority: ${priority})`);
    }
  }

  /**
   * 获取某 key 的条件 Provider 列表（按评估顺序，只读副本）
   *
   * @param key - Provider 标识符
   * @returns 条件条目数组（含 name/priority/scope；不含工厂函数引用以防外部篡改）
   */
  getConditionalProviders(key: string): Array<{ name: string; priority: number; scope: Scope }> {
    const list = this.conditionalProviders.get(key);
    if (!list) return [];
    return list.map((e) => ({
      name: e.name ?? 'anonymous',
      priority: e.priority ?? 0,
      scope: e.scope,
    }));
  }

  /**
   * 清除某 key 的全部条件 Provider（保留默认 Provider）
   *
   * @param key - Provider 标识符
   * @returns 是否清除成功（false 表示无条件条目）
   */
  clearConditionalProviders(key: string): boolean {
    const existed = this.conditionalProviders.has(key);
    this.conditionalProviders.delete(key);
    this.conditionalSelectedId.delete(key);
    // 清除条件 singleton 缓存（条件已移除，缓存实例可能过期）
    if (this.instances.has(key)) {
      this.instances.delete(key);
      this.stats.instanceCount = Math.max(0, this.stats.instanceCount - 1);
    }
    if (this.asyncInstances.has(key)) {
      this.asyncInstances.delete(key);
    }
    return existed;
  }

  /**
   * 注册异步懒加载 Provider
   *
   * 工厂返回 Promise（典型：动态 import、远程加载、耗时初始化）。
   * 实例在首次 resolveAsync 时创建；singleton 作用域缓存 Promise（并发共享创建，
   * 失败自动清除缓存允许重试）。
   *
   * @param key - Provider 的唯一标识符
   * @param asyncFactory - 异步工厂函数（返回 Promise）
   * @param scope - 作用域，默认 'transient'
   * @param dependencies - 依赖的其他 Provider 名称列表
   * @throws {InjectError} 当 key 已存在时
   *
   * @example
   * ```typescript
   * // 动态模块加载：首次使用时才加载重模块
   * container.registerLazy('heavyAnalytics', async () => {
   *   const mod = await import('./heavy-analytics');
   *   return new mod.Analytics();
   * }, 'singleton');
   *
   * // 解析（异步）
   * const analytics = await container.resolveAsync('heavyAnalytics');
   * ```
   */
  registerLazy<T>(
    key: string,
    asyncFactory: () => Promise<T>,
    scope: Scope = 'transient',
    dependencies: string[] = []
  ): void {
    if (this.providers.has(key)) {
      throw new InjectError(
        `Provider already registered: ${key}`,
        InjectErrorCode.PROVIDER_NOT_FOUND,
        key
      );
    }

    this.providers.set(key, {
      factory: asyncFactory,
      scope,
      dependencies,
      isAsync: true,
    });

    this.stats.providerCount++;

    if (this.config.enableDebug) {
      Logger.debug('inject', `Registered lazy provider: ${key} (scope: ${scope})`);
    }
  }

  /**
   * 注册动态模块 Provider（动态模块加载）
   *
   * 区别于 registerLazy 的静态异步工厂——动态模块的加载路径/版本/回退由
   * ModuleLoader 抽象决定（运行时可替换模块实现，如热更新、远程模块、bundle 切换）。
   *
   * 实例在首次 resolveDynamic 时经 ModuleLoader.load(moduleId) 加载；
   * singleton 作用域缓存 Promise（并发共享创建，失败自动清除允许重试）。
   *
   * 需 Container 构造时配置 dynamicModule.loader（未配置时 resolveDynamic 抛错）。
   *
   * @param key - Provider 的唯一标识符
   * @param moduleIdOrFactory - 模块标识（字符串，传给 ModuleLoader.load）或工厂函数（() => Promise，兼容 registerLazy 语义）
   * @param scope - 作用域，默认 'singleton'（动态模块通常单例——加载成本高）
   * @param dependencies - 依赖的其他 Provider 名称列表
   * @param options - 模块加载选项（ moduleId 为字符串时传给 ModuleLoader.load；moduleIdOrFactory 为工厂时忽略）
   *
   * @throws {InjectError} 当 key 已存在时
   *
   * @example
   * ```typescript
   * // 字符串 moduleId（经 ModuleLoader 加载）
   * container.registerDynamic('analytics', '@oh-arsenal/analytics', 'singleton');
   * // → ModuleLoader.load('@oh-arsenal/analytics', undefined)
   *
   * // 带模块选项（版本/回退路径）
   * container.registerDynamic('ui-kit', 'ui-kit@2.0', 'singleton', [], { fallback: 'ui-kit@1.0' });
   *
   * // 工厂函数（兼容 registerLazy，但不经 ModuleLoader）
   * container.registerDynamic('legacy', async () => (await import('./legacy')).default, 'singleton');
   * ```
   */
  registerDynamic<T>(
    key: string,
    moduleIdOrFactory: string | (() => Promise<T>),
    scope: Scope = 'singleton',
    dependencies: string[] = [],
    options?: Record<string, any>
  ): void {
    if (this.providers.has(key)) {
      throw new InjectError(
        `Provider already registered: ${key}`,
        InjectErrorCode.PROVIDER_NOT_FOUND,
        key
      );
    }

    // 工厂函数模式：兼容 registerLazy 语义（不经 ModuleLoader，直接 await 工厂）
    if (typeof moduleIdOrFactory === 'function') {
      this.providers.set(key, {
        factory: moduleIdOrFactory,
        scope,
        dependencies,
        isAsync: true,
        isDynamic: false, // 工厂模式不算动态模块（无 ModuleLoader 参与）
      });
    } else {
      // 字符串 moduleId 模式：经 ModuleLoader.load 加载
      this.providers.set(key, {
        factory: () => this.loadDynamicModule(key, moduleIdOrFactory, options),
        scope,
        dependencies,
        isAsync: true,
        isDynamic: true,
        moduleId: moduleIdOrFactory,
        moduleOptions: options,
      });
    }

    this.stats.providerCount++;

    if (this.config.enableDebug) {
      Logger.debug('inject', `Registered dynamic provider: ${key} (scope: ${scope}${typeof moduleIdOrFactory === 'string' ? `, moduleId: ${moduleIdOrFactory}` : ''})`);
    }
  }

  /**
   * 异步解析动态模块 Provider
   *
   * 动态模块（isDynamic）经 ModuleLoader.load 加载；工厂模式动态 Provider 直接 await 工厂。
   * singleton 缓存 Promise：并发调用共享同一次加载，失败自动清除缓存（下次重试）。
   *
   * 与 resolveAsync 的区别：resolveDynamic 显式要求 dynamicModule.loader 已配置（动态模块必需），
   * 未配置时抛明确错误（resolveAsync 对动态模块会走通用异步路径但 ModuleLoader 缺失会失败）。
   *
   * @param key - Provider 的唯一标识符
   * @returns 加载的模块实例（Promise；含 default 导出时自动提取）
   * @throws {InjectError} 当 Provider 未找到、loader 未配置、循环依赖或加载失败时
   *
   * @example
   * ```typescript
   * const analytics = await container.resolveDynamic<Analytics>('analytics');
   * // 二次调用命中缓存（singleton Promise 缓存）
   * const analytics2 = await container.resolveDynamic<Analytics>('analytics'); // 同一实例
   * ```
   */
  async resolveDynamic<T>(key: string): Promise<T> {
    const startTime = Date.now();
    this.stats.resolveCount++;

    // 检查 Provider 是否存在
    const provider = this.providers.get(key);
    if (!provider) {
      throw new InjectError(
        `Provider not found: ${key}`,
        InjectErrorCode.PROVIDER_NOT_FOUND,
        key
      );
    }

    // 非动态/非异步 Provider 防御：resolveDynamic 仅服务动态模块与异步工厂
    if (!provider.isAsync) {
      throw new InjectError(
        `Provider "${key}" is sync: use resolve() instead of resolveDynamic()`,
        InjectErrorCode.FACTORY_ERROR,
        key
      );
    }

    // 动态模块（isDynamic）必需 ModuleLoader：未配置时抛明确错误
    if (provider.isDynamic && !this.dynamicModuleConfig?.loader) {
      throw new InjectError(
        `Dynamic module "${key}" requires dynamicModule.loader in Container config: pass { dynamicModule: { loader } } to Container constructor`,
        InjectErrorCode.FACTORY_ERROR,
        key
      );
    }

    // singleton：检查缓存 Promise（并发共享加载，避免重复加载）
    if (provider.scope === 'singleton') {
      const cachedPromise = this.dynamicInstances.get(key);
      if (cachedPromise) {
        this.cacheHits++;
        this.updateCacheHitRate();

        if (this.config.enableDebug) {
          Logger.debug('inject', `Dynamic cache hit: ${key}`);
        }

        try {
          return (await cachedPromise) as T;
        } catch (error) {
          // 缓存的 Promise 已失败但未被清除（极端竞态）：透传
          throw error;
        }
      }
    }

    // 循环依赖检测（复用异步机制：动态模块加载期间重复解析同一 key）
    if (this.config.enableCircularDependencyDetection && this.asyncPendingKeys.has(key)) {
      throw new InjectError(
        `Circular dependency detected (dynamic): ${key}`,
        InjectErrorCode.CIRCULAR_DEPENDENCY,
        key
      );
    }

    this.asyncPendingKeys.add(key);

    // 加载模块（带重试）：工厂模式直接 await 工厂；动态模块经 ModuleLoader + 重试
    const loadWithRetry = async (): Promise<unknown> => {
      const retryCount = this.dynamicModuleConfig?.retryCount ?? (provider.isDynamic ? 1 : 0);
      let lastError: unknown;

      for (let attempt = 0; attempt <= retryCount; attempt++) {
        try {
          const result = provider.isDynamic
            ? await this.loadDynamicModule(key, provider.moduleId ?? key, provider.moduleOptions)
            : await (provider.factory as () => Promise<unknown>)();
          // 提取 default 导出（ModuleLoader 返回命名空间时自动取 default）
          return this.extractDefault(result);
        } catch (error) {
          lastError = error;
          if (attempt < retryCount && this.config.enableDebug) {
            Logger.debug('inject', `Dynamic module load attempt ${attempt + 1} failed for "${key}", retrying...`);
          }
        }
      }

      // 所有重试失败：抛最后错误
      throw lastError;
    };

    try {
      // singleton：缓存 Promise（含失败状态，catch 后清除允许重试）
      if (provider.scope === 'singleton') {
        const tracked = loadWithRetry().catch((error: unknown) => {
          // 失败清除缓存：下次 resolveDynamic 重试加载
          if (this.dynamicInstances.get(key) === tracked) {
            this.dynamicInstances.delete(key);
          }
          throw error;
        });
        this.dynamicInstances.set(key, tracked);

        try {
          const instance = await tracked;
          this.stats.instanceCount++;

          if (this.config.enableDebug) {
            Logger.debug('inject', `Resolved dynamic module: ${key} (${Date.now() - startTime}ms)`);
          }

          return instance as T;
        } catch (error) {
          throw this.wrapDynamicError(key, error);
        }
      }

      // transient：不缓存，每次加载新实例
      try {
        const instance = await loadWithRetry();

        if (this.config.enableDebug) {
          Logger.debug('inject', `Resolved dynamic module (transient): ${key} (${Date.now() - startTime}ms)`);
        }

        return instance as T;
      } catch (error) {
        throw this.wrapDynamicError(key, error);
      }
    } finally {
      this.asyncPendingKeys.delete(key);
      this.updateCacheHitRate();
    }
  }

  /**
   * 加载动态模块（内部方法，经 ModuleLoader）
   *
   * @param key - Provider 标识符（诊断用）
   * @param moduleId - 模块标识（传给 ModuleLoader.load）
   * @param options - 加载选项（传给 ModuleLoader.load）
   * @returns 加载的模块实例（Promise）
   */
  private async loadDynamicModule(key: string, moduleId: string, options?: Record<string, any>): Promise<unknown> {
    const loader = this.dynamicModuleConfig?.loader;
    if (!loader) {
      throw new InjectError(
        `Dynamic module "${key}" requires dynamicModule.loader in Container config`,
        InjectErrorCode.FACTORY_ERROR,
        key
      );
    }

    // 注意：不在此处包装 ModuleLoader 错误——抛原始错误保留类型，
    // 由 wrapDynamicError 统一包装为 InjectError + onError 上报。
    // 若在此处包装，wrapDynamicError 会因 error instanceof InjectError 直接透传跳过上报。
    return await loader.load(moduleId, options);
  }

  /**
   * 提取 default 导出（内部方法）
   *
   * ModuleLoader 返回模块命名空间（含 default）时自动提取 default；
   * 直接返回实例时透传。null/undefined 透传（调用方判空）。
   *
   * @param result - ModuleLoader.load 或工厂的返回值
   * @returns 提取 default 后的实例（或透传）
   */
  private extractDefault(result: unknown): unknown {
    // null/undefined：透传（调用方判空）
    if (result === null || result === undefined) return result;
    // 含 default 属性的对象（模块命名空间）：提取 default
    if (typeof result === 'object' && 'default' in (result as Record<string, unknown>)) {
      const defaultExport = (result as Record<string, unknown>).default;
      // default 为函数/对象时提取；default 为基本类型时透传原对象（避免误提取）
      if (typeof defaultExport === 'function' || (typeof defaultExport === 'object' && defaultExport !== null)) {
        return defaultExport;
      }
    }
    // 其他：透传原结果
    return result;
  }

  /**
   * 包装动态模块错误（内部方法，复用工厂错误语义：透传 InjectError + onError 上报）
   */
  private wrapDynamicError(key: string, error: unknown): InjectError {
    if (error instanceof InjectError) {
      return error;
    }
    const dynamicError = new InjectError(
      `Dynamic module resolve failed for "${key}": ${error instanceof Error ? error.message : String(error)}`,
      InjectErrorCode.FACTORY_ERROR,
      key
    );
    // 动态模块加载失败属非预期错误：注入 onError 时上报（容错：上报失败不影响抛出）
    if (this.config.onError) {
      try {
        const reportError = error instanceof Error ? error : new Error(String(error));
        (reportError as Error & { cause?: unknown }).cause = dynamicError;
        this.config.onError(reportError, key);
      } catch {
        // 上报回调抛错：静默，不影响主流程
      }
    }
    return dynamicError;
  }

  /**
   * 异步解析依赖（支持异步懒加载 Provider）
   *
   * 同步 Provider 直接返回实例；异步 Provider await 工厂结果。
   * singleton 异步 Provider 缓存 Promise：并发调用共享同一次创建，
   * 创建失败自动清除缓存（下次调用重试）。
   *
   * @param key - Provider 的唯一标识符
   * @returns 解析出的实例（Promise）
   * @throws {InjectError} 当 Provider 未找到、循环依赖或工厂失败时
   *
   * @example
   * ```typescript
   * const analytics = await container.resolveAsync<Analytics>('heavyAnalytics');
   * const db = await container.resolveAsync<Database>('database'); // 同步 provider 也可
   * ```
   */
  async resolveAsync<T>(key: string): Promise<T> {
    const startTime = Date.now();
    this.stats.resolveCount++;

    // 选择 Provider（条件注入：按条件优先级评估，无匹配回退默认；均无抛 PROVIDER_NOT_FOUND）
    const provider = this.selectProvider(key);

    // 同步 Provider：直接解析（复用同步 resolve 的全部语义：缓存/循环检测/错误处理）
    if (!provider.isAsync) {
      return this.resolve<T>(key);
    }

    // ===== 异步 Provider 路径 =====

    // 循环依赖检测（双机制，时序无关）：
    // 机制 1（工厂执行栈）：栈中存在同一 key → 循环。覆盖工厂同步段内嵌套解析
    //   （a 工厂同步段发起 resolveAsync(a) 时 a 在栈中 → 直接判环）。
    // 机制 2（依赖图可达性）：若 key 经现有依赖边可达某「活跃 creator」，
    //   则创建 key 将成环（creator 依赖 key，key 又依赖 creator）→ 判环。
    //   覆盖异步工厂循环：a 工厂(await 后)→resolve b 记边 a→b；b 工厂(await 后)→resolve a 时，
    //   key=a 经边 a→b 可达 b（b ∈ pendingKeys 活跃）→ 判环。时序无关（不依赖栈快照时机）。
    // 检测必须先于缓存命中（singleton 工厂执行期间 Promise 已入缓存，
    // 若先查缓存会 await 进行中的自身 Promise → 死锁）。
    if (this.config.enableCircularDependencyDetection) {
      // 机制 1：工厂执行栈直检（同步段嵌套解析）
      if (this.asyncFactoryStack.includes(key)) {
        throw new InjectError(
          `Circular dependency detected (async): ${key}`,
          InjectErrorCode.CIRCULAR_DEPENDENCY,
          key
        );
      }
      // 机制 2：依赖图可达性——key 可达某活跃 creator → 成环
      if (this.wouldCreateCycle(key)) {
        throw new InjectError(
          `Circular dependency detected (async): ${key}`,
          InjectErrorCode.CIRCULAR_DEPENDENCY,
          key
        );
      }
    }

    // singleton：检查缓存 Promise（并发共享创建，避免重复实例化）
    if (provider.scope === 'singleton') {
      const cachedPromise = this.asyncInstances.get(key);
      if (cachedPromise) {
        this.cacheHits++;
        this.updateCacheHitRate();

        if (this.config.enableDebug) {
          Logger.debug('inject', `Async cache hit: ${key}`);
        }

        // 缓存命中：await 已缓存的 Promise（失败已在创建处处理，此处透传即可）
        return (await cachedPromise) as T;
      }
    }

    // 标记解析活跃（界定机制 2 的「活跃 creator」范围）
    // 关键：creator 上下文用 asyncPendingKeys（解析开始入、解析结束出，跨 await 保留），
    // 而非 asyncFactoryStack（仅工厂同步段在栈，await 后已弹出 → 异步工厂嵌套解析看不到父）。
    // 捕获当前 pending 集（minus 自身）作为 creator：嵌套解析发起时，父解析仍在 pending 中。
    const creators = [...this.asyncPendingKeys].filter((k) => k !== key);
    this.asyncPendingKeys.add(key);
    if (creators.length > 0) {
      // 嵌套解析（存在 pending creator）：记录依赖边 creator→key 供机制 2 可达性检测。
      // 保守策略：对每个 pending creator 记边（真实发起者必在 creators 中；
      // 多记边只增检测覆盖，不成环的真实依赖不会误报——成环必沿真实边闭合）。
      for (const creator of creators) {
        this.recordDepEdge([creator], key);
      }
    }

    // 调用异步工厂：push → 同步调用工厂 → pop，随后才 await。
    // 关键：工厂调用与 pop 之间无任何 await/yield——
    //   1. 并发解析（工厂外重复调用）：每个调用者同步完成「缓存检查 → 工厂调用 → 入缓存」，
    //      后续调用者看到 asyncInstances 缓存 → 共享创建（createCount=1）。
    //   2. 真循环：机制 1（同步段栈直检）+ 机制 2（依赖图，pending-based 边，await 后）双重覆盖。
    // 注意：不可在缓存检查前加 await（会破坏并发共享的同步窗口）。
    // 工厂参数注入：factoryArgs 存在时作为首参传递（与同步 resolve 对称）
    const asyncFactoryCall = (): any => {
      if (provider.factoryArgs !== undefined) {
        return provider.factory(provider.factoryArgs);
      }
      return provider.factory();
    };
    this.asyncFactoryStack.push(key);
    let creationPromise: Promise<unknown>;
    try {
      if (this.config.profiler) {
        // profiler 计时：time 内同步调用工厂（计时覆盖工厂同步段）
        creationPromise = this.config.profiler.time(
          `resolveAsync:${key}`,
          'inject',
          asyncFactoryCall
        ) as Promise<unknown>;
      } else {
        creationPromise = asyncFactoryCall();
      }
    } finally {
      this.asyncFactoryStack.pop();
    }

    try {
      // singleton：缓存 Promise（含失败状态，catch 后清除允许重试）
      if (provider.scope === 'singleton') {
        const tracked = creationPromise.catch((error: unknown) => {
          // 失败清除缓存与依赖边：下次 resolveAsync 重试创建
          if (this.asyncInstances.get(key) === tracked) {
            this.asyncInstances.delete(key);
          }
          this.asyncDepGraph.delete(key);
          throw error;
        });
        this.asyncInstances.set(key, tracked);

        try {
          const instance = await tracked;
          this.stats.instanceCount++;

          if (this.config.enableDebug) {
            Logger.debug('inject', `Resolved async provider: ${key} (${Date.now() - startTime}ms)`);
          }

          return instance as T;
        } catch (error) {
          throw this.wrapFactoryError(key, error);
        }
      }

      // transient：不缓存，每次创建新实例
      try {
        const instance = await creationPromise;

        if (this.config.enableDebug) {
          Logger.debug('inject', `Resolved async provider (transient): ${key} (${Date.now() - startTime}ms)`);
        }

        return instance as T;
      } catch (error) {
        throw this.wrapFactoryError(key, error);
      }
    } finally {
      // 解析完成：清理活跃标记（依赖边保留至 creator 解析完成，供深层环检测）
      this.asyncPendingKeys.delete(key);
      this.updateCacheHitRate();
    }
  }

  /**
   * 依赖图环检测（内部方法，机制 2，时序无关）
   *
   * 判定：key 经现有依赖边（asyncDepGraph）可达某「活跃 creator」→ 创建 key 将成环。
   *
   * 活跃 creator = asyncPendingKeys 中正在解析的 key（含 await 等待期）。
   * 可达性 = 从 key 出发沿依赖边 BFS，若能到达任一活跃 creator → 环。
   *
   * 异步工厂循环示例（a↔b）：
   *   1. resolveAsync(a)：a 入 pendingKeys；a 工厂(await 后)→resolveAsync(b)
   *   2. resolveAsync(b)：creatorContext=[a]（a 工厂栈快照）→ 记边 a→b；b 入 pendingKeys；
   *      b 工厂(await 后)→resolveAsync(a)：
   *      机制 2 检查 key=a 可达活跃 creator？BFS：a →(边 a→b)→ b ∈ pendingKeys 活跃 → 环 ✓
   *
   * 并发共享不误判：顶层 resolveAsync(c)（creatorContext=[]）不记边；
   *   c 的 BFS 从 c 出发，正常 DAG 依赖无可达活跃 creator → 不报错。
   *
   * @param key - 待创建 key
   * @returns 是否将成环
   */
  private wouldCreateCycle(key: string): boolean {
    // 从 key 出发 BFS 遍历依赖边，检查是否到达任一活跃 creator
    const visited = new Set<string>();
    const queue: string[] = [key];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);

      // current 是活跃 creator（非 key 自身）→ key 可达它 → 成环
      if (current !== key && this.asyncPendingKeys.has(current)) {
        return true;
      }

      // 沿 current 的依赖边继续遍历
      const deps = this.asyncDepGraph.get(current);
      if (deps) {
        for (const dep of deps) {
          if (!visited.has(dep)) {
            queue.push(dep);
          }
        }
      }
    }

    return false;
  }

  /**
   * 记录依赖边（内部方法）：creator → dep
   *
   * 嵌套 resolveAsync(dep) 发起时调用，creatorContext 为发起时的工厂栈快照。
   * 仅当 creatorContext 非空（嵌套解析）时记录；顶层解析无 creator 不记边。
   * 记边对象为栈顶（最近活跃工厂）；多层祖先由 wouldCreateCycle 的 BFS 可达性覆盖。
   *
   * @param creatorContext - 工厂栈快照（发起嵌套解析时的活跃工厂链）
   * @param dep - 被依赖 key（嵌套解析的目标）
   */
  private recordDepEdge(creatorContext: string[], dep: string): void {
    if (creatorContext.length === 0) return; // 顶层解析：无 creator，不记边
    const creator = creatorContext[creatorContext.length - 1];
    let deps = this.asyncDepGraph.get(creator);
    if (!deps) {
      deps = new Set();
      this.asyncDepGraph.set(creator, deps);
    }
    deps.add(dep);
  }

  /**
   * 预加载异步 singleton Provider（提前触发创建，不等待结果）
   *
   * 典型用法：应用启动时预热重模块，首次 resolveAsync 直接命中缓存。
   * 仅对异步 singleton Provider 有效；同步/ transient Provider 调用无操作。
   * 预加载失败静默（后续 resolveAsync 会重试并抛出真实错误）。
   *
   * @param key - Provider 的唯一标识符
   * @returns 是否触发预加载（false 表示 Provider 不存在或非异步 singleton）
   *
   * @example
   * ```typescript
   * // 启动时预热
   * container.preload('heavyAnalytics');
   * // 用户点击时才真正等待
   * const analytics = await container.resolveAsync('heavyAnalytics'); // 命中预热缓存
   * ```
   */
  preload(key: string): boolean {
    const provider = this.providers.get(key);
    if (!provider?.isAsync || provider.scope !== 'singleton') {
      return false;
    }
    if (this.asyncInstances.has(key)) {
      return false; // 已在创建中
    }

    // 触发创建但不等待：复用 resolveAsync 的缓存与失败清除逻辑
    this.resolveAsync(key).catch(() => {
      // 预加载失败静默：resolveAsync 重试时会抛真实错误
      if (this.config.enableDebug) {
        Logger.debug('inject', `Preload failed (will retry on resolve): ${key}`);
      }
    });

    if (this.config.enableDebug) {
      Logger.debug('inject', `Preload triggered: ${key}`);
    }
    return true;
  }

  /**
   * 包装工厂错误（异步路径复用同步路径的错误语义：透传 InjectError + onError 上报）
   */
  private wrapFactoryError(key: string, error: unknown): InjectError {
    if (error instanceof InjectError) {
      return error;
    }
    const factoryError = new InjectError(
      `Factory error for provider: ${key}: ${error instanceof Error ? error.message : String(error)}`,
      InjectErrorCode.FACTORY_ERROR,
      key
    );
    if (this.config.onError) {
      try {
        const reportError = error instanceof Error ? error : new Error(String(error));
        (reportError as Error & { cause?: unknown }).cause = factoryError;
        this.config.onError(reportError, key);
      } catch {
        // 上报回调抛错：静默，不影响主流程
      }
    }
    return factoryError;
  }
  
  /**
   * 解析依赖
   * 
   * @param key - Provider 的唯一标识符
   * @returns 解析出的实例
   * @throws {InjectError} 当 Provider 未找到或存在循环依赖时
   * 
   * @example
   * ```typescript
   * const db = container.resolve<Database>('database');
   * ```
   */
  resolve<T>(key: string): T {
    const startTime = Date.now();
    this.stats.resolveCount++;
    
    // 选择 Provider（条件注入：按条件优先级评估，无匹配回退默认；均无抛 PROVIDER_NOT_FOUND）
    const provider = this.selectProvider(key);
    
    // 检查循环依赖
    if (this.config.enableCircularDependencyDetection && this.resolving.has(key)) {
      throw new InjectError(
        `Circular dependency detected: ${key}`,
        InjectErrorCode.CIRCULAR_DEPENDENCY,
        key
      );
    }
    
    // Singleton 作用域：返回缓存实例
    // 缓存有效性校验（selectionId 机制）：条件变化/源切换时身份变化 → 重建，避免返回过期实例。
    // 覆盖全部转换场景：条件A→条件B、条件→默认、默认→条件、默认→无（抛错）。
    if (provider.scope === 'singleton' && provider.cachePolicy !== 'no-cache') {
      if (this.instances.has(key)) {
        const selectedId = this.conditionalSelectedId.get(key);
        if (selectedId === provider.selectionId) {
          // 身份未变化：命中缓存
          this.cacheHits++;
          this.updateCacheHitRate();
          if (this.config.enableDebug) {
            Logger.debug('inject', `Cache hit: ${key}${provider.source === 'conditional' ? ` (${provider.name})` : ''}`);
          }
          return this.instances.get(key) as T;
        }
        // 身份变化（条件切换/源切换）：清除旧缓存与旧身份记录，继续重建
        this.instances.delete(key);
        this.conditionalSelectedId.delete(key);
        this.stats.instanceCount = Math.max(0, this.stats.instanceCount - 1);
      }
    }
    
    // 标记为正在解析
    this.resolving.add(key);
    
    try {
      // 异步 Provider 防御：同步 resolve 遇异步工厂会静默返回 Promise（调用方误以为拿到实例），
      // 抛明确错误引导改用 resolveAsync
      if (provider.isAsync) {
        throw new InjectError(
          `Provider "${key}" is async (registered via registerLazy): use resolveAsync() instead of resolve()`,
          InjectErrorCode.FACTORY_ERROR,
          key
        );
      }
      
      // 调用工厂函数创建实例（注入 profiler 时自动计时）
      // 工厂参数注入：factoryArgs 存在时作为首参传递（工厂模式增强）
      const factoryCall = (): any => {
        if (provider.factoryArgs !== undefined) {
          return provider.factory(provider.factoryArgs);
        }
        return provider.factory();
      };
      let instance: unknown;
      if (this.config.profiler) {
        instance = this.config.profiler.time(`resolve:${key}`, 'inject', factoryCall);
      } else {
        instance = factoryCall();
      }
      
      // Singleton 作用域 + 缓存策略：缓存实例并记录 selectionId（身份校验供后续缓存命中比对）
      // cachePolicy='no-cache'：即使 singleton 也每次新建（工厂有副作用或需最新状态）
      const shouldCache = provider.scope === 'singleton' && provider.cachePolicy !== 'no-cache';
      if (shouldCache) {
        this.instances.set(key, instance);
        this.conditionalSelectedId.set(key, provider.selectionId); // 所有 singleton 缓存均记录身份（含默认源 'd'）
        this.stats.instanceCount++;
      }
      
      if (this.config.enableDebug) {
        Logger.debug('inject', `Resolved provider: ${key}${provider.source === 'conditional' ? ` (${provider.name})` : ''} (${Date.now() - startTime}ms)`);
      }
      
      return instance as T;
    } catch (error) {
      // 透传内部 InjectError（如循环依赖、嵌套 Provider 未找到），避免被包装成 FACTORY_ERROR 丢失错误码
      if (error instanceof InjectError) {
        throw error;
      }
      const factoryError = new InjectError(
        `Factory error for provider: ${key}: ${error instanceof Error ? error.message : String(error)}`,
        InjectErrorCode.FACTORY_ERROR,
        key
      );
      // 工厂错误属非预期错误：注入 onError 时上报（容错：上报失败不影响抛出）
      if (this.config.onError) {
        try {
          // ES2020 target 不支持 Error(msg, { cause })，手动挂 cause 属性
          const reportError = error instanceof Error ? error : new Error(String(error));
          (reportError as Error & { cause?: unknown }).cause = factoryError;
          this.config.onError(reportError, key);
        } catch {
          // 上报回调抛错：静默，不影响主流程
        }
      }
      throw factoryError;
    } finally {
      // 移除解析标记
      this.resolving.delete(key);
      this.updateCacheHitRate();
    }
  }
  
  /**
   * 批量解析依赖
   * 
   * @param keys - Provider 的唯一标识符列表
   * @returns 解析出的实例列表
   * 
   * @example
   * ```typescript
   * const [db, userRepo] = container.resolveBatch<Database | UserRepository>(['database', 'userRepo']);
   * ```
   */
  resolveBatch<T>(keys: string[]): T[] {
    return keys.map(key => this.resolve<T>(key));
  }

  /**
   * 带动态参数的解析（工厂模式增强）
   *
   * 覆盖注册时的静态 factoryArgs，用动态参数调用工厂。
   * 典型场景：同一 Provider 按不同配置创建多实例（如多租户、多环境）。
   *
   * 注意：此方法绕过 singleton 缓存（动态参数意味着每次调用可能不同实例），
   * 始终创建新实例。需缓存语义时用 register 的 factoryArgs + resolve。
   *
   * @param key - Provider 标识符
   * @param args - 动态工厂参数（覆盖 factoryArgs；作为工厂首参传递）
   * @returns 新创建的实例（不缓存）
   * @throws {InjectError} PROVIDER_NOT_FOUND 当 Provider 未注册
   *
   * @example
   * ```typescript
   * // 注册时带默认参数
   * container.register('api', (config) => new Api(config), 'transient', [], { url: '/v1' });
   *
   * // 动态覆盖参数创建多实例
   * const apiV1 = container.resolveWithArgs('api', { url: '/v1' });
   * const apiV2 = container.resolveWithArgs('api', { url: '/v2' });
   * ```
   */
  resolveWithArgs<T>(key: string, args: Record<string, any>): T {
    const startTime = Date.now();
    this.stats.resolveCount++;

    // 选择 Provider（条件注入语义一致）
    const provider = this.selectProvider(key);

    // 异步 Provider 防御：同步 resolveWithArgs 遇异步工厂抛明确错误
    if (provider.isAsync) {
      throw new InjectError(
        `Provider "${key}" is async (registered via registerLazy): use resolveAsyncWithArgs() instead`,
        InjectErrorCode.FACTORY_ERROR,
        key
      );
    }

    // 动态参数覆盖 factoryArgs，作为工厂首参传递
    let instance: unknown;
    const factoryCall = (): any => provider.factory(args);
    if (this.config.profiler) {
      instance = this.config.profiler.time(`resolveWithArgs:${key}`, 'inject', factoryCall);
    } else {
      instance = factoryCall();
    }

    // 不缓存（动态参数语义：每次调用创建新实例）
    if (this.config.enableDebug) {
      Logger.debug('inject', `Resolved with args: ${key} (${Date.now() - startTime}ms)`);
    }

    return instance as T;
  }
  
  /**
   * 检查 Provider 是否已注册（含条件 Provider）
   * 
   * @param key - Provider 的唯一标识符
   * @returns 是否已注册（默认 Provider 或任一条件 Provider）
   */
  has(key: string): boolean {
    return this.providers.has(key) || this.conditionalProviders.has(key);
  }

  /**
   * 选择 Provider（内部方法，条件注入核心）
   *
   * 按条件注册表顺序评估 when 谓词，首个返回 true 的被选用；
   * 无匹配时回退到默认 Provider（providers.get(key)）；均无则抛 PROVIDER_NOT_FOUND。
   *
   * when 谓词抛错：视为不匹配（跳过，继续评估下一个；日志记录）。
   * 容器引用（self）传给谓词供环境感知查询。
   *
   * @param key - Provider 标识符
   * @returns 选中的 Provider 条目（统一为 { factory, scope, dependencies, isAsync?, source, name? }）
   * @throws {InjectError} PROVIDER_NOT_FOUND 当无条件匹配且无默认 Provider
   */
  private selectProvider(key: string): {
    factory: (...args: any[]) => any;
    scope: Scope;
    dependencies?: string[];
    isAsync?: boolean;
    factoryArgs?: Record<string, any>;
    cachePolicy?: 'cache' | 'no-cache' | 'lazy-cache';
    source: 'conditional' | 'default';
    name?: string;
    /** 选择身份标识（条件源为 'c:<name>'，默认源为 'd'）：条件变化时身份变化触发重建 */
    selectionId: string;
  } {
    // 1. 条件 Provider 评估（按 priority 升序，首个 when=true 被选用）
    const conditionalList = this.conditionalProviders.get(key);
    if (conditionalList && conditionalList.length > 0) {
      for (const entry of conditionalList) {
        let matched = false;
        try {
          matched = entry.when(this as InjectContainerRef);
        } catch (error) {
          // when 抛错：视为不匹配（跳过，继续评估下一个）
          Logger.error('inject', `Conditional provider when() threw for key "${key}" (${entry.name}):`, error);
          continue;
        }
        if (matched) {
          return {
            factory: entry.factory,
            scope: entry.scope,
            dependencies: entry.dependencies,
            isAsync: false, // 条件注入 v0.3.0 仅支持同步工厂（异步条件工厂待后续版本）
            factoryArgs: entry.factoryArgs,
            cachePolicy: entry.cachePolicy,
            source: 'conditional',
            name: entry.name,
            selectionId: `c:${entry.name}`,
          };
        }
      }
      // 条件列表存在但无匹配：继续尝试默认回退
    }

    // 2. 默认 Provider 回退
    const defaultProvider = this.providers.get(key);
    if (defaultProvider) {
      return {
        factory: defaultProvider.factory,
        scope: defaultProvider.scope,
        dependencies: defaultProvider.dependencies,
        isAsync: defaultProvider.isAsync,
        factoryArgs: defaultProvider.factoryArgs,
        cachePolicy: defaultProvider.cachePolicy,
        source: 'default',
        selectionId: 'd',
      };
    }

    // 3. 均无：抛 PROVIDER_NOT_FOUND
    throw new InjectError(
      `Provider not found: ${key}`,
      InjectErrorCode.PROVIDER_NOT_FOUND,
      key
    );
  }
  
  /**
   * 移除 Provider（含条件 Provider 与相关缓存）
   * 
   * @param key - Provider 的唯一标识符
   * @returns 是否移除成功（默认 Provider 或任一条件 Provider 存在）
   */
  unregister(key: string): boolean {
    this.instances.delete(key);
    // 条件注入相关清理
    const hadConditional = this.conditionalProviders.delete(key);
    this.conditionalSelectedId.delete(key);
    this.asyncInstances.delete(key);
    const removed = this.providers.delete(key);
    if (removed || hadConditional) {
      // 统计回退：默认 Provider 与条件条目各自计数
      if (removed) this.stats.providerCount--;
      const condList = this.conditionalProviders.get(key); // 已删除，恒 undefined；用 hadConditional 估算
      void condList;
      this.stats.instanceCount = this.instances.size;
    }
    return removed || hadConditional;
  }
  
  /**
   * 清除容器（含条件 Provider 与全部缓存）
   */
  clear(): void {
    this.providers.clear();
    this.instances.clear();
    this.resolving.clear();
    // 条件注入与异步缓存清理
    this.conditionalProviders.clear();
    this.conditionalSelectedId.clear();
    this.asyncInstances.clear();
    this.asyncDepGraph.clear();
    this.asyncPendingKeys.clear();
    this.asyncFactoryStack.length = 0;
    this.stats = {
      providerCount: 0,
      instanceCount: 0,
      resolveCount: 0,
      cacheHitRate: 0,
    };
    this.cacheHits = 0;
    
    if (this.config.enableDebug) {
      Logger.debug('inject', 'Container cleared');
    }
  }
  
  /**
   * 获取容器统计信息
   */
  getStats(): ContainerStats {
    return { ...this.stats };
  }
  
  /**
   * 更新缓存命中率
   */
  private updateCacheHitRate(): void {
    if (this.stats.resolveCount > 0) {
      this.stats.cacheHitRate = this.cacheHits / this.stats.resolveCount;
    }
  }
}