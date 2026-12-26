/**
 * OH-Arsenal 持久化插件系统类型定义
 *
 * 插件 = 持久化管道阶段编排器：在 persist/load 生命周期的各阶段
 * 转换数据、注入元数据、拦截短路。与 Serializer（序列化）/
 * PersistAdapter（存储）正交互补——后两者是底层能力，插件是管道编排。
 *
 * @packageDocumentation
 */

import type { PersistConfig } from './types';

/**
 * 插件生命周期阶段
 *
 * persist 管道（写入方向，顺序执行）：
 *   beforePersist → transformPersist → [序列化] → [存储] → afterPersist
 *
 * load 管道（读取方向，逆序执行 transform，顺序执行 after）：
 *   [读取] → [反序列化] → beforeLoad → transformLoad → afterLoad
 */
export type PersistPluginStage =
  | 'beforePersist'   // 持久化前：可修改待持久化状态（如字段过滤）
  | 'transformPersist' // 转换阶段：序列化前的数据变换（如压缩前预处理）
  | 'afterPersist'    // 持久化后：写入完成的通知/清理（如清除临时文件）
  | 'beforeLoad'     // 加载前：读取前的准备（如校验存储完整性）
  | 'transformLoad'   // 转换阶段：反序列化后的数据变换（如解压还原）
  | 'afterLoad';     // 加载后：版本迁移/状态还原（如 migrate 钩子）

/**
 * 插件管道上下文（阶段间传递）
 *
 * 插件通过读取/修改 context 实现转换与拦截。
 */
export interface PersistPluginContext {
  /** 当前操作方向 */
  operation: 'persist' | 'load' | 'clear';
  /** 存储键名 */
  key: string;
  /** 待持久化/已加载的状态数据（插件可转换替换） */
  data: unknown;
  /** 序列化后的数据（仅 transformPersist/afterPersist 阶段有值） */
  serialized?: string | Uint8Array;
  /** 持久化配置快照（只读引用） */
  config: PersistConfig;
  /** 短路标志：true 时跳过本阶段后续插件与底层操作（默认 false） */
  stopped: boolean;
  /** 已执行的插件名称（诊断用，只读追加） */
  appliedPlugins: string[];
  /** 阶段名称 */
  stage: PersistPluginStage;
  /** 操作时间戳 */
  timestamp: number;
}

/**
 * 持久化插件接口
 *
 * 插件实现一个或多个阶段钩子；未实现的阶段自动跳过（零开销）。
 * 同阶段多插件按 priority 升序执行（数值越小越先）。
 *
 * @example
 * ```typescript
 * // 字段过滤插件：persist 前剔除敏感字段
 * const filterPlugin: PersistPlugin = {
 *   name: 'field-filter',
 *   priority: 10,
 *   beforePersist: (ctx) => {
 *     ctx.data = omit(ctx.data, ['token', 'password']);
 *   },
 * };
 * ```
 */
export interface PersistPlugin {
  /** 插件名称（唯一标识，重复注册覆盖） */
  name: string;
  /** 优先级（数值越小越先执行，默认 0） */
  priority?: number;
  /** 是否启用（默认 true） */
  enabled?: boolean;

  /** 持久化前钩子：可修改 ctx.data（如字段过滤、状态裁剪） */
  beforePersist?: (ctx: PersistPluginContext) => void | Promise<void>;
  /** 转换阶段钩子（序列化前）：可修改 ctx.data（如压缩前预处理） */
  transformPersist?: (ctx: PersistPluginContext) => void | Promise<void>;
  /** 持久化后钩子：写入完成的通知/清理（只读 ctx，不可转换） */
  afterPersist?: (ctx: PersistPluginContext) => void | Promise<void>;

  /** 加载前钩子：读取前的准备/校验（可短路 ctx.stopped） */
  beforeLoad?: (ctx: PersistPluginContext) => void | Promise<void>;
  /** 转换阶段钩子（反序列化后）：可修改 ctx.data（如解压还原） */
  transformLoad?: (ctx: PersistPluginContext) => void | Promise<void>;
  /** 加载后钩子：版本迁移/状态还原（可修改 ctx.data） */
  afterLoad?: (ctx: PersistPluginContext) => void | Promise<void>;

  /** 插件初始化（注册时调用一次；可访问 config） */
  init?: (config: PersistConfig) => void | Promise<void>;
  /** 插件销毁（注销/容器销毁时调用；清理资源） */
  dispose?: () => void | Promise<void>;
}

/**
 * 插件注册信息（内部）
 */
export interface PluginEntry {
  name: string;
  plugin: PersistPlugin;
  priority: number;
  enabled: boolean;
  /** 注册时间戳 */
  registeredAt: number;
  /** 是否已初始化（init 钩子已调用） */
  initialized: boolean;
  /** 累计执行次数（所有阶段合计，诊断用） */
  executedCount: number;
}

/**
 * 插件管理器配置
 */
export interface PluginManagerConfig {
  /** 初始插件列表（也可后续 use() 动态注册） */
  plugins?: PersistPlugin[];
  /** 持久化配置（传给插件 init 钩子） */
  config?: PersistConfig;
  /** 是否启用插件管道（默认 true；禁用时 persist/load 走原生路径） */
  enabled?: boolean;
}

/**
 * 管道执行结果
 */
export interface PipelineResult {
  /** 管道处理后的数据（可能被插件转换） */
  data: unknown;
  /** 序列化后的数据（persist 管道） */
  serialized?: string | Uint8Array;
  /** 是否被短路（stopped） */
  stopped: boolean;
  /** 已执行的插件名称 */
  appliedPlugins: string[];
  /** 管道耗时（毫秒） */
  duration: number;
}