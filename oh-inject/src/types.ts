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
   */
  factory: () => any;
  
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