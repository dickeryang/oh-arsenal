/**
 * OH-Arsenal 依赖注入模块
 * 
 * 提供编译期注解 + 运行期反射的依赖注入容器
 * 
 * @packageDocumentation
 * 
 * @example
 * ```typescript
 * import { Container } from '@oh-arsenal/inject';
 * 
 * const container = new Container();
 * container.register('database', () => new Database(), 'singleton');
 * const db = container.resolve<Database>('database');
 * ```
 */

// 导出核心类
export { Container } from './container';

// 导出工厂组合工具
export {
  decorateFactory,
  memoizeFactory,
  validateFactory,
  wrapFactoryErrors,
} from './factory-utils';

// 导出工厂工具类型
export type { FactoryFn, FactoryDecorator } from './factory-utils';

// 导出类型定义
export type {
  Provider,
  Scope,
  InjectionConfig,
  ResolveResult,
  ContainerStats,
  ConditionalProvider,
  InjectContainerRef,
  ModuleLoader,
  DynamicModuleConfig,
} from './types';

// 导出错误类型
export { InjectError, InjectErrorCode } from './types';

// 导出版本信息
export const VERSION = '0.1.0';