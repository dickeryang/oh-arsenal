/**
 * OH-Arsenal 状态管理模块
 * 
 * 提供响应式状态管理，支持依赖追踪和自动更新通知
 * 
 * @packageDocumentation
 * 
 * @example
 * ```typescript
 * import { defineStore } from '@oh-arsenal/state';
 * 
 * const counterStore = defineStore('counter', {
 *   state: () => ({ count: 0 }),
 *   actions: {
 *     increment() { this.state.count++ }
 *   }
 * });
 * ```
 */

// 导出核心类
export { StoreImpl, defineStore } from './store';
export { ReactiveState, createReactiveState } from './reactive';
export { HistoryManager } from './history';

// 导出类型定义
export type {
  StoreDefinition,
  Store,
  PersistConfig,
  UpdateOptions,
  SubscribeOptions,
  UnsubscribeFn,
  HistoryConfigShape,
  HistoryManagerLike,
} from './types';

// 导出历史类型
export type { HistoryConfig, HistoryEvent, HistoryEventType } from './history';

// 导出错误类型
export { StateError, StateErrorCode } from './types';

// 导出版本信息
export const VERSION = '0.1.0';