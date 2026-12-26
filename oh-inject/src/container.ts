import type { Provider, Scope, ContainerStats, InjectionConfig } from './types';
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
  // profiler/onError 为可选注入（Required 仅约束布尔开关），保留 undefined 语义
  private config: Required<Pick<InjectionConfig, 'enableCircularDependencyDetection' | 'enableDebug'>> &
    Pick<InjectionConfig, 'profiler' | 'onError'>;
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
    };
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
    factory: () => T,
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
      factory,
      scope,
      dependencies,
    });
    
    this.stats.providerCount++;
    
    if (this.config.enableDebug) {
      Logger.debug('inject', `Registered provider: ${key} (scope: ${scope})`);
    }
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

    // 检查 Provider 是否存在
    const provider = this.providers.get(key);
    if (!provider) {
      throw new InjectError(
        `Provider not found: ${key}`,
        InjectErrorCode.PROVIDER_NOT_FOUND,
        key
      );
    }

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
    this.asyncFactoryStack.push(key);
    let creationPromise: Promise<unknown>;
    try {
      if (this.config.profiler) {
        // profiler 计时：time 内同步调用工厂（计时覆盖工厂同步段）
        creationPromise = this.config.profiler.time(
          `resolveAsync:${key}`,
          'inject',
          () => provider.factory()
        ) as Promise<unknown>;
      } else {
        creationPromise = provider.factory();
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
    
    // 检查 Provider 是否存在
    const provider = this.providers.get(key);
    if (!provider) {
      throw new InjectError(
        `Provider not found: ${key}`,
        InjectErrorCode.PROVIDER_NOT_FOUND,
        key
      );
    }
    
    // 检查循环依赖
    if (this.config.enableCircularDependencyDetection && this.resolving.has(key)) {
      throw new InjectError(
        `Circular dependency detected: ${key}`,
        InjectErrorCode.CIRCULAR_DEPENDENCY,
        key
      );
    }
    
    // Singleton 作用域：返回缓存实例
    if (provider.scope === 'singleton') {
      if (this.instances.has(key)) {
        this.cacheHits++;
        this.updateCacheHitRate();
        
        if (this.config.enableDebug) {
          Logger.debug('inject', `Cache hit: ${key}`);
        }
        
        return this.instances.get(key) as T;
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
      let instance: unknown;
      if (this.config.profiler) {
        instance = this.config.profiler.time(`resolve:${key}`, 'inject', () => provider.factory());
      } else {
        instance = provider.factory();
      }
      
      // Singleton 作用域：缓存实例
      if (provider.scope === 'singleton') {
        this.instances.set(key, instance);
        this.stats.instanceCount++;
      }
      
      if (this.config.enableDebug) {
        Logger.debug('inject', `Resolved provider: ${key} (${Date.now() - startTime}ms)`);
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
   * 检查 Provider 是否已注册
   * 
   * @param key - Provider 的唯一标识符
   * @returns 是否已注册
   */
  has(key: string): boolean {
    return this.providers.has(key);
  }
  
  /**
   * 移除 Provider
   * 
   * @param key - Provider 的唯一标识符
   * @returns 是否移除成功
   */
  unregister(key: string): boolean {
    this.instances.delete(key);
    const removed = this.providers.delete(key);
    if (removed) {
      this.stats.providerCount--;
      this.stats.instanceCount = this.instances.size;
    }
    return removed;
  }
  
  /**
   * 清除容器
   */
  clear(): void {
    this.providers.clear();
    this.instances.clear();
    this.resolving.clear();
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