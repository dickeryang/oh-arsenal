/**
 * OH-Arsenal 持久化模块
 * 
 * 提供状态持久化、加载、版本迁移和多种存储适配器
 * 
 * @packageDocumentation
 * 
 * @example
 * ```typescript
 * import { createPersistor } from '@oh-arsenal/persist';
 * 
 * // 创建持久化器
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
 * 
 * // 持久化状态
 * await persistor.persist({ token: 'abc123', settings: { theme: 'dark' } });
 * 
 * // 加载状态
 * const state = await persistor.load();
 * 
 * // 清除数据
 * await persistor.clear();
 * ```
 */

// 导出核心类
export { Persistor, createPersistor } from './persistor';

// 导出序列化器
export { JsonSerializer, MessagePackSerializer, SerializerFactory, createSerializer } from './serializer';

// 导出适配器
export { 
  PreferencesAdapter, 
  RelationalStoreAdapter, 
  FileAdapter,
  AdapterFactory,
  createAdapter 
} from './adapter';

// 导出插件系统
export { PluginManager, createPluginManager } from './plugin-manager';
export {
  createFieldFilterPlugin,
  createMigrationPlugin,
  createDebouncePlugin,
  createEncryptPlugin,
  createCompressPlugin,
  base64Cipher,
  gzipCompressor,
} from './builtin-plugins';

// 导出敏感数据保护插件
export { createSensitiveDataPlugin } from './sensitive-data-plugin';
export type {
  RedactionStrategy,
  SensitiveFieldRule,
  SensitiveDataPluginConfig,
} from './sensitive-data-plugin';

// 导出类型定义
export type {
  PersistAdapterType,
  SerializerType,
  PersistStrategy,
  PersistConfig,
  Serializer,
  PersistAdapter,
  PersistStats,
  MigrationRecord,
} from './types';

// 导出插件系统类型
export type {
  PersistPlugin,
  PersistPluginStage,
  PersistPluginContext,
  PluginEntry,
  PluginManagerConfig,
  PipelineResult,
} from './plugin-types';
// PersistCipher/PersistCompressor 定义在 builtin-plugins.ts
export type {
  PersistCipher,
  PersistCompressor,
} from './builtin-plugins';

// 导出错误类型
export { PersistError, PersistErrorCode } from './types';

// 导出版本信息
export const VERSION = '0.1.0';