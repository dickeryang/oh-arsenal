import type { PersistAdapter } from './types';
import { PersistError, PersistErrorCode } from './types';

/**
 * Preferences 适配器
 * 
 * 注意：这是一个简化实现，实际需要 OpenHarmony 的 preferences API
 */
export class PreferencesAdapter implements PersistAdapter {
  private storage: Map<string, string | Uint8Array> = new Map();
  
  /**
   * 存储数据
   */
  async set(key: string, value: string | Uint8Array): Promise<void> {
    try {
      // 简化实现：使用内存 Map
      // 实际实现应该使用 @ohos.data.preferences
      this.storage.set(key, value);
    } catch (error) {
      throw new PersistError(
        `Preferences set failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.PERSIST_FAILED,
        key
      );
    }
  }
  
  /**
   * 读取数据
   */
  async get(key: string): Promise<string | Uint8Array | null> {
    try {
      // 简化实现：从内存 Map 读取
      // 实际实现应该使用 @ohos.data.preferences
      return this.storage.get(key) ?? null;
    } catch (error) {
      throw new PersistError(
        `Preferences get failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.LOAD_FAILED,
        key
      );
    }
  }
  
  /**
   * 删除数据
   */
  async delete(key: string): Promise<void> {
    try {
      this.storage.delete(key);
    } catch (error) {
      throw new PersistError(
        `Preferences delete failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.CLEAR_FAILED,
        key
      );
    }
  }
  
  /**
   * 检查键是否存在
   */
  async has(key: string): Promise<boolean> {
    return this.storage.has(key);
  }
  
  /**
   * 清除所有数据
   */
  async clear(): Promise<void> {
    try {
      this.storage.clear();
    } catch (error) {
      throw new PersistError(
        `Preferences clear failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.CLEAR_FAILED
      );
    }
  }
}

/**
 * RelationalStore 适配器
 * 
 * 注意：这是一个简化实现，实际需要 OpenHarmony 的 relationalStore API
 */
export class RelationalStoreAdapter implements PersistAdapter {
  private tableName: string;
  private storage: Map<string, string | Uint8Array> = new Map();
  
  constructor(tableName: string = 'persist_store') {
    this.tableName = tableName;
  }
  
  /**
   * 存储数据
   */
  async set(key: string, value: string | Uint8Array): Promise<void> {
    try {
      // 简化实现：使用内存 Map
      // 实际实现应该使用 @ohos.data.relationalStore
      this.storage.set(key, value);
    } catch (error) {
      throw new PersistError(
        `RelationalStore set failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.PERSIST_FAILED,
        key
      );
    }
  }
  
  /**
   * 读取数据
   */
  async get(key: string): Promise<string | Uint8Array | null> {
    try {
      // 简化实现：从内存 Map 读取
      // 实际实现应该使用 @ohos.data.relationalStore
      return this.storage.get(key) ?? null;
    } catch (error) {
      throw new PersistError(
        `RelationalStore get failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.LOAD_FAILED,
        key
      );
    }
  }
  
  /**
   * 删除数据
   */
  async delete(key: string): Promise<void> {
    try {
      this.storage.delete(key);
    } catch (error) {
      throw new PersistError(
        `RelationalStore delete failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.CLEAR_FAILED,
        key
      );
    }
  }
  
  /**
   * 检查键是否存在
   */
  async has(key: string): Promise<boolean> {
    return this.storage.has(key);
  }
  
  /**
   * 清除所有数据
   */
  async clear(): Promise<void> {
    try {
      // 简化实现：删除表中所有数据
      // 实际实现应该使用 @ohos.data.relationalStore
      this.storage.clear();
    } catch (error) {
      throw new PersistError(
        `RelationalStore clear failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.CLEAR_FAILED
      );
    }
  }
  
  /**
   * 获取表名
   */
  getTableName(): string {
    return this.tableName;
  }
}

/**
 * File 适配器
 * 
 * 注意：这是一个简化实现，实际需要 OpenHarmony 的 file IO API
 */
export class FileAdapter implements PersistAdapter {
  private basePath: string;
  private storage: Map<string, string | Uint8Array> = new Map();
  
  constructor(basePath: string = '/data/storage/el2/base/files/') {
    this.basePath = basePath;
  }
  
  /**
   * 存储数据到文件
   */
  async set(key: string, value: string | Uint8Array): Promise<void> {
    try {
      // 简化实现：使用内存 Map
      // 实际实现应该使用 @ohos.file.fs
      const filePath = this.getFilePath(key);
      this.storage.set(filePath, value);
    } catch (error) {
      throw new PersistError(
        `File set failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.PERSIST_FAILED,
        key
      );
    }
  }
  
  /**
   * 从文件读取数据
   */
  async get(key: string): Promise<string | Uint8Array | null> {
    try {
      // 简化实现：从内存 Map 读取
      // 实际实现应该使用 @ohos.file.fs
      const filePath = this.getFilePath(key);
      return this.storage.get(filePath) ?? null;
    } catch (error) {
      throw new PersistError(
        `File get failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.LOAD_FAILED,
        key
      );
    }
  }
  
  /**
   * 删除文件
   */
  async delete(key: string): Promise<void> {
    try {
      const filePath = this.getFilePath(key);
      this.storage.delete(filePath);
    } catch (error) {
      throw new PersistError(
        `File delete failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.CLEAR_FAILED,
        key
      );
    }
  }
  
  /**
   * 检查文件是否存在
   */
  async has(key: string): Promise<boolean> {
    const filePath = this.getFilePath(key);
    return this.storage.has(filePath);
  }
  
  /**
   * 清除所有文件
   */
  async clear(): Promise<void> {
    try {
      this.storage.clear();
    } catch (error) {
      throw new PersistError(
        `File clear failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.CLEAR_FAILED
      );
    }
  }
  
  /**
   * 获取文件路径
   */
  private getFilePath(key: string): string {
    return `${this.basePath}${key}.dat`;
  }
}

/**
 * 自定义适配器工厂
 */
export class AdapterFactory {
  private static adapters: Map<string, PersistAdapter> = new Map();
  
  /**
   * 注册适配器
   */
  static register(name: string, adapter: PersistAdapter): void {
    this.adapters.set(name, adapter);
  }
  
  /**
   * 获取适配器
   */
  static get(name: string): PersistAdapter {
    const adapter = this.adapters.get(name);
    if (!adapter) {
      throw new PersistError(
        `Adapter not found: ${name}`,
        PersistErrorCode.ADAPTER_NOT_FOUND,
        name
      );
    }
    return adapter;
  }
  
  /**
   * 清除所有适配器
   */
  static clear(): void {
    this.adapters.clear();
  }
}

/**
 * 创建持久化适配器
 * 
 * @param type - 适配器类型
 * @param config - 适配器配置
 * @returns 适配器实例
 */
export function createAdapter(type: 'preferences' | 'relationalStore' | 'file' | 'custom', config?: any): PersistAdapter {
  switch (type) {
    case 'preferences':
      return new PreferencesAdapter();
    case 'relationalStore':
      return new RelationalStoreAdapter(config?.tableName);
    case 'file':
      return new FileAdapter(config?.basePath);
    case 'custom':
      // 从工厂获取自定义适配器
      return AdapterFactory.get('custom');
    default:
      throw new PersistError(
        `Unknown adapter type: ${type}`,
        PersistErrorCode.ADAPTER_NOT_FOUND,
        type
      );
  }
}