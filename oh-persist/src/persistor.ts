import type { PersistConfig, PersistAdapter, Serializer, PersistStats, MigrationRecord } from './types';
import { PersistError, PersistErrorCode } from './types';
import { createSerializer } from './serializer';
import { createAdapter } from './adapter';
import { Logger } from '../../oh-core/src';

/**
 * Persistor 实现
 * 
 * 负责状态持久化、加载、版本迁移和策略管理
 */
export class Persistor {
  private config: Required<PersistConfig>;
  private adapter: PersistAdapter;
  private serializer: Serializer;
  private timer?: ReturnType<typeof setTimeout>;
  private lastSnapshot: any = null;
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
      compress: config.compress ?? false,
    };
    
    // 创建适配器和序列化器
    this.adapter = createAdapter(config.adapter);
    this.serializer = createSerializer(config.serializer ?? 'json');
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
      // 过滤状态（pick/omit）
      const filteredState = this.filterState(state);
      
      // 保存时不执行版本迁移：原样存储，迁移延迟到 load() 读取时执行，
      // 这样旧版本数据可以保留到读取时再升级，避免写入即失败
      
      // 序列化
      let serialized = this.serializer.serialize(filteredState);
      
      // 加密（如果需要）
      if (this.config.encrypt && this.config.encryptionKey) {
        serialized = await this.encrypt(serialized);
      }
      
      // 增量持久化（如果需要）
      if (this.config.strategy === 'incremental') {
        serialized = await this.incrementalPersist(serialized);
      }
      
      // 存储
      await this.adapter.set(this.config.key, serialized);
      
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
      // 读取数据
      let data = await this.adapter.get(this.config.key);
      
      if (!data) {
        return null;
      }
      
      // 解密（如果需要）
      if (this.config.encrypt && this.config.encryptionKey) {
        data = await this.decrypt(data);
      }
      
      // 反序列化
      let state = this.serializer.deserialize(data);
      
      // 版本迁移（如果需要）
      state = await this.migrateState(state);
      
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
      throw new PersistError(
        `Load failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.LOAD_FAILED,
        this.config.key
      );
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
    try {
      await this.adapter.delete(this.config.key);
      
      // 更新统计
      this.stats.clearCount++;
      this.lastSnapshot = null;
      
    } catch (error) {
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
    } catch (error) {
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
    // 简化实现：使用 base64 编码
    // 实际实现应该使用 AES 或其他加密算法
    try {
      const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
      return btoa(str);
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
    // 简化实现：使用 base64 解码
    // 实际实现应该使用 AES 或其他解密算法
    try {
      const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
      return atob(str);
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