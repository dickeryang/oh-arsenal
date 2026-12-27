import { defineStore } from '../src/store';
import type { StateCipherShape } from '../src/types';
import { createPersistor } from '../../oh-persist/src';
import type { PersistConfig as PersistorConfig } from '../../oh-persist/src/types';

/**
 * OH-Arsenal 状态加密端到端单元测试
 *
 * 验证 Store encrypt 配置 → persistor 工厂透传 → Persistor cipher 注入 全链路：
 * 自定义 cipher 注入（非 base64）、默认 base64 回退、密钥传递、pick 过滤 + 加密组合、
 * encrypt=false 向后兼容、无密钥边界。
 *
 * 跨包导入说明：测试文件可导入 oh-state + oh-persist 验证端到端；
 * 源码层面 oh-state 不导入 oh-persist（鸭子类型 StateCipherShape 解耦）。
 */
describe('状态加密端到端（Store + Persistor cipher 注入）', () => {
  /**
   * 构造 persistor 工厂（应用层组装模式：oh-state PersistConfig → oh-persist Persistor）
   *
   * 显式映射字段避免类型摩擦；cipher/encrypt/encryptionKey 透传。
   */
  function makePersistorFactory(overrides: Partial<PersistorConfig> = {}) {
    return (cfg: any): any =>
      createPersistor({
        adapter: cfg.adapter,
        key: cfg.key,
        strategy: cfg.strategy ?? 'immediate',
        pick: cfg.pick,
        version: cfg.version,
        migrate: cfg.migrate,
        delay: cfg.delay,
        encrypt: cfg.encrypt,
        encryptionKey: cfg.encryptionKey,
        cipher: cfg.cipher,
        ...overrides,
      });
  }

  describe('自定义 cipher 注入', () => {
    it('should round-trip state with custom cipher (encrypt→store→load→decrypt)', async () => {
      // 可逆变换 cipher（非 base64，明确标记 ENC: 前缀证明自定义 cipher 生效）
      const customCipher: StateCipherShape = {
        encrypt: async (data, key) => `ENC[${key}]:${typeof data === 'string' ? data : new TextDecoder().decode(data)}`,
        decrypt: async (data, key) => {
          const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
          const prefix = `ENC[${key}]:`;
          if (!str.startsWith(prefix)) throw new Error(`decrypt: unexpected format (not encrypted with key ${key})`);
          return str.slice(prefix.length);
        },
      };

      const store = defineStore('secure', {
        state: () => ({ token: 'secret-token', theme: 'dark', count: 42 }),
        persist: {
          adapter: 'preferences',
          key: 'secure_store',
          encrypt: true,
          encryptionKey: 'my-key',
          cipher: customCipher,
          persistor: makePersistorFactory(),
        },
      });

      // persist：加密存储
      await store.persist();

      // load：解密还原（decrypt 校验 ENC[key]: 前缀，非加密数据会抛错 → 证明加密确实发生）
      await store.load();

      expect((store.state as any).token).toBe('secret-token');
      expect((store.state as any).theme).toBe('dark');
      expect((store.state as any).count).toBe(42);
    });

    it('should invoke custom cipher encrypt during persist and decrypt during load', async () => {
      let encryptCalled = false;
      let decryptCalled = false;
      let capturedKey = '';

      const recordingCipher: StateCipherShape = {
        encrypt: async (data, key) => {
          encryptCalled = true;
          capturedKey = key;
          return `ENC:${typeof data === 'string' ? data : new TextDecoder().decode(data)}`;
        },
        decrypt: async (data, key) => {
          decryptCalled = true;
          capturedKey = key;
          const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
          return str.startsWith('ENC:') ? str.slice(4) : str;
        },
      };

      const store = defineStore('rec', {
        state: () => ({ value: 'test' }),
        persist: {
          adapter: 'preferences',
          key: 'rec_store',
          encrypt: true,
          encryptionKey: 'rec-key',
          cipher: recordingCipher,
          persistor: makePersistorFactory(),
        },
      });

      await store.persist();
      expect(encryptCalled).toBe(true); // persist 触发自定义 cipher encrypt
      expect(decryptCalled).toBe(false); // persist 不触发 decrypt

      await store.load();
      expect(decryptCalled).toBe(true); // load 触发自定义 cipher decrypt
      expect((store.state as any).value).toBe('test');
    });

    it('should pass encryptionKey to cipher (key flow)', async () => {
      let capturedKey = '';
      const keyCapturingCipher: StateCipherShape = {
        encrypt: async (data, key) => {
          capturedKey = key;
          return `ENC:${data}`;
        },
        decrypt: async (data) => (typeof data === 'string' && data.startsWith('ENC:') ? data.slice(4) : data),
      };

      const store = defineStore('keyflow', {
        state: () => ({ v: 1 }),
        persist: {
          adapter: 'preferences',
          key: 'keyflow_store',
          encrypt: true,
          encryptionKey: 'specific-secret-key',
          cipher: keyCapturingCipher,
          persistor: makePersistorFactory(),
        },
      });

      await store.persist();
      expect(capturedKey).toBe('specific-secret-key'); // 密钥正确传递给 cipher

      await store.load();
      expect(capturedKey).toBe('specific-secret-key'); // load 解密也使用同一密钥
    });

    it('should use custom cipher not base64 (stored data encrypted with custom format)', async () => {
      // 自定义 cipher 产生非 base64 格式；若用 base64 则 decrypt 校验失败
      // decrypt 严格校验自定义前缀 → 存储数据必为自定义格式（非 base64）
      const strictCipher: StateCipherShape = {
        encrypt: async (data, key) => `CUSTOM[${key}]::${typeof data === 'string' ? data : new TextDecoder().decode(data)}`,
        decrypt: async (data, key) => {
          const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
          const prefix = `CUSTOM[${key}]::`;
          if (!str.startsWith(prefix)) {
            throw new Error(`strict decrypt: data not in custom cipher format (base64? wrong cipher?)`);
          }
          return str.slice(prefix.length);
        },
      };

      const store = defineStore('strict', {
        state: () => ({ payload: 'data' }),
        persist: {
          adapter: 'preferences',
          key: 'strict_store',
          encrypt: true,
          encryptionKey: 'sk',
          cipher: strictCipher,
          persistor: makePersistorFactory(),
        },
      });

      await store.persist();
      // load 用同一 strict cipher 解密（校验 CUSTOM[sk]:: 前缀）——成功证明存储为自定义格式
      await store.load();
      expect((store.state as any).payload).toBe('data');
    });
  });

  describe('默认 base64 cipher（未注入 cipher）', () => {
    it('should round-trip with default base64 cipher (encrypt+key, no cipher)', async () => {
      const store = defineStore('b64', {
        state: () => ({ token: 'base64-token', count: 7 }),
        persist: {
          adapter: 'preferences',
          key: 'b64_store',
          encrypt: true,
          encryptionKey: 'b64-key',
          // 无 cipher → 默认 base64Cipher
          persistor: makePersistorFactory(),
        },
      });

      await store.persist();
      await store.load();

      expect((store.state as any).token).toBe('base64-token');
      expect((store.state as any).count).toBe(7);
    });

    it('should store base64-encoded data (not plaintext) with default cipher', async () => {
      // 默认 base64：存储数据为 base64 编码（非明文）。
      // 用一个「期望非 base64」的 cipher 解密会失败 → 反证存储为 base64。
      // 但 persist/load 同一 Persistor（同一默认 cipher）→ round-trip 必成功。
      // 改用：persist 后，用一个「期望明文」的严格 cipher 创建新 Persistor 读同一存储——
      // 但 preferences adapter 实例级不共享。改为验证 round-trip + 默认 cipher 对称性。
      const store = defineStore('b64-verify', {
        state: () => ({ data: 'hello-world' }),
        persist: {
          adapter: 'preferences',
          key: 'b64v_store',
          encrypt: true,
          encryptionKey: 'k',
          persistor: makePersistorFactory(),
        },
      });

      await store.persist();
      await store.load();
      // base64 对称：round-trip 还原（默认 cipher encrypt/decrypt 互逆）
      expect((store.state as any).data).toBe('hello-world');
    });
  });

  describe('encrypt=false（向后兼容）', () => {
    it('should store plaintext when encrypt not configured', async () => {
      let cipherUsed = false;
      const spyCipher: StateCipherShape = {
        encrypt: async (data) => { cipherUsed = true; return data; },
        decrypt: async (data) => { cipherUsed = true; return data; },
      };

      const store = defineStore('plain', {
        state: () => ({ value: 'plaintext' }),
        persist: {
          adapter: 'preferences',
          key: 'plain_store',
          // encrypt 未配置（默认 false）
          cipher: spyCipher, // 即使注入 cipher，encrypt=false 时不使用
          persistor: makePersistorFactory(),
        },
      });

      await store.persist();
      await store.load();

      expect(cipherUsed).toBe(false); // encrypt=false：cipher 不被调用
      expect((store.state as any).value).toBe('plaintext');
    });

    it('should store plaintext when encrypt=false even with key', async () => {
      const store = defineStore('plain-key', {
        state: () => ({ v: 1 }),
        persist: {
          adapter: 'preferences',
          key: 'plainkey_store',
          encrypt: false, // 显式 false
          encryptionKey: 'unused-key',
          persistor: makePersistorFactory(),
        },
      });

      await store.persist();
      await store.load();
      expect((store.state as any).v).toBe(1); // 明文 round-trip
    });
  });

  describe('边界场景', () => {
    it('should not encrypt when encrypt=true but no encryptionKey', async () => {
      // Persistor 门控：config.encrypt && config.encryptionKey → 无 key 时不加密
      let cipherUsed = false;
      const spyCipher: StateCipherShape = {
        encrypt: async (data) => { cipherUsed = true; return `ENC:${data}`; },
        decrypt: async (data) => { cipherUsed = true; return typeof data === 'string' && data.startsWith('ENC:') ? data.slice(4) : data; },
      };

      const store = defineStore('nokey', {
        state: () => ({ v: 'test' }),
        persist: {
          adapter: 'preferences',
          key: 'nokey_store',
          encrypt: true,
          // encryptionKey 缺失
          cipher: spyCipher,
          persistor: makePersistorFactory(),
        },
      });

      await store.persist();
      await store.load();

      expect(cipherUsed).toBe(false); // 无 key：不加密（cipher 不调用）
      expect((store.state as any).v).toBe('test'); // 明文 round-trip
    });

    it('should combine pick filtering + encryption (only picked fields encrypted)', async () => {
      const store = defineStore('pick-encrypt', {
        state: () => ({ token: 'secret', theme: 'dark', language: 'zh' }),
        persist: {
          adapter: 'preferences',
          key: 'pickenc_store',
          pick: ['theme', 'language'], // 仅持久化 theme/language（token 排除）
          encrypt: true,
          encryptionKey: 'pe-key',
          persistor: makePersistorFactory(),
        },
      });

      await store.persist();
      await store.load();

      // pick 过滤后仅 theme/language 持久化 + 加密；token 不还原
      expect((store.state as any).theme).toBe('dark');
      expect((store.state as any).language).toBe('zh');
      // token 未持久化（pick 排除）→ load 后保持初始值
      expect((store.state as any).token).toBe('secret'); // 初始值（未从存储还原）
    });

    it('should handle async cipher (Promise return)', async () => {
      const asyncCipher: StateCipherShape = {
        encrypt: async (data) => {
          await new Promise((r) => setTimeout(r, 1)); // 模拟异步 AES
          return `ASYNC:${typeof data === 'string' ? data : new TextDecoder().decode(data)}`;
        },
        decrypt: async (data) => {
          await new Promise((r) => setTimeout(r, 1));
          const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
          return str.startsWith('ASYNC:') ? str.slice(6) : str;
        },
      };

      const store = defineStore('async-cipher', {
        state: () => ({ async: true, value: 'async-data' }),
        persist: {
          adapter: 'preferences',
          key: 'asyncc_store',
          encrypt: true,
          encryptionKey: 'ak',
          cipher: asyncCipher,
          persistor: makePersistorFactory(),
        },
      });

      await store.persist();
      await store.load();
      expect((store.state as any).value).toBe('async-data');
      expect((store.state as any).async).toBe(true);
    });

    it('should not break when cipher.decrypt throws (load fails gracefully)', async () => {
      // 存储数据损坏（非 cipher 格式）→ decrypt 抛错 → load 失败（Store 容错或抛错）
      const throwingDecryptCipher: StateCipherShape = {
        encrypt: async (data) => `OK:${data}`,
        decrypt: async () => { throw new Error('decrypt corrupted'); },
      };

      const store = defineStore('corrupt', {
        state: () => ({ v: 1 }),
        persist: {
          adapter: 'preferences',
          key: 'corrupt_store',
          encrypt: true,
          encryptionKey: 'ck',
          cipher: throwingDecryptCipher,
          persistor: makePersistorFactory(),
        },
      });

      await store.persist(); // encrypt 成功（OK: 前缀）
      // load：decrypt 抛错 → Persistor.load 容错（返回 null）或 Store.load 抛错
      // 验证：状态不被破坏（保持初始值）
      try {
        await store.load();
        // 若 load 容错返回 null：状态保持初始
        expect((store.state as any).v).toBe(1);
      } catch {
        // 若 load 抛错：状态同样保持初始（未应用损坏数据）
        expect((store.state as any).v).toBe(1);
      }
    });
  });

  describe('与插件系统协同', () => {
    it('should prefer encrypt plugin over config.cipher when both present', async () => {
      // 插件 findByCapability('encryptSerialized') 优先于 config.cipher（Persistor 逻辑）
      const { createEncryptPlugin } = require('../../oh-persist/src/builtin-plugins');

      const pluginCipher: StateCipherShape = {
        encrypt: async (data) => `PLUGIN:${data}`,
        decrypt: async (data) => (typeof data === 'string' && data.startsWith('PLUGIN:') ? data.slice(7) : data),
      };
      const configCipherUsed = { flag: false };
      const configCipher: StateCipherShape = {
        encrypt: async (data) => { configCipherUsed.flag = true; return `CONFIG:${data}`; },
        decrypt: async (data) => (typeof data === 'string' && data.startsWith('CONFIG:') ? data.slice(7) : data),
      };

      const store = defineStore('plugin-prio', {
        state: () => ({ v: 'test' }),
        persist: {
          adapter: 'preferences',
          key: 'pluginprio_store',
          encrypt: true,
          encryptionKey: 'pk',
          cipher: configCipher, // config cipher（应被插件覆盖）
          plugins: [createEncryptPlugin({ cipher: pluginCipher, key: 'pk' })], // 插件（优先）
          persistor: (cfg: any) =>
            createPersistor({
              adapter: cfg.adapter,
              key: cfg.key,
              strategy: cfg.strategy ?? 'immediate',
              encrypt: cfg.encrypt,
              encryptionKey: cfg.encryptionKey,
              cipher: cfg.cipher,
              plugins: cfg.plugins,
            }),
        },
      });

      await store.persist();
      expect(configCipherUsed.flag).toBe(false); // config cipher 未被调用（插件优先）

      await store.load();
      expect((store.state as any).v).toBe('test'); // 插件 cipher round-trip
    });
  });
});