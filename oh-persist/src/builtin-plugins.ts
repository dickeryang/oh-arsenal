import type { PersistPlugin, PersistPluginContext } from './plugin-types';

/**
 * 字段过滤插件
 *
 * persist 前按 pick/omit 规则裁剪状态字段（敏感数据剔除、体积优化）。
 * 与 PersistConfig.pick/omit 语义一致，但作为可插拔阶段存在——
 * 用户也可不用配置而直接用插件（更灵活的组合）。
 *
 * @example
 * ```typescript
 * // 剔除敏感字段
 * const plugin = createFieldFilterPlugin({ omit: ['token', 'password'] });
 * manager.use(plugin);
 *
 * // 或只保留指定字段
 * const plugin = createFieldFilterPlugin({ pick: ['theme', 'language'] });
 * ```
 */
export function createFieldFilterPlugin(rules: {
  pick?: string[];
  omit?: string[];
  /** 插件名称（默认 'field-filter'） */
  name?: string;
  /** 优先级（默认 10，较早执行——过滤应在转换前） */
  priority?: number;
}): PersistPlugin {
  const { pick, omit, name = 'field-filter', priority = 10 } = rules;

  if (!pick && !omit) {
    throw new Error('FieldFilterPlugin requires either "pick" or "omit" rules');
  }
  if (pick && omit) {
    throw new Error('FieldFilterPlugin: "pick" and "omit" are mutually exclusive');
  }

  return {
    name,
    priority,

    beforePersist: (ctx: PersistPluginContext) => {
      // 仅处理对象数据（非对象透传）
      if (ctx.data === null || typeof ctx.data !== 'object') return;

      const source = ctx.data as Record<string, unknown>;
      let result: Record<string, unknown>;

      if (pick) {
        // pick：只保留指定字段（保持 pick 顺序）
        result = {};
        for (const key of pick) {
          if (key in source) {
            result[key] = source[key];
          }
        }
      } else {
        // omit：排除指定字段
        result = { ...source };
        for (const key of omit!) {
          delete result[key];
        }
      }

      ctx.data = result;
    },
  };
}

/**
 * 版本迁移插件
 *
 * afterLoad 阶段执行版本迁移：检测存储版本 < 配置版本时调用 migrate 钩子。
 * 将 oh-persist 内置的 migrateState 逻辑插件化——用户可自由选择
 * 内置迁移或插件迁移（二选一，避免重复执行）。
 *
 * 版本来源优先级：数据内显式 __version__ > 伴生键元数据（由调用方注入 ctx.config）> 配置版本。
 *
 * @example
 * ```typescript
 * const plugin = createMigrationPlugin({
 *   version: 2,
 *   migrate: (state, fromVersion) => {
 *     if (fromVersion === 1) {
 *       state.settings = { theme: 'light' }; // v1→v2 补充字段
 *     }
 *     return state;
 *   },
 * });
 * manager.use(plugin);
 * ```
 */
export function createMigrationPlugin(config: {
  /** 目标版本 */
  version: number;
  /** 迁移函数（state, fromVersion）=> migratedState */
  migrate: (state: any, fromVersion: number) => any;
  /** 插件名称（默认 'version-migration'） */
  name?: string;
  /** 优先级（默认 90，较晚执行——迁移应在还原后） */
  priority?: number;
}): PersistPlugin {
  const { version, migrate, name = 'version-migration', priority = 90 } = config;

  return {
    name,
    priority,

    afterLoad: (ctx: PersistPluginContext) => {
      // 仅处理对象数据
      if (ctx.data === null || typeof ctx.data !== 'object') return;

      const state = ctx.data as Record<string, unknown>;
      const currentVersion = (state.__version__ as number) ?? version;

      // 无需迁移（版本相同或更高）
      if (currentVersion >= version) return;

      // 执行迁移
      const migrated = migrate(state, currentVersion);

      // 更新版本标记
      if (migrated !== null && typeof migrated === 'object') {
        (migrated as Record<string, unknown>).__version__ = version;
      }

      ctx.data = migrated;
    },
  };
}

/**
 * 加密算法接口（可注入真实实现）
 *
 * 默认实现为 base64 混淆（与 oh-persist 内置 encrypt/decrypt 行为一致）；
 * 生产环境应注入 AES 等真实加密实现：
 *
 * ```typescript
 * const aesCipher: PersistCipher = {
 *   encrypt: async (data) => myAesEncrypt(data, key),
 *   decrypt: async (data) => myAesDecrypt(data, key),
 * };
 * manager.use(createEncryptPlugin({ cipher: aesCipher, key: '...' }));
 * ```
 */
export interface PersistCipher {
  /** 加密（输入序列化数据，输出加密数据） */
  encrypt: (data: string | Uint8Array, key: string) => string | Uint8Array | Promise<string | Uint8Array>;
  /** 解密（输入加密数据，输出原始序列化数据） */
  decrypt: (data: string | Uint8Array, key: string) => string | Uint8Array | Promise<string | Uint8Array>;
}

/**
 * 默认 base64 混淆 cipher（与 Persistor 内置 encrypt/decrypt 行为一致）
 *
 * 注意：base64 是编码非加密，仅防肉眼直接读取；生产环境请注入真实 cipher。
 */
/** 二进制安全的 base64 编码（分块避免大数组展开导致栈溢出） */
function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** base64 → 原始字节（保留 0x80-0xFF，不做 UTF-8 解码） */
function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export const base64Cipher: PersistCipher = {
  encrypt: (data: string | Uint8Array): string => {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    return bytesToBase64(bytes);
  },
  decrypt: (data: string | Uint8Array): string => {
    const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
    return new TextDecoder().decode(base64ToBytes(str));
  },
};

/**
 * 加密插件
 *
 * beforePersist 阶段加密数据（transformPersist 之后、序列化前由调用方协调），
 * beforeLoad 阶段解密数据（反序列化前）。
 *
 * 加密作用于「序列化后」的数据更符合安全实践（明文不落管道），
 * 但插件管道在序列化前执行——因此本插件约定：
 * - persist：加密 ctx.data（调用方应在插件管道后序列化，或接受加密对象再序列化）
 * - load：解密 ctx 中的 serialized 字段（调用方传入原始存储数据）
 *
 * 典型用法（与 Persistor 集成时）：Persistor 在序列化后调用加密插件的
 * encryptSerialized 钩子（见 createEncryptPlugin 返回的扩展接口）。
 *
 * @example
 * ```typescript
 * // 默认 base64 混淆
 * const plugin = createEncryptPlugin({ key: 'my-secret' });
 *
 * // 注入真实 AES
 * const plugin = createEncryptPlugin({
 *   key: 'my-secret',
 *   cipher: { encrypt: aesEncrypt, decrypt: aesDecrypt },
 * });
 * ```
 */
export function createEncryptPlugin(config: {
  /** 加密密钥 */
  key: string;
  /** 加密算法（默认 base64Cipher 混淆；生产注入真实实现） */
  cipher?: PersistCipher;
  /** 插件名称（默认 'encrypt'） */
  name?: string;
  /** 优先级（默认 70，转换阶段较晚执行——加密应在过滤/压缩后） */
  priority?: number;
}): PersistPlugin & {
  /** 加密序列化后数据（Persistor 序列化后调用） */
  encryptSerialized?: (data: string | Uint8Array) => string | Uint8Array | Promise<string | Uint8Array>;
  /** 解密序列化后数据（Persistor 反序列化前调用） */
  decryptSerialized?: (data: string | Uint8Array) => string | Uint8Array | Promise<string | Uint8Array>;
} {
  const { key, cipher = base64Cipher, name = 'encrypt', priority = 70 } = config;

  if (!key) {
    throw new Error('EncryptPlugin requires a non-empty "key"');
  }

  return {
    name,
    priority,

    // persist 方向：加密序列化后数据（由 Persistor 在序列化后调用）
    encryptSerialized: (data: string | Uint8Array): string | Uint8Array | Promise<string | Uint8Array> => {
      return cipher.encrypt(data, key);
    },

    // load 方向：解密序列化后数据（由 Persistor 在反序列化前调用）
    decryptSerialized: (data: string | Uint8Array): string | Uint8Array | Promise<string | Uint8Array> => {
      return cipher.decrypt(data, key);
    },
  };
}

/**
 * 压缩算法接口（可注入真实实现）
 */
export interface PersistCompressor {
  /** 压缩（输入序列化数据字符串，输出压缩数据） */
  compress: (data: string) => string | Uint8Array | Promise<string | Uint8Array>;
  /** 解压（输入压缩数据，输出原始字符串） */
  decompress: (data: string | Uint8Array) => string | Promise<string>;
}

/**
 * 默认 gzip 压缩器（Web/Node 环境 CompressionStream API）
 *
 * 环境不支持时（如旧版 ArkTS 运行时）decompress/compress 抛错，
 * 调用方应捕获并降级为不压缩。生产环境推荐注入 zstd/lz4 等原生压缩。
 */
export const gzipCompressor: PersistCompressor = {
  // 输出 base64 ASCII 字符串而非原始 Uint8Array：与下游 base64Cipher/TextDecoder 组合时不丢失二进制字节
  compress: async (data: string): Promise<string> => {
    if (typeof CompressionStream === 'undefined') {
      throw new Error('CompressionStream not available in this environment');
    }
    const stream = new Response(data).body!.pipeThrough(new CompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    return bytesToBase64(new Uint8Array(buf));
  },
  decompress: async (data: string | Uint8Array): Promise<string> => {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('DecompressionStream not available in this environment');
    }
    let bytes: Uint8Array;
    if (typeof data === 'string') {
      try {
        bytes = base64ToBytes(data);
      } catch {
        // 兼容旧版直接以二进制字符串存储的数据
        bytes = new TextEncoder().encode(data);
      }
    } else {
      bytes = data;
    }
    const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).text();
  },
};

/**
 * 压缩插件
 *
 * transformPersist 阶段压缩序列化前数据（体积优化），
 * transformLoad 阶段解压还原。
 *
 * 与加密插件的顺序：压缩（priority 60）→ 加密（priority 70），
 * 即「先压缩后加密」（压缩率更高；加密后的数据不可压缩）。
 *
 * @example
 * ```typescript
 * // 默认 gzip（需环境支持 CompressionStream）
 * const plugin = createCompressPlugin();
 *
 * // 注入 zstd/lz4 原生压缩
 * const plugin = createCompressPlugin({
 *   compressor: { compress: zstdCompress, decompress: zstdDecompress },
 * });
 * ```
 */
export function createCompressPlugin(config: {
  /** 压缩算法（默认 gzipCompressor） */
  compressor?: PersistCompressor;
  /** 最小压缩阈值（字节，小于此值跳过压缩，默认 1024） */
  minThreshold?: number;
  /** 插件名称（默认 'compress'） */
  name?: string;
  /** 优先级（默认 60，早于加密——先压缩后加密） */
  priority?: number;
}): PersistPlugin & {
  /** 压缩序列化后数据（Persistor 序列化后、加密前调用） */
  compressSerialized?: (data: string | Uint8Array) => string | Uint8Array | Promise<string | Uint8Array>;
  /** 解压序列化后数据（Persistor 解密后、反序列化前调用） */
  decompressSerialized?: (data: string | Uint8Array) => string | Uint8Array | Promise<string | Uint8Array>;
} {
  const { compressor = gzipCompressor, minThreshold = 1024, name = 'compress', priority = 60 } = config;

  return {
    name,
    priority,

    compressSerialized: async (data: string | Uint8Array): Promise<string | Uint8Array> => {
      const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
      // 阈值检查：小数据压缩收益低（且可能负优化）
      if (str.length < minThreshold) {
        return data;
      }
      try {
        return await compressor.compress(str);
      } catch {
        // 压缩失败（环境不支持）：降级为不压缩（数据完整性优先）
        return data;
      }
    },

    decompressSerialized: async (data: string | Uint8Array): Promise<string | Uint8Array> => {
      try {
        return await compressor.decompress(data);
      } catch {
        // 解压失败：可能未压缩（阈值以下或旧数据），透传原文
        return data;
      }
    },
  };
}

/**
 * 防抖插件（写入节流）
 *
 * afterPersist 阶段记录最近写入时间戳，供调用方实现写入节流
 * （频繁持久化场景：滑动位置、输入草稿——避免 IO 风暴）。
 *
 * 注意：防抖的「延迟执行」语义由调用方（Persistor/Store）结合
 * strategy: 'lazy' 实现；本插件仅提供节流判定依据（shouldSkip 查询）。
 *
 * @example
 * ```typescript
 * const plugin = createDebouncePlugin({ minInterval: 500 });
 * manager.use(plugin);
 *
 * // 调用方查询是否应跳过本次写入
 * if (!plugin.shouldSkip?.()) {
 *   await adapter.set(key, data);
 * }
 * ```
 */
export function createDebouncePlugin(config: {
  /** 最小写入间隔（毫秒，默认 500） */
  minInterval?: number;
  /** 插件名称（默认 'write-debounce'） */
  name?: string;
  /** 优先级（默认 80） */
  priority?: number;
}): PersistPlugin & { shouldSkip?: () => boolean; markWritten?: () => void } {
  const { minInterval = 500, name = 'write-debounce', priority = 80 } = config;

  let lastWriteTime = 0;

  return {
    name,
    priority,

    beforePersist: (ctx: PersistPluginContext) => {
      // 节流判定：距上次写入不足 minInterval → 短路本次持久化
      const now = Date.now();
      if (lastWriteTime > 0 && now - lastWriteTime < minInterval) {
        ctx.stopped = true; // 短路：跳过本次写入（数据保留在内存，下次写入窗口恢复）
      }
    },

    afterPersist: (ctx: PersistPluginContext) => {
      // 记录写入时间戳（仅未短路时执行——afterPersist 只在写入成功后调用）
      lastWriteTime = ctx.timestamp;
    },

    /**
     * 查询是否应跳过本次写入（外部查询接口）
     */
    shouldSkip: (): boolean => {
      const now = Date.now();
      return lastWriteTime > 0 && now - lastWriteTime < minInterval;
    },

    /**
     * 手动标记已写入（重置节流窗口）
     */
    markWritten: (): void => {
      lastWriteTime = Date.now();
    },
  };
}