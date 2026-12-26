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