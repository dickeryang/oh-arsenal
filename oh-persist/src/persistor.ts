import type { PersistConfig, PersistAdapter, Serializer, PersistStats, MigrationRecord } from './types';
import { PersistError, PersistErrorCode } from './types';
import { createSerializer } from './serializer';
import { createAdapter } from './adapter';
import { PluginManager } from './plugin-manager';
import { base64Cipher } from './builtin-plugins';
import { Logger } from '../../oh-core/src';

/**
 * Persistor 实现
 * 
 * 负责状态持久化、加载、版本迁移和策略管理
 */
export class Persistor {
  // profiler/onError/plugins/cipher 为可选注入（Required 仅约束原有配置字段），保留 undefined 语义
  private config: Required<Omit<PersistConfig, 'profiler' | 'onError' | 'plugins' | 'cipher'>> &
    Pick<PersistConfig, 'profiler' | 'onError' | 'plugins' | 'cipher'>;
  private adapter: PersistAdapter;
  private serializer: Serializer;
  private timer?: ReturnType<typeof setTimeout>;
  private lastSnapshot: any = null;
  // 插件管道管理器（配置 plugins 时启用；未配置时管道为空，persist/load 走原生路径）
  private pluginManager?: PluginManager;
  private stats: PersistStats = {
    persistCount: 0,
    loadCount: 0,
    clearCount: 0,
    avgPersistDuration: 0,
    avgLoadDuration: 0,
    storageSize: 0,
  };
  private migrationHistory: MigrationRecord[] = [];
  private totalPersistDuration: number = 0;
  private totalLoadDuration: number = 0;
  
  constructor(config: PersistConfig) {
    // 设置默认值
    this.config = {
      adapter: config.adapter,
      key: config.key,
      serializer: config.serializer ?? 'json',
      strategy: config.strategy ?? 'lazy',
      pick: config.pick ?? [],
      omit: config.omit ?? [],
      version: config.version ?? 1,
      migrate: config.migrate ?? ((state) => state),
      delay: config.delay ?? 500,
      encrypt: config.encrypt ?? false,
      encryptionKey: config.encryptionKey ?? '',
      cipher: config.cipher,
      compress: config.compress ?? false,
      profiler: config.profiler,
      onError: config.onError,
      plugins: config.plugins,
    };
    
    // 创建适配器和序列化器
    this.adapter = createAdapter(config.adapter);
    this.serializer = createSerializer(config.serializer ?? 'json');
    
    // 插件管道初始化（配置 plugins 时启用）
    if (config.plugins && config.plugins.length > 0) {
      this.pluginManager = new PluginManager({
        config: this.config,
        plugins: config.plugins,
      });
      // 异步初始化插件（init 钩子；容错：失败静默，插件仍参与管道）
      this.pluginManager.initialize().catch(() => {
        // init 失败：静默（钩子各自容错）
      });
    }
  }
  
  /**
   * 获取插件管理器实例（高级用法：动态注册/注销插件、查询执行统计）
   *
   * @returns PluginManager 实例；未配置 plugins 时返回 undefined
   *
   * @example
   * ```typescript
   * const manager = persistor.getPluginManager();
   * manager?.use(createFieldFilterPlugin({ omit: ['token'] })); // 动态追加插件
   * console.log(manager?.getPlugins()); // 插件列表与执行统计
   * ```
   */
  getPluginManager(): PluginManager | undefined {
    return this.pluginManager;
  }
  
  /**
   * 持久化状态
   * 
   * @param state - 要持久化的状态
   * @param immediate - 是否立即持久化（忽略延迟策略）
   */
  async persist(state: any, immediate: boolean = false): Promise<void> {
    const startTime = this.now();
    
    // 检查是否需要立即持久化
    if (!immediate && this.config.strategy === 'lazy') {
      this.scheduleDelayPersist(state);
      return;
    }
    
    // 清除之前的延迟定时器
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    
    try {
      // 插件管道（beforePersist + transformPersist 阶段）：插件可转换状态或短路写入
      let pipelineData: unknown = state;
      let pipelineStopped = false;
      if (this.pluginManager) {
        const pipelineResult = await this.pluginManager.runPersistPipeline(state);
        pipelineData = pipelineResult.data;
        pipelineStopped = pipelineResult.stopped;
        // 短路（如防抖插件拦截）：跳过本次写入，数据保留在内存
        if (pipelineStopped) {
          Logger.debug('persist', `Persist short-circuited by plugin: ${this.config.key}`);
          return;
        }
      }

      // 过滤状态（pick/omit；插件管道已转换的数据继续走内置过滤）
      const filteredState = this.filterState(pipelineData);
      
      // 保存时不执行版本迁移：原样存储，迁移延迟到 load() 读取时执行，
      // 这样旧版本数据可以保留到读取时再升级，避免写入即失败。
      
      // 序列化
      let serialized = this.serializer.serialize(filteredState);
      
      // 压缩插件（序列化后、加密前：压缩率更高；无插件时跳过）
      if (this.pluginManager) {
        const compressPlugins = this.pluginManager.findByCapability('compressSerialized');
        for (const plugin of compressPlugins) {
          const compressFn = plugin.compressSerialized as (data: string | Uint8Array) => Promise<string | Uint8Array> | string | Uint8Array;
          serialized = await compressFn(serialized);
        }
      }
      
      // 加密：encryptSerialized 插件优先于内置 encrypt（config.encrypt/cipher）；
      // 但仅配置非加密插件（脱敏/过滤/迁移）时不能跳过内置加密。
      const encryptPlugins = this.pluginManager?.findByCapability('encryptSerialized') ?? [];
      for (const plugin of encryptPlugins) {
        const encryptFn = plugin.encryptSerialized as (data: string | Uint8Array) => Promise<string | Uint8Array> | string | Uint8Array;
        serialized = await encryptFn(serialized);
      }
      if (encryptPlugins.length === 0 && this.config.encrypt && this.config.encryptionKey) {
        serialized = await this.encrypt(serialized);
      }
      
      // 增量持久化（如果需要）
      if (this.config.strategy === 'incremental') {
        serialized = await this.incrementalPersist(serialized);
      }
      
      // 存储（注入 profiler 时计时：operation 格式 persist:<key>）
      // 版本元数据伴生键（<key>:__meta__）：记录存储时版本，供 load() 判断是否需迁移。
      // 不污染用户状态数据；旧数据无元数据时按当前版本处理（向后兼容）。
      const writeOps: Array<() => Promise<void>> = [
        () => this.adapter.set(this.config.key, serialized),
        () => this.adapter.set(`${this.config.key}:__meta__`, String(this.config.version)),
      ];
      if (this.config.profiler) {
        await this.config.profiler.time(`persist:${this.config.key}`, 'persist', async () => {
          for (const op of writeOps) {
            await op();
          }
        });
      } else {
        for (const op of writeOps) {
          await op();
        }
      }
      
      // 插件管道 afterPersist 阶段（写入完成后的通知/清理；容错：失败不影响主流程）
      if (this.pluginManager) {
        await this.pluginManager.runAfterPersistPipeline({
          data: pipelineData,
          serialized,
          stopped: false,
          appliedPlugins: [],
          duration: this.now() - startTime,
        }).catch(() => {
          // afterPersist 失败：静默（写入已完成）
        });
      }
      
      // 更新统计
      const duration = this.now() - startTime;
      this.stats.persistCount++;
      this.totalPersistDuration += duration;
      this.stats.avgPersistDuration = this.totalPersistDuration / this.stats.persistCount;
      this.stats.storageSize = this.estimateStorageSize(serialized);
      
      // 保存快照（用于增量持久化）
      this.lastSnapshot = { ...filteredState };
      
    } catch (error) {
      // 透传内部 PersistError（如迁移失败），保留原始错误码
      if (error instanceof PersistError) {
        throw error;
      }
      // 适配器/序列化器意外错误：注入 onError 时上报（容错：上报失败不影响抛出）
      if (this.config.onError) {
        try {
          const reportError = error instanceof Error ? error : new Error(String(error));
          this.config.onError(reportError, 'persist', this.config.key);
        } catch {
          // 上报回调抛错：静默，不影响主流程
        }
      }
      throw new PersistError(
        `Persist failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.PERSIST_FAILED,
        this.config.key
      );
    }
  }
  
  /**
   * 加载状态
   */
  async load<T>(): Promise<T | null> {
    const startTime = this.now();
    
    try {
      // 读取版本元数据伴生键（判断是否需迁移；旧数据无元数据时返回 undefined）
      const metaKey = `${this.config.key}:__meta__`;
      const storedVersion = await this.readStoredVersion(metaKey);
      
      // 读取数据（注入 profiler 时计时：operation 格式 load:<key>）
      // adapter.get 返回 string | Uint8Array | null，保持类型推断（不收窄为 string）
      const readData = (): Promise<string | Uint8Array | null> => this.adapter.get(this.config.key);
      const data = this.config.profiler
        ? await this.config.profiler.time(`load:${this.config.key}`, 'persist', readData)
        : await readData();
      
      if (!data) {
        return null;
      }
      
      // 解密/解压：与 persist 对称——encryptSerialized 插件优先时跳过内置 decrypt；
      // 否则先内置 decrypt，再执行插件解密与解压。
      let currentData = data;
      const decryptPlugins = this.pluginManager?.findByCapability('decryptSerialized') ?? [];
      if (decryptPlugins.length === 0 && this.config.encrypt && this.config.encryptionKey) {
        currentData = await this.decrypt(currentData);
      }
      for (const plugin of decryptPlugins) {
        const decryptFn = plugin.decryptSerialized as (d: string | Uint8Array) => Promise<string | Uint8Array> | string | Uint8Array;
        currentData = await decryptFn(currentData);
      }
      const decompressPlugins = this.pluginManager?.findByCapability('decompressSerialized') ?? [];
      for (const plugin of decompressPlugins) {
        const decompressFn = plugin.decompressSerialized as (d: string | Uint8Array) => Promise<string | Uint8Array> | string | Uint8Array;
        currentData = await decompressFn(currentData);
      }
      
      // 反序列化
      let state = this.serializer.deserialize(currentData);
      
      // 版本迁移处理：
      // 1. 数据内显式 __version__（旧格式数据）：直接使用，迁移后剥离标记
      // 2. 伴生键元数据（新格式）：注入临时标记供 migrateState 判断，迁移后剥离
      // 3. 无版本信息：migrateState 回退当前版本，不触发迁移（向后兼容）
      const hasExplicitVersion = state !== null && typeof state === 'object' && state.__version__ !== undefined;
      if (!hasExplicitVersion && storedVersion !== undefined && state !== null && typeof state === 'object') {
        state.__version__ = storedVersion;
      }
      
      // 版本迁移：优先插件管道（afterLoad 阶段，如 createMigrationPlugin），否则内置 migrateState
      if (this.pluginManager) {
        const loadResult = await this.pluginManager.runLoadPipeline(state);
        if (loadResult.stopped) {
          // 插件短路（如完整性校验失败）：返回 null（不还原可能损坏的状态）
          return null;
        }
        state = loadResult.data;
        // 插件迁移后剥离内部版本标记（保持状态纯净，与内置迁移语义一致）
        if (!hasExplicitVersion && state !== null && typeof state === 'object' && state.__version__ !== undefined) {
          delete (state as Record<string, unknown>).__version__;
        }
      } else {
        // 内置版本迁移（无插件时）
        state = await this.migrateState(state);
        
        // 剥离内部版本标记：伴生键注入的标记不返回给用户（保持状态数据纯净）；
        // 显式携带的标记保留（旧格式数据兼容，用户可能依赖它）
        if (!hasExplicitVersion && state !== null && typeof state === 'object' && state.__version__ !== undefined) {
          delete state.__version__;
        }
      }
      
      // 迁移后同步更新伴生键元数据（版本已升级或首次写入）
      if (state !== null && typeof state === 'object') {
        const finalVersion = hasExplicitVersion && state.__version__ !== undefined
          ? state.__version__
          : this.config.version;
        await this.adapter.set(metaKey, String(finalVersion));
      }
      
      // 更新统计
      const duration = this.now() - startTime;
      this.stats.loadCount++;
      this.totalLoadDuration += duration;
      this.stats.avgLoadDuration = this.totalLoadDuration / this.stats.loadCount;
      
      // 保存快照
      this.lastSnapshot = { ...state };
      
      return state as T;
      
    } catch (error) {
      // 透传内部 PersistError（如迁移失败），保留原始错误码
      if (error instanceof PersistError) {
        throw error;
      }
      // 适配器/反序列化意外错误：注入 onError 时上报（容错：上报失败不影响抛出）
      if (this.config.onError) {
        try {
          const reportError = error instanceof Error ? error : new Error(String(error));
          this.config.onError(reportError, 'load', this.config.key);
        } catch {
          // 上报回调抛错：静默，不影响主流程
        }
      }
      throw new PersistError(
        `Load failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.LOAD_FAILED,
        this.config.key
      );
    }
  }
  
  /**
   * 读取存储的版本元数据（伴生键）
   *
   * 返回 undefined 表示无元数据（旧数据或首次写入前），
   * migrateState 将回退到当前配置版本（不触发迁移，向后兼容）。
   * 元数据读取失败不阻断主流程（静默回退）。
   */
  private async readStoredVersion(metaKey: string): Promise<number | undefined> {
    try {
      const meta = await this.adapter.get(metaKey);
      if (meta === null || meta === undefined) return undefined;
      const str = typeof meta === 'string' ? meta : new TextDecoder().decode(meta);
      const version = Number(str);
      return Number.isFinite(version) && version > 0 ? version : undefined;
    } catch {
      // 元数据读取失败：静默回退（视为无元数据）
      return undefined;
    }
  }
  
  /**
   * 高精度时间戳（毫秒，支持小数）
   * 
   * Date.now() 在操作过快时返回相同值导致 duration 为 0，
   * 优先使用 performance.now() 保证统计有效性。
   */
  private now(): number {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }
  
  /**
   * 清除持久化数据
   */
  async clear(): Promise<void> {
    // 取消尚未触发的延迟持久化，避免 clear 后旧数据重新落盘
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }

    try {
      const deleteAll = async (): Promise<void> => {
        await this.adapter.delete(this.config.key);
        // 同步清理版本元数据伴生键，避免后续读取触发过期版本迁移
        await this.adapter.delete(`${this.config.key}:__meta__`);
      };
      // 注入 profiler 时计时：operation 格式 clear:<key>
      if (this.config.profiler) {
        await this.config.profiler.time(`clear:${this.config.key}`, 'persist', deleteAll);
      } else {
        await deleteAll();
      }
      
      // 更新统计
      this.stats.clearCount++;
      this.lastSnapshot = null;
      
    } catch (error) {
      // 适配器意外错误：注入 onError 时上报（容错：上报失败不影响抛出）
      if (this.config.onError) {
        try {
          const reportError = error instanceof Error ? error : new Error(String(error));
          this.config.onError(reportError, 'clear', this.config.key);
        } catch {
          // 上报回调抛错：静默，不影响主流程
        }
      }
      throw new PersistError(
        `Clear failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.CLEAR_FAILED,
        this.config.key
      );
    }
  }
  
  /**
   * 检查是否存在持久化数据
   */
  async exists(): Promise<boolean> {
    try {
      return await this.adapter.has(this.config.key);
    } catch {
      return false;
    }
  }
  
  /**
   * 获取统计信息
   */
  getStats(): PersistStats {
    return { ...this.stats };
  }
  
  /**
   * 获取迁移历史
   */
  getMigrationHistory(): MigrationRecord[] {
    return [...this.migrationHistory];
  }
  
  /**
   * 调度延迟持久化
   */
  private scheduleDelayPersist(state: any): void {
    // 清除之前的定时器
    if (this.timer) {
      clearTimeout(this.timer);
    }
    
    // 设置新的定时器
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.persist(state, true).catch(error => {
        Logger.error('persist', 'Delayed persist failed:', error);
      });
    }, this.config.delay);
  }
  
  /**
   * 过滤状态（pick/omit）
   */
  private filterState(state: any): any {
    let filtered = { ...state };
    
    // pick: 只保留指定字段
    if (this.config.pick && this.config.pick.length > 0) {
      filtered = {};
      this.config.pick.forEach(key => {
        if (key in state) {
          filtered[key] = state[key];
        }
      });
    }
    
    // omit: 排除指定字段
    if (this.config.omit && this.config.omit.length > 0) {
      this.config.omit.forEach(key => {
        delete filtered[key];
      });
    }
    
    return filtered;
  }
  
  /**
   * 版本迁移
   */
  private async migrateState(state: any): Promise<any> {
    // 获取当前版本
    const currentVersion = state.__version__ ?? this.config.version;
    
    // 如果需要迁移
    if (currentVersion < this.config.version) {
      const fromVersion = currentVersion;
      let migratedState = state;
      
      try {
        // 执行迁移函数
        migratedState = this.config.migrate(state, fromVersion);
        
        // 更新版本号
        migratedState.__version__ = this.config.version;
        
        // 记录迁移历史
        this.migrationHistory.push({
          fromVersion,
          toVersion: this.config.version,
          timestamp: Date.now(),
          success: true,
        });
        
        return migratedState;
        
      } catch (error) {
        // 记录迁移失败
        this.migrationHistory.push({
          fromVersion,
          toVersion: this.config.version,
          timestamp: Date.now(),
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
        
        throw new PersistError(
          `Migration failed from v${fromVersion} to v${this.config.version}: ${error instanceof Error ? error.message : String(error)}`,
          PersistErrorCode.MIGRATION_FAILED,
          this.config.key
        );
      }
    }
    
    return state;
  }
  
  /**
   * 增量持久化
   */
  private async incrementalPersist(serialized: string | Uint8Array): Promise<string | Uint8Array> {
    if (!this.lastSnapshot) {
      return serialized;
    }
    
    // 简化实现：计算差异并只存储差异部分
    // 实际实现应该使用深度对比算法
    const currentStr = typeof serialized === 'string' ? serialized : new TextDecoder().decode(serialized);
    const lastStr = JSON.stringify(this.lastSnapshot);
    
    // 如果差异很小，直接返回完整数据
    if (currentStr.length - lastStr.length < 100) {
      return serialized;
    }
    
    // 否则返回完整数据（简化实现）
    // 实际实现应该只存储差异部分
    return serialized;
  }
  
  /**
   * 加密数据
   */
  private async encrypt(data: string | Uint8Array): Promise<string | Uint8Array> {
    // cipher 注入：config.cipher 优先（真实 AES/SM4 等），否则默认 base64Cipher（防肉眼读取，非真加密）
    const cipher = this.config.cipher ?? base64Cipher;
    try {
      return await cipher.encrypt(data, this.config.encryptionKey ?? '');
    } catch (error) {
      throw new PersistError(
        `Encryption failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.ENCRYPTION_FAILED,
        this.config.key
      );
    }
  }
  
  /**
   * 解密数据
   */
  private async decrypt(data: string | Uint8Array): Promise<string | Uint8Array> {
    // cipher 注入：config.cipher 优先（与 encrypt 对称），否则默认 base64Cipher
    const cipher = this.config.cipher ?? base64Cipher;
    try {
      return await cipher.decrypt(data, this.config.encryptionKey ?? '');
    } catch (error) {
      throw new PersistError(
        `Decryption failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.DECRYPTION_FAILED,
        this.config.key
      );
    }
  }
  
  /**
   * 估算存储大小
   */
  private estimateStorageSize(data: string | Uint8Array): number {
    if (typeof data === 'string') {
      return data.length;
    }
    return data.byteLength;
  }
}

/**
 * 创建 Persistor 实例
 * 
 * @param config - 持久化配置
 * @returns Persistor 实例
 * 
 * @example
 * ```typescript
 * const persistor = createPersistor({
 *   adapter: 'preferences',
 *   key: 'user_store',
 *   strategy: 'lazy',
 *   version: 2,
 *   migrate: (state, fromVersion) => {
 *     if (fromVersion === 1) {
 *       state.settings.theme = 'light';
 *     }
 *     return state;
 *   }
 * });
 * ```
 */
export function createPersistor(config: PersistConfig): Persistor {
  return new Persistor(config);
}