/**
 * OH-Arsenal 开发者工具模块
 *
 * 提供跨模块统一的注册表与快照聚合能力，供 DevTools 面板消费
 *
 * @packageDocumentation
 *
 * @example
 * ```typescript
 * import { DevTools } from '@oh-arsenal/devtools';
 *
 * // 注册 Store（oh-state）
 * DevTools.registerStore('counter', counterStore);
 *
 * // 注册 Container（oh-inject）
 * DevTools.registerContainer('main', container);
 *
 * // 获取聚合快照
 * const snap = DevTools.snapshot();
 * console.log(snap.modules.state); // StoreSnapshot[]
 *
 * // 订阅快照变化
 * const unsubscribe = DevTools.subscribe((s) => console.log(s.timestamp));
 * ```
 */

// 导出核心类
export { DevTools, DevToolsImpl } from './devtools';

// 导出鸭子类型接口（定义在 devtools.ts，供外部模块实现）
export type {
  StoreLike,
  ContainerLike,
  ChannelLike,
  EventBusLike,
  PersistorLike,
  ProfilerDataSource,
} from './devtools';

// 导出类型定义（定义在 types.ts）
export type {
  DevToolsModule,
  StoreSnapshot,
  ContainerSnapshot,
  ChannelSnapshot,
  EventBusSnapshot,
  PersistorSnapshot,
  ProfilerStatSnapshot,
  ProfilerAlertSnapshot,
  ProfilerSnapshotData,
  DevToolsSnapshot,
  SnapshotListener,
  DevToolsConfig,
  DevToolsRegistrar,
} from './types';

// 导出枚举/常量
export { VERSION } from './version';