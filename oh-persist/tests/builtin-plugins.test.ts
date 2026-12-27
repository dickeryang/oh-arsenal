import {
  createFieldFilterPlugin,
  createMigrationPlugin,
  createDebouncePlugin,
  createEncryptPlugin,
  createCompressPlugin,
  base64Cipher,
} from '../src/builtin-plugins';
import { PluginManager } from '../src/plugin-manager';
import type { PersistPluginContext } from '../src/plugin-types';
import type { PersistConfig } from '../src/types';

/**
 * 构建测试用管道上下文
 */
function makeCtx(data: unknown, stage: PersistPluginContext['stage'] = 'beforePersist'): PersistPluginContext {
  return {
    operation: 'persist',
    key: 'test_store',
    data,
    config: { adapter: 'preferences', key: 'test_store' } as PersistConfig,
    stopped: false,
    appliedPlugins: [],
    stage,
    timestamp: Date.now(),
  };
}

/**
 * OH-Arsenal 内置持久化插件单元测试
 */
describe('builtin-plugins', () => {
  describe('createFieldFilterPlugin', () => {
    it('should omit listed fields in beforePersist', () => {
      const plugin = createFieldFilterPlugin({ omit: ['token', 'password'] });

      const ctx = makeCtx({ user: 'alice', token: 'secret', password: 'pwd', theme: 'dark' });
      plugin.beforePersist!(ctx);

      expect(ctx.data).toEqual({ user: 'alice', theme: 'dark' });
    });

    it('should keep only picked fields (preserve pick order)', () => {
      const plugin = createFieldFilterPlugin({ pick: ['theme', 'language'] });

      const ctx = makeCtx({ theme: 'dark', language: 'zh', secret: 'x' });
      plugin.beforePersist!(ctx);

      expect(ctx.data).toEqual({ theme: 'dark', language: 'zh' });
    });

    it('should throw when neither pick nor omit provided', () => {
      expect(() => createFieldFilterPlugin({})).toThrow();
    });

    it('should throw when both pick and omit provided (mutually exclusive)', () => {
      expect(() => createFieldFilterPlugin({ pick: ['a'], omit: ['b'] })).toThrow();
    });

    it('should pass through non-object data', () => {
      const plugin = createFieldFilterPlugin({ omit: ['x'] });

      const ctx = makeCtx('string-data');
      plugin.beforePersist!(ctx);

      expect(ctx.data).toBe('string-data'); // 非对象透传
    });

    it('should pass through null data', () => {
      const plugin = createFieldFilterPlugin({ omit: ['x'] });

      const ctx = makeCtx(null);
      plugin.beforePersist!(ctx);

      expect(ctx.data).toBeNull();
    });

    it('should support custom name and priority', () => {
      const plugin = createFieldFilterPlugin({ omit: ['x'], name: 'custom-filter', priority: 3 });

      expect(plugin.name).toBe('custom-filter');
      expect(plugin.priority).toBe(3);
    });

    it('should integrate into pipeline (end-to-end)', async () => {
      const manager = new PluginManager({ config: { adapter: 'preferences', key: 'k' } });
      manager.use(createFieldFilterPlugin({ omit: ['token'] }));

      const result = await manager.runPersistPipeline({ user: 'alice', token: 'secret' });

      expect(result.data).toEqual({ user: 'alice' });
      expect(result.appliedPlugins).toEqual(['field-filter']);
      manager.clear();
    });
  });

  describe('createMigrationPlugin', () => {
    it('should migrate when stored version < target', () => {
      const plugin = createMigrationPlugin({
        version: 2,
        migrate: (state, fromVersion) => {
          expect(fromVersion).toBe(1);
          return { ...state, settings: { theme: 'light' }, __version__: 2 };
        },
      });

      const ctx = makeCtx({ __version__: 1, user: 'alice' }, 'afterLoad');
      plugin.afterLoad!(ctx);

      expect(ctx.data).toEqual({ __version__: 2, user: 'alice', settings: { theme: 'light' } });
    });

    it('should skip migration when version already current', () => {
      const migrate = jest.fn((s) => s);
      const plugin = createMigrationPlugin({ version: 2, migrate });

      const ctx = makeCtx({ __version__: 2 }, 'afterLoad');
      plugin.afterLoad!(ctx);

      expect(migrate).not.toHaveBeenCalled();
      expect(ctx.data).toEqual({ __version__: 2 });
    });

    it('should skip migration when stored version > target (no downgrade)', () => {
      const migrate = jest.fn((s) => s);
      const plugin = createMigrationPlugin({ version: 2, migrate });

      const ctx = makeCtx({ __version__: 5 }, 'afterLoad');
      plugin.afterLoad!(ctx);

      expect(migrate).not.toHaveBeenCalled();
    });

    it('should pass through non-object data', () => {
      const plugin = createMigrationPlugin({ version: 2, migrate: (s) => s });

      const ctx = makeCtx('string-data', 'afterLoad');
      plugin.afterLoad!(ctx);

      expect(ctx.data).toBe('string-data');
    });

    it('should support custom name and priority (default 90, late)', () => {
      const plugin = createMigrationPlugin({ version: 2, migrate: (s) => s });

      expect(plugin.name).toBe('version-migration');
      expect(plugin.priority).toBe(90);
    });
  });

  describe('createDebouncePlugin', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should allow first write (no previous timestamp)', () => {
      const plugin = createDebouncePlugin({ minInterval: 500 });

      const ctx = makeCtx({ data: 1 });
      plugin.beforePersist!(ctx);

      expect(ctx.stopped).toBe(false); // 首次写入放行
    });

    it('should short-circuit write within minInterval', () => {
      const plugin = createDebouncePlugin({ minInterval: 500 });

      // 首次写入 + 记录时间戳
      const ctx1 = makeCtx({ data: 1 });
      plugin.beforePersist!(ctx1);
      plugin.afterPersist!({ ...ctx1, timestamp: Date.now() });

      // 立即第二次写入：距上次 < 500ms → 短路
      const ctx2 = makeCtx({ data: 2 });
      plugin.beforePersist!(ctx2);

      expect(ctx2.stopped).toBe(true);
    });

    it('should allow write after minInterval elapsed', () => {
      const plugin = createDebouncePlugin({ minInterval: 500 });

      const ctx1 = makeCtx({ data: 1 });
      plugin.beforePersist!(ctx1);
      plugin.afterPersist!({ ...ctx1, timestamp: Date.now() });

      // 推进时间超过 minInterval
      jest.advanceTimersByTime(600);

      const ctx2 = makeCtx({ data: 2 });
      plugin.beforePersist!(ctx2);

      expect(ctx2.stopped).toBe(false); // 窗口已过，放行
    });

    it('should expose shouldSkip query', () => {
      const plugin = createDebouncePlugin({ minInterval: 500 }) as ReturnType<typeof createDebouncePlugin>;

      expect(plugin.shouldSkip!()).toBe(false); // 初始未写入

      // 模拟写入
      plugin.markWritten!();
      expect(plugin.shouldSkip!()).toBe(true); // 写入后立即查询：应跳过

      jest.advanceTimersByTime(600);
      expect(plugin.shouldSkip!()).toBe(false); // 窗口过后：可写入
    });

    it('should support markWritten resetting the window', () => {
      const plugin = createDebouncePlugin({ minInterval: 500 }) as ReturnType<typeof createDebouncePlugin>;

      plugin.markWritten!();
      jest.advanceTimersByTime(400);
      expect(plugin.shouldSkip!()).toBe(true);

      plugin.markWritten!(); // 重置窗口
      jest.advanceTimersByTime(400);
      expect(plugin.shouldSkip!()).toBe(true); // 从重置点算 400 < 500

      jest.advanceTimersByTime(200);
      expect(plugin.shouldSkip!()).toBe(false); // 累计 600 > 500
    });

    it('should support custom name and priority (default 80)', () => {
      const plugin = createDebouncePlugin({});

      expect(plugin.name).toBe('write-debounce');
      expect(plugin.priority).toBe(80);
    });

    it('should integrate into pipeline (short-circuit skips persist)', async () => {
      const manager = new PluginManager({ config: { adapter: 'preferences', key: 'k' } });
      const debounce = createDebouncePlugin({ minInterval: 500 }) as ReturnType<typeof createDebouncePlugin>;
      manager.use(debounce);

      // 首次写入：放行 + afterPersist 记录时间戳
      const r1 = await manager.runPersistPipeline({ data: 1 });
      expect(r1.stopped).toBe(false);
      await manager.runAfterPersistPipeline({ ...r1, duration: 0 });

      // 立即二次写入：短路
      const r2 = await manager.runPersistPipeline({ data: 2 });
      expect(r2.stopped).toBe(true);

      manager.clear();
    });
  });

  describe('createEncryptPlugin', () => {
    it('should throw when key empty', () => {
      expect(() => createEncryptPlugin({ key: '' })).toThrow();
    });

    it('should encrypt/decrypt serialized data with default base64 cipher', async () => {
      const plugin = createEncryptPlugin({ key: 'secret' }) as ReturnType<typeof createEncryptPlugin>;
      const original = JSON.stringify({ user: 'alice' });

      const encrypted = await plugin.encryptSerialized!(original);
      expect(encrypted).not.toBe(original); // 已变换

      const decrypted = await plugin.decryptSerialized!(encrypted as string);
      expect(decrypted).toBe(original); // 可逆
    });

    it('should support custom cipher injection (real AES scenario)', async () => {
      // 模拟真实 AES cipher（简单异或演示可注入性）
      const xorCipher = {
        encrypt: (data: string | Uint8Array, key: string) => {
          const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
          return str.split('').map((c) => String.fromCharCode(c.charCodeAt(0) ^ key.charCodeAt(0))).join('');
        },
        decrypt: (data: string | Uint8Array, key: string) => {
          const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
          return str.split('').map((c) => String.fromCharCode(c.charCodeAt(0) ^ key.charCodeAt(0))).join('');
        },
      };

      const plugin = createEncryptPlugin({ key: 'K', cipher: xorCipher }) as ReturnType<typeof createEncryptPlugin>;
      const original = '{"a":1}';

      const encrypted = await plugin.encryptSerialized!(original);
      expect(encrypted).not.toBe(original);

      const decrypted = await plugin.decryptSerialized!(encrypted as string);
      expect(decrypted).toBe(original);
    });

    it('should support custom name and priority (default 70, after compress)', () => {
      const plugin = createEncryptPlugin({ key: 'k' });

      expect(plugin.name).toBe('encrypt');
      expect(plugin.priority).toBe(70); // 晚于压缩（60）：先压缩后加密
    });

    it('base64Cipher should be reversible', async () => {
      const original = '{"test":"data"}';

      // await 统一处理同步/异步返回（base64Cipher 实际同步返回 string）
      const encrypted = await base64Cipher.encrypt(original, 'unused-key');
      const decrypted = await base64Cipher.decrypt(encrypted, 'unused-key');

      expect(decrypted).toBe(original);
    });
  });

  describe('createCompressPlugin', () => {
    it('should skip compression below minThreshold', async () => {
      const compressSpy = jest.fn();
      const mockCompressor = {
        compress: async (data: string) => { compressSpy(data); return new Uint8Array([1, 2, 3]); },
        decompress: async (_data: string | Uint8Array) => 'decompressed',
      };

      const plugin = createCompressPlugin({ compressor: mockCompressor, minThreshold: 100 }) as ReturnType<typeof createCompressPlugin>;
      const small = 'x'.repeat(50); // < 100 阈值

      const result = await plugin.compressSerialized!(small);

      expect(result).toBe(small); // 阈值以下不压缩
      expect(compressSpy).not.toHaveBeenCalled();
    });

    it('should compress data above minThreshold', async () => {
      const mockCompressor = {
        compress: async (data: string) => new TextEncoder().encode(`compressed:${data.length}`),
        decompress: async (data: string | Uint8Array) => {
          const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
          return str.replace('compressed:', '');
        },
      };

      const plugin = createCompressPlugin({ compressor: mockCompressor, minThreshold: 10 }) as ReturnType<typeof createCompressPlugin>;
      const large = 'y'.repeat(100);

      const compressed = await plugin.compressSerialized!(large);
      expect(compressed).toBeInstanceOf(Uint8Array);

      // mock decompress 返回字符串 '100'（解码 Uint8Array 后去前缀），直接断言字符串
      const decompressed = await plugin.decompressSerialized!(compressed);
      expect(decompressed).toBe('100');
    });

    it('should degrade gracefully when compressor fails', async () => {
      const failingCompressor = {
        compress: async () => { throw new Error('compress unsupported'); },
        decompress: async () => { throw new Error('decompress unsupported'); },
      };

      const plugin = createCompressPlugin({ compressor: failingCompressor, minThreshold: 1 }) as ReturnType<typeof createCompressPlugin>;
      const data = 'z'.repeat(50);

      // 压缩失败：降级为不压缩（数据完整性优先）
      const result = await plugin.compressSerialized!(data);
      expect(result).toBe(data);

      // 解压失败：透传原文
      const decompressed = await plugin.decompressSerialized!(data);
      expect(decompressed).toBe(data);
    });

    it('should support custom name and priority (default 60, before encrypt)', () => {
      const plugin = createCompressPlugin({});

      expect(plugin.name).toBe('compress');
      expect(plugin.priority).toBe(60); // 早于加密（70）：先压缩后加密
    });
  });

  describe('插件组合（端到端管道）', () => {
    it('should chain filter → compress → encrypt in priority order', async () => {
      const manager = new PluginManager({ config: { adapter: 'preferences', key: 'k' } });

      // 按优先级注册：compress(60) → encrypt(70) → filter(10 最早)
      manager.use(createFieldFilterPlugin({ omit: ['token'], priority: 10 }));
      // 无损压缩 mock（字节级恒等变换）：验证管道链路与往返还原，而非压缩算法本身
      const compressPlugin = createCompressPlugin({
        compressor: {
          compress: async (data: string) => new TextEncoder().encode(data),
          decompress: async (data: string | Uint8Array) =>
            typeof data === 'string' ? data : new TextDecoder().decode(data),
        },
        minThreshold: 1,
      }) as ReturnType<typeof createCompressPlugin>;
      manager.use(compressPlugin);
      const encryptPlugin = createEncryptPlugin({ key: 'K' }) as ReturnType<typeof createEncryptPlugin>;
      manager.use(encryptPlugin);

      // persist 管道：filter 转换状态
      const pipeResult = await manager.runPersistPipeline({ user: 'alice', token: 'secret' });
      expect(pipeResult.data).toEqual({ user: 'alice' });

      // 模拟 Persistor 序列化后调用压缩/加密能力
      let serialized: string | Uint8Array = JSON.stringify(pipeResult.data);
      const compressors = manager.findByCapability('compressSerialized');
      for (const p of compressors) {
        serialized = await (p.compressSerialized as (d: string | Uint8Array) => Promise<string | Uint8Array>)(serialized);
      }
      const encryptors = manager.findByCapability('encryptSerialized');
      for (const p of encryptors) {
        serialized = await (p.encryptSerialized as (d: string | Uint8Array) => Promise<string | Uint8Array>)(serialized);
      }
      expect(serialized).not.toContain('alice'); // 已加密（base64 编码后不含明文）

      // load 管道：解密 → 解压 → 还原
      let current: string | Uint8Array = serialized;
      const decryptors = manager.findByCapability('decryptSerialized');
      for (const p of decryptors) {
        current = await (p.decryptSerialized as (d: string | Uint8Array) => Promise<string | Uint8Array>)(current);
      }
      const decompressors = manager.findByCapability('decompressSerialized');
      for (const p of decompressors) {
        current = await (p.decompressSerialized as (d: string | Uint8Array) => Promise<string | Uint8Array>)(current);
      }
      // 解密+解压后还原为序列化字符串（含 'alice'）；String() 兼容 string|Uint8Array 类型
      expect(String(current)).toContain('alice'); // 还原成功

      manager.clear();
    });

    it('should respect priority ordering in combined pipeline', () => {
      const manager = new PluginManager({ config: { adapter: 'preferences', key: 'k' } });

      manager.use(createFieldFilterPlugin({ omit: ['x'], priority: 10 }));
      manager.use(createCompressPlugin({ minThreshold: 1, priority: 60 }));
      manager.use(createEncryptPlugin({ key: 'K', priority: 70 }));
      manager.use(createMigrationPlugin({ version: 2, migrate: (s) => s, priority: 90 }));

      const names = manager.getPlugins().map((p) => p.name);
      // beforePersist 阶段执行顺序：filter(10) → compress(60) → encrypt(70) → migration(90)
      // （migration 仅 afterLoad，但排序含全部插件）
      expect(names).toEqual(['field-filter', 'compress', 'encrypt', 'version-migration']);

      manager.clear();
    });
  });
});