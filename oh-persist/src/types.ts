/**
 * OH-Arsenal 持久化类型定义
 * 
 * @packageDocumentation
 */

/**
 * 持久化适配器类型
 */
export type PersistAdapterType = 'preferences' | 'relationalStore' | 'file' | 'custom';

/**
 * 序列化器类型
 */
export type SerializerType = 'json' | 'messagepack' | 'custom';

/**
 * 持久化策略
 */
export type PersistStrategy = 'immediate' | 'lazy' | 'incremental';

/**
 * 加密 cipher 接口（结构等价于 builtin-plugins 的 PersistCipher）
 *
 * 内联定义避免 types.ts ↔ builtin-plugins.ts 循环导入；两接口结构一致可互换。
 * 注入 PersistConfig.cipher 后内置 encrypt/decrypt 使用此 cipher（而非默认 base64）。
 */
export interface StateCipher {
  /** 加密（输入序列化数据，输出加密数据） */
  encrypt: (data: string | Uint8Array, key: string) => string | Uint8Array | Promise<string | Uint8Array>;
  /** 解密（输入加密数据，输出原始序列化数据） */
  decrypt: (data: string | Uint8Array, key: string) => string | Uint8Array | Promise<string | Uint8Array>;
}

/**
 * 持久化配置
 */
export interface PersistConfig {
  /**
   * 适配器类型
   */
  adapter: PersistAdapterType;
  
  /**
   * 存储键名
   */
  key: string;
  
  /**
   * 序列化器类型
   * @default 'json'
   */
  serializer?: SerializerType;
  
  /**
   * 持久化策略
   * @default 'lazy'
   */
  strategy?: PersistStrategy;
  
  /**
   * 只持久化部分字段
   */
  pick?: string[];
  
  /**
   * 排除的字段
   */
  omit?: string[];
  
  /**
   * 版本号（用于迁移）
   */
  version?: number;
  
  /**
   * 版本迁移函数
   */
  migrate?: (state: any, fromVersion: number) => any;
  
  /**
   * 延迟持久化的延迟时间（毫秒）
   * @default 500
   */
  delay?: number;
  
  /**
   * 是否加密
   * @default false
   */
  encrypt?: boolean;
  
  /**
   * 加密密钥（如果 encrypt 为 true）
   */
  encryptionKey?: string;

  /**
   * 加密 cipher（可选，结构等价于 builtin-plugins 的 PersistCipher）
   *
   * 注入后内置 encrypt/decrypt 使用此 cipher（而非默认 base64 混淆）。
   * 生产环境注入真实 AES/SM4 等算法；不注入时用 base64Cipher（防肉眼读取，非真加密）。
   *
   * 优先级：encrypt 插件（findByCapability）> config.cipher > 内置 base64。
   *
   * @example
   * ```typescript
   * const aesCipher: StateCipher = {
   *   encrypt: async (data, key) => myAesEncrypt(data, key),
   *   decrypt: async (data, key) => myAesDecrypt(data, key),
   * };
   * createPersistor({ encrypt: true, encryptionKey: 'k', cipher: aesCipher });
   * ```
   */
  cipher?: StateCipher;
  
  /**
   * 压缩（如果序列化器支持）
   * @default false
   */
  compress?: boolean;

  /**
   * 性能计时源（鸭子类型，避免循环依赖 oh-core 具体类）
   *
   * 注入后 persist/load 耗时自动记录（典型用法：传入 oh-core Profiler 单例）。
   * 不注入时行为与 v0.1.x 完全一致（零开销）。
   */
  profiler?: {
    time<T>(operation: string, module: string, fn: () => T): T;
  };

  /**
   * 错误上报函数（鸭子类型）
   *
   * 注入后 persist/load 失败自动上报（典型用法：接入 oh-core ReporterCenter）。
   * PersistError（迁移失败等预期错误）不上报，仅上报适配器/序列化器意外错误。
   */
  onError?: (error: Error, operation: 'persist' | 'load' | 'clear', key: string) => void;

  /**
   * 持久化插件列表（可选）
   *
   * 配置后 Persistor 启用插件管道：persist/load 生命周期各阶段
   * 由插件转换数据/注入元数据/拦截短路。
   *
   * 管道编排（persist 方向）：
   *   beforePersist → transformPersist → [内置 filterState] → [序列化]
   *   → [压缩插件] → [加密插件] → [存储] → afterPersist
   *
   * 不配置时行为与 v0.2.x 完全一致（零开销，内置 filterState/encrypt 照常工作）。
   *
   * @example
   * ```typescript
   * import { createPluginManager, createFieldFilterPlugin } from '@oh-arsenal/persist';
   *
   * const persistor = createPersistor({
   *   adapter: 'preferences',
   *   key: 'user_store',
   *   plugins: [createFieldFilterPlugin({ omit: ['token'] })],
   * });
   * ```
   */
  plugins?: import('./plugin-types').PersistPlugin[];
}

/**
 * 序列化器接口
 */
export interface Serializer<T = any> {
  /**
   * 序列化对象
   */
  serialize(data: T): string | Uint8Array;
  
  /**
   * 反序列化数据
   */
  deserialize(data: string | Uint8Array): T;
  
  /**
   * 获取序列化格式名称
   */
  getFormat(): string;
}

/**
 * 持久化适配器接口
 */
export interface PersistAdapter {
  /**
   * 存储数据
   */
  set(key: string, value: string | Uint8Array): Promise<void>;
  
  /**
   * 读取数据
   */
  get(key: string): Promise<string | Uint8Array | null>;
  
  /**
   * 删除数据
   */
  delete(key: string): Promise<void>;
  
  /**
   * 检查键是否存在
   */
  has(key: string): Promise<boolean>;
  
  /**
   * 清除所有数据
   */
  clear(): Promise<void>;
}

/**
 * 持久化统计信息
 */
export interface PersistStats {
  /**
   * 总持久化次数
   */
  persistCount: number;
  
  /**
   * 总加载次数
   */
  loadCount: number;
  
  /**
   * 总清除次数
   */
  clearCount: number;
  
  /**
   * 平均持久化耗时（毫秒）
   */
  avgPersistDuration: number;
  
  /**
   * 平均加载耗时（毫秒）
   */
  avgLoadDuration: number;
  
  /**
   * 存储大小（字节）
   */
  storageSize: number;
}

/**
 * 版本迁移记录
 */
export interface MigrationRecord {
  /**
   * 源版本
   */
  fromVersion: number;
  
  /**
   * 目标版本
   */
  toVersion: number;
  
  /**
   * 迁移时间
   */
  timestamp: number;
  
  /**
   * 是否成功
   */
  success: boolean;
  
  /**
   * 错误信息（如果失败）
   */
  error?: string;
}

/**
 * 错误码枚举
 */
export enum PersistErrorCode {
  /**
   * 适配器未找到
   */
  ADAPTER_NOT_FOUND = 'ADAPTER_NOT_FOUND',
  
  /**
   * 序列化器未找到
   */
  SERIALIZER_NOT_FOUND = 'SERIALIZER_NOT_FOUND',
  
  /**
   * 持久化失败
   */
  PERSIST_FAILED = 'PERSIST_FAILED',
  
  /**
   * 加载失败
   */
  LOAD_FAILED = 'LOAD_FAILED',
  
  /**
   * 清除失败
   */
  CLEAR_FAILED = 'CLEAR_FAILED',
  
  /**
   * 迁移失败
   */
  MIGRATION_FAILED = 'MIGRATION_FAILED',
  
  /**
   * 加密失败
   */
  ENCRYPTION_FAILED = 'ENCRYPTION_FAILED',
  
  /**
   * 解密失败
   */
  DECRYPTION_FAILED = 'DECRYPTION_FAILED',
}

/**
 * 持久化错误
 */
export class PersistError extends Error {
  constructor(
    message: string,
    public code: PersistErrorCode,
    public key?: string
  ) {
    super(message);
    this.name = 'PersistError';
  }
}