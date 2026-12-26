import type { PersistConfig } from './types';
import type {
  PersistPlugin,
  PluginEntry,
  PluginManagerConfig,
  PersistPluginContext,
  PersistPluginStage,
  PipelineResult,
} from './plugin-types';

/**
 * 持久化插件管理器
 *
 * 管理插件注册/注销/初始化生命周期，按阶段与优先级编排 persist/load 管道。
 * 与 Serializer（序列化）/PersistAdapter（存储）正交互补。
 *
 * @example
 * ```typescript
 * const manager = new PluginManager({ config: persistConfig });
 * manager.use(filterPlugin);
 * manager.use(encryptPlugin);
 *
 * // persist 管道：beforePersist → transformPersist →（底层序列化/存储）→ afterPersist
 * const result = await manager.runPersistPipeline(state);
 * // result.data = 过滤后的状态；result.stopped = 是否被短路
 *
 * // load 管道：beforeLoad → transformLoad → afterLoad
 * const loaded = await manager.runLoadPipeline(rawData);
 * ```
 */
export class PluginManager {
  private plugins: Map<string, PluginEntry> = new Map();
  private config: PersistConfig | undefined;
  private enabled: boolean;
  private initialized = false;

  constructor(config: PluginManagerConfig = {}) {
    this.config = config.config;
    this.enabled = config.enabled ?? true;

    // 初始插件注册
    if (config.plugins && config.plugins.length > 0) {
      for (const plugin of config.plugins) {
        this.use(plugin);
      }
    }
  }

  // ========== 注册管理 ==========

  /**
   * 注册插件（同名覆盖，保留原优先级）
   *
   * @param plugin - 插件实例
   * @returns 注销函数
   *
   * @example
   * ```typescript
   * const off = manager.use(filterPlugin);
   * // 后续注销
   * off();
   * ```
   */
  use(plugin: PersistPlugin): () => void {
    const existing = this.plugins.get(plugin.name);
    const entry: PluginEntry = {
      name: plugin.name,
      plugin,
      priority: existing ? existing.priority : (plugin.priority ?? 0), // 同名覆盖保留原优先级
      enabled: plugin.enabled ?? true,
      registeredAt: Date.now(),
      initialized: false,
      executedCount: 0,
    };

    if (existing) {
      // 同名覆盖：原位替换（保持排序稳定）
      const idx = this.sortedEntries().findIndex((e) => e.name === plugin.name);
      const sorted = this.sortedEntries();
      sorted[idx] = entry;
      // 重建 Map（按新排序）
      this.plugins.clear();
      for (const e of sorted) {
        this.plugins.set(e.name, e);
      }
    } else {
      this.plugins.set(plugin.name, entry);
    }

    // 初始化新插件（若管理器已初始化或插件自带 init）
    if (plugin.init && !entry.initialized) {
      this.initPlugin(entry);
    }

    return () => this.remove(plugin.name);
  }

  /**
   * 注销插件
   *
   * @param name - 插件名称
   * @returns 是否注销成功
   */
  remove(name: string): boolean {
    const entry = this.plugins.get(name);
    if (!entry) return false;

    // 调用 dispose 钩子（容错：抛错不影响注销）
    if (entry.plugin.dispose) {
      try {
        const result = entry.plugin.dispose();
        if (result instanceof Promise) {
          result.catch(() => {
            // dispose 异步失败：静默
          });
        }
      } catch {
        // dispose 同步抛错：静默
      }
    }

    this.plugins.delete(name);
    return true;
  }

  /**
   * 获取已注册插件列表（按执行顺序，只读副本）
   */
  getPlugins(): Array<{ name: string; priority: number; enabled: boolean; executedCount: number }> {
    return this.sortedEntries().map((e) => ({
      name: e.name,
      priority: e.priority,
      enabled: e.enabled,
      executedCount: e.executedCount,
    }));
  }

  /**
   * 检查插件是否已注册
   */
  has(name: string): boolean {
    return this.plugins.has(name);
  }

  /**
   * 启用/禁用单个插件
   */
  setEnabled(name: string, enabled: boolean): void {
    const entry = this.plugins.get(name);
    if (entry) {
      entry.enabled = enabled;
    }
  }

  /**
   * 清除所有插件（调用各自 dispose）
   */
  clear(): void {
    for (const name of Array.from(this.plugins.keys())) {
      this.remove(name);
    }
    this.initialized = false;
  }

  /**
   * 更新持久化配置（传递给插件 init/钩子）
   */
  setConfig(config: PersistConfig): void {
    this.config = config;
    // 重新初始化已注册插件（init 钩子接收新 config）
    for (const entry of this.plugins.values()) {
      entry.initialized = false;
      if (entry.plugin.init) {
        this.initPlugin(entry);
      }
    }
  }

  /**
   * 查找带指定扩展能力方法的插件（按优先级顺序，仅启用的插件）
   *
   * 供 Persistor 在序列化/反序列化阶段调用插件的扩展方法
   * （compressSerialized/encryptSerialized/decompressSerialized/decryptSerialized）。
   *
   * @param capability - 能力方法名
   * @returns 带该能力的插件列表（按优先级升序）
   *
   * @example
   * ```typescript
   * // Persistor 内部：查找加密插件
   * const encryptPlugins = manager.findByCapability('encryptSerialized');
   * for (const p of encryptPlugins) {
   *   serialized = await p.encryptSerialized!(serialized);
   * }
   * ```
   */
  findByCapability(
    capability: 'compressSerialized' | 'encryptSerialized' | 'decompressSerialized' | 'decryptSerialized'
  ): Array<Record<string, unknown> & { name: string; priority: number }> {
    const result: Array<Record<string, unknown> & { name: string; priority: number }> = [];
    for (const entry of this.sortedEntries()) {
      if (!entry.enabled) continue;
      const plugin = entry.plugin as unknown as Record<string, unknown>;
      if (typeof plugin[capability] === 'function') {
        result.push(plugin as Record<string, unknown> & { name: string; priority: number });
      }
    }
    return result;
  }

  /**
   * 是否启用插件管道
   */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * 启用/禁用整个插件管道
   */
  setPipelineEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  // ========== 管道执行 ==========

  /**
   * 执行 persist 管道
   *
   * 阶段顺序：beforePersist → transformPersist →（底层序列化/存储由调用方执行）→ afterPersist。
   * 任插件设置 ctx.stopped = true 则短路（跳过剩余插件，调用方应跳过底层操作）。
   *
   * @param data - 待持久化状态
   * @returns 管道结果（data 可能被转换，stopped 标记短路）
   *
   * @example
   * ```typescript
   * const result = await manager.runPersistPipeline(state);
   * if (!result.stopped) {
   *   await adapter.set(key, serialize(result.data));
   *   await manager.runAfterPersistPipeline(result);
   * }
   * ```
   */
  async runPersistPipeline(data: unknown): Promise<PipelineResult> {
    const startTime = Date.now();

    const ctx = this.buildContext('persist', 'beforePersist', data);

    // beforePersist 阶段
    await this.runStage('beforePersist', ctx);
    if (ctx.stopped) {
      return this.buildResult(ctx, startTime, undefined, true);
    }

    // transformPersist 阶段
    ctx.stage = 'transformPersist';
    await this.runStage('transformPersist', ctx);
    if (ctx.stopped) {
      return this.buildResult(ctx, startTime, undefined, true);
    }

    return this.buildResult(ctx, startTime, undefined, false);
  }

  /**
   * 执行 afterPersist 阶段（底层存储完成后的通知/清理）
   *
   * @param result - runPersistPipeline 的结果（含 serialized 供插件诊断）
   */
  async runAfterPersistPipeline(result: PipelineResult): Promise<void> {
    const ctx = this.buildContext('persist', 'afterPersist', result.data);
    ctx.serialized = result.serialized;
    await this.runStage('afterPersist', ctx);
  }

  /**
   * 执行 load 管道
   *
   * 阶段顺序：beforeLoad → transformLoad → afterLoad。
   * 任插件设置 ctx.stopped = true 则短路（调用方应返回 null/跳过还原）。
   *
   * @param rawData - 反序列化后的原始数据
   * @returns 管道结果（data 可能被转换/迁移）
   *
   * @example
   * ```typescript
   * const result = await manager.runLoadPipeline(rawState);
   * if (!result.stopped) {
   *   return result.data; // 还原完成
   * }
   * return null; // 被短路（如完整性校验失败）
   * ```
   */
  async runLoadPipeline(rawData: unknown): Promise<PipelineResult> {
    const startTime = Date.now();

    const ctx = this.buildContext('load', 'beforeLoad', rawData);

    // beforeLoad 阶段
    await this.runStage('beforeLoad', ctx);
    if (ctx.stopped) {
      return this.buildResult(ctx, startTime, undefined, true);
    }

    // transformLoad 阶段
    ctx.stage = 'transformLoad';
    await this.runStage('transformLoad', ctx);
    if (ctx.stopped) {
      return this.buildResult(ctx, startTime, undefined, true);
    }

    // afterLoad 阶段（版本迁移/状态还原）
    ctx.stage = 'afterLoad';
    await this.runStage('afterLoad', ctx);

    return this.buildResult(ctx, startTime, undefined, ctx.stopped);
  }

  /**
   * 初始化所有插件（调用 init 钩子；幂等）
   *
   * 通常在首次管道执行前由调用方触发，或构造时若有初始插件自动触发。
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    for (const entry of this.sortedEntries()) {
      if (!entry.initialized && entry.plugin.init) {
        await this.initPlugin(entry);
      }
    }
    this.initialized = true;
  }

  // ========== 内部实现 ==========

  /**
   * 按优先级升序排序的插件条目（稳定：同优先级保持注册顺序）
   */
  private sortedEntries(): PluginEntry[] {
    return Array.from(this.plugins.values()).sort((a, b) => a.priority - b.priority);
  }

  /**
   * 初始化单个插件（init 钩子，容错）
   */
  private async initPlugin(entry: PluginEntry): Promise<void> {
    if (!entry.plugin.init || entry.initialized) return;
    try {
      const result = entry.plugin.init(this.config ?? ({} as PersistConfig));
      if (result instanceof Promise) {
        await result;
      }
      entry.initialized = true;
    } catch {
      // init 抛错：静默，插件仍参与管道（钩子各自容错）
      entry.initialized = true; // 标记已尝试，避免重复 init
    }
  }

  /**
   * 构建管道上下文
   */
  private buildContext(
    operation: 'persist' | 'load' | 'clear',
    stage: PersistPluginStage,
    data: unknown
  ): PersistPluginContext {
    return {
      operation,
      key: this.config?.key ?? '',
      data,
      config: this.config ?? ({} as PersistConfig),
      stopped: false,
      appliedPlugins: [],
      stage,
      timestamp: Date.now(),
    };
  }

  /**
   * 执行单个阶段的所有插件（按优先级，带错误保护与短路）
   *
   * 错误策略：插件钩子抛错 → 记录并短路（ctx.stopped = true），
   * 防止半转换状态扩散（与 oh-bridge 中间件错误策略一致）。
   */
  private async runStage(stage: PersistPluginStage, ctx: PersistPluginContext): Promise<void> {
    if (!this.enabled) return; // 管道禁用：快速路径

    // 快照插件列表（阶段执行期间的注册/注销不影响本次）
    const snapshot = this.sortedEntries();

    for (const entry of snapshot) {
      if (ctx.stopped) break; // 短路：跳过剩余插件
      if (!entry.enabled) continue; // 禁用的插件跳过

      // 获取当前阶段的钩子（未实现的阶段自动跳过）
      const hook = this.getStageHook(entry.plugin, stage);
      if (!hook) continue;

      try {
        // 异步钩子暂停管道直至 resolve（保证顺序语义）
        await hook(ctx);
        ctx.appliedPlugins.push(entry.name);
        entry.executedCount++;
      } catch {
        // 钩子抛错：短路（防半转换状态扩散）
        ctx.stopped = true;
      }
    }
  }

  /**
   * 获取指定阶段的钩子函数
   */
  private getStageHook(
    plugin: PersistPlugin,
    stage: PersistPluginStage
  ): ((ctx: PersistPluginContext) => void | Promise<void>) | undefined {
    switch (stage) {
      case 'beforePersist':
        return plugin.beforePersist;
      case 'transformPersist':
        return plugin.transformPersist;
      case 'afterPersist':
        return plugin.afterPersist;
      case 'beforeLoad':
        return plugin.beforeLoad;
      case 'transformLoad':
        return plugin.transformLoad;
      case 'afterLoad':
        return plugin.afterLoad;
      default:
        return undefined;
    }
  }

  /**
   * 构建管道结果
   */
  private buildResult(
    ctx: PersistPluginContext,
    startTime: number,
    serialized: string | Uint8Array | undefined,
    stopped: boolean
  ): PipelineResult {
    return {
      data: ctx.data,
      serialized,
      stopped,
      appliedPlugins: [...ctx.appliedPlugins],
      duration: Date.now() - startTime,
    };
  }
}

/**
 * 创建插件管理器
 *
 * @param config - 管理器配置
 * @returns PluginManager 实例
 *
 * @example
 * ```typescript
 * const manager = createPluginManager({
 *   config: { adapter: 'preferences', key: 'user_store' },
 *   plugins: [filterPlugin, encryptPlugin],
 * });
 * ```
 */
export function createPluginManager(config: PluginManagerConfig = {}): PluginManager {
  return new PluginManager(config);
}