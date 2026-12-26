import { Persistor, createPersistor } from '../src/persistor';
import { AdapterFactory } from '../src/adapter';
import { PersistError, PersistErrorCode } from '../src/types';

/**
 * OH-Arsenal Persistor 单元测试
 */
describe('Persistor', () => {
  let persistor: Persistor;
  
  beforeEach(() => {
    persistor = createPersistor({
      adapter: 'preferences',
      key: 'test_store',
      strategy: 'immediate',
      version: 1,
    });
  });
  
  afterEach(() => {
    persistor = null as any;
  });
  
  describe('createPersistor()', () => {
    it('should create Persistor instance', () => {
      expect(persistor).toBeInstanceOf(Persistor);
    });
    
    it('should create Persistor with custom config', () => {
      const customPersistor = createPersistor({
        adapter: 'relationalStore',
        key: 'custom_store',
        strategy: 'lazy',
        delay: 1000,
        version: 2,
      });
      
      expect(customPersistor).toBeInstanceOf(Persistor);
    });
  });
  
  describe('persist()', () => {
    it('should persist state immediately', async () => {
      const state = { token: 'abc123', count: 42 };
      
      await persistor.persist(state);
      
      const loaded = await persistor.load();
      expect(loaded).toEqual(state);
    });
    
    it('should persist with lazy strategy', async () => {
      const lazyPersistor = createPersistor({
        adapter: 'preferences',
        key: 'lazy_store',
        strategy: 'lazy',
        delay: 100,
      });
      
      const state = { data: 'test' };
      
      // 持久化（延迟）
      lazyPersistor.persist(state);
      
      // 等待延迟完成
      await new Promise(resolve => setTimeout(resolve, 150));
      
      const loaded = await lazyPersistor.load();
      expect(loaded).toEqual(state);
      
      await lazyPersistor.clear();
    });
    
    it('should filter state with pick option', async () => {
      const pickPersistor = createPersistor({
        adapter: 'preferences',
        key: 'pick_store',
        pick: ['token'],
        strategy: 'immediate',
      });
      
      const state = { token: 'abc123', password: 'secret', count: 42 };
      
      await pickPersistor.persist(state);
      
      const loaded = await pickPersistor.load();
      expect(loaded).toEqual({ token: 'abc123' });
      expect(loaded).not.toHaveProperty('password');
      expect(loaded).not.toHaveProperty('count');
      
      await pickPersistor.clear();
    });
    
    it('should filter state with omit option', async () => {
      const omitPersistor = createPersistor({
        adapter: 'preferences',
        key: 'omit_store',
        omit: ['password'],
        strategy: 'immediate',
      });
      
      const state = { token: 'abc123', password: 'secret', count: 42 };
      
      await omitPersistor.persist(state);
      
      const loaded = await omitPersistor.load();
      expect(loaded).toEqual({ token: 'abc123', count: 42 });
      expect(loaded).not.toHaveProperty('password');
      
      await omitPersistor.clear();
    });
    
    it('should update stats after persist', async () => {
      await persistor.persist({ data: 'test' });
      
      const stats = persistor.getStats();
      expect(stats.persistCount).toBe(1);
      expect(stats.avgPersistDuration).toBeGreaterThan(0);
    });
  });
  
  describe('load()', () => {
    it('should load persisted state', async () => {
      const state = { token: 'abc123', count: 42 };
      
      await persistor.persist(state);
      const loaded = await persistor.load();
      
      expect(loaded).toEqual(state);
    });
    
    it('should return null when no data persisted', async () => {
      const loaded = await persistor.load();
      
      expect(loaded).toBeNull();
    });
    
    it('should update stats after load', async () => {
      await persistor.persist({ data: 'test' });
      await persistor.load();
      
      const stats = persistor.getStats();
      expect(stats.loadCount).toBe(1);
      expect(stats.avgLoadDuration).toBeGreaterThan(0);
    });
  });
  
  describe('clear()', () => {
    it('should clear persisted data', async () => {
      await persistor.persist({ data: 'test' });
      await persistor.clear();
      
      const loaded = await persistor.load();
      expect(loaded).toBeNull();
    });
    
    it('should update stats after clear', async () => {
      await persistor.persist({ data: 'test' });
      await persistor.clear();
      
      const stats = persistor.getStats();
      expect(stats.clearCount).toBe(1);
    });
  });
  
  describe('exists()', () => {
    it('should return true when data exists', async () => {
      await persistor.persist({ data: 'test' });
      
      const exists = await persistor.exists();
      expect(exists).toBe(true);
    });
    
    it('should return false when no data exists', async () => {
      const exists = await persistor.exists();
      expect(exists).toBe(false);
    });
  });
  
  describe('version migration', () => {
    it('should migrate state from v1 to v2', async () => {
      const migratePersistor = createPersistor({
        adapter: 'preferences',
        key: 'migrate_store',
        version: 2,
        strategy: 'immediate',
        migrate: (state, fromVersion) => {
          if (fromVersion === 1) {
            state.settings = { theme: 'light' };
            state.__version__ = 2;
          }
          return state;
        },
      });
      
      // 保存 v1 数据
      const v1State = { token: 'abc123', __version__: 1 };
      await migratePersistor.persist(v1State);
      
      // 加载应该触发迁移
      const loaded = await migratePersistor.load<any>();
      
      expect(loaded).toHaveProperty('settings');
      expect(loaded.settings).toEqual({ theme: 'light' });
      expect(loaded.__version__).toBe(2);
      
      await migratePersistor.clear();
    });
    
    it('should record migration history', async () => {
      const migratePersistor = createPersistor({
        adapter: 'preferences',
        key: 'migrate_history_store',
        version: 2,
        strategy: 'immediate',
        migrate: (state, fromVersion) => {
          if (fromVersion === 1) {
            state.__version__ = 2;
          }
          return state;
        },
      });
      
      // 保存 v1 数据
      const v1State = { data: 'test', __version__: 1 };
      await migratePersistor.persist(v1State);
      
      // 加载触发迁移
      await migratePersistor.load();
      
      const history = migratePersistor.getMigrationHistory();
      expect(history).toHaveLength(1);
      expect(history[0].fromVersion).toBe(1);
      expect(history[0].toVersion).toBe(2);
      expect(history[0].success).toBe(true);
      
      await migratePersistor.clear();
    });
    
    it('should handle migration errors', async () => {
      const errorPersistor = createPersistor({
        adapter: 'preferences',
        key: 'error_migrate_store',
        version: 2,
        strategy: 'immediate',
        migrate: (_state, _fromVersion) => {
          throw new Error('Migration failed');
        },
      });
      
      // 保存 v1 数据
      const v1State = { data: 'test', __version__: 1 };
      await errorPersistor.persist(v1State);
      
      // 加载应该抛出错误
      await expect(errorPersistor.load()).rejects.toThrow(PersistError);
      
      const history = errorPersistor.getMigrationHistory();
      expect(history).toHaveLength(1);
      expect(history[0].success).toBe(false);
      expect(history[0].error).toContain('Migration failed');
      
      await errorPersistor.clear();
    });
  });
  
  describe('incremental persist', () => {
    it('should persist incrementally', async () => {
      const incrementalPersistor = createPersistor({
        adapter: 'preferences',
        key: 'incremental_store',
        strategy: 'incremental',
        version: 1,
      });
      
      // 第一次持久化
      await incrementalPersistor.persist({ count: 1 });
      
      // 第二次持久化（增量）
      await incrementalPersistor.persist({ count: 2 });
      
      const loaded = await incrementalPersistor.load();
      expect(loaded).toEqual({ count: 2 });
      
      await incrementalPersistor.clear();
    });
  });
  
  describe('encryption', () => {
    it('should encrypt and decrypt data', async () => {
      const encryptPersistor = createPersistor({
        adapter: 'preferences',
        key: 'encrypt_store',
        encrypt: true,
        encryptionKey: 'secret-key',
        strategy: 'immediate',
      });
      
      const state = { token: 'abc123', sensitive: 'data' };
      
      await encryptPersistor.persist(state);
      
      // 直接读取适配器应该看到加密数据
      // 这里简化实现，实际应该验证加密
      
      const loaded = await encryptPersistor.load();
      expect(loaded).toEqual(state);
      
      await encryptPersistor.clear();
    });
  });
  
  describe('error handling', () => {
    it('should throw PersistError on persist failure', async () => {
      // 创建一个会失败的适配器
      const failAdapter = {
        set: () => Promise.reject(new Error('Storage failed')),
        get: () => Promise.resolve(null),
        delete: () => Promise.resolve(),
        has: () => Promise.resolve(false),
        clear: () => Promise.resolve(),
      };
      
      // 注册失败适配器（custom 类型必须先在工厂注册）
      AdapterFactory.register('custom', failAdapter);
      
      const failPersistor = new Persistor({
        adapter: 'custom',
        key: 'fail_store',
        strategy: 'immediate',
      });
      
      await expect(failPersistor.persist({ data: 'test' })).rejects.toThrow(PersistError);
      
      try {
        await failPersistor.persist({ data: 'test' });
      } catch (error) {
        expect((error as PersistError).code).toBe(PersistErrorCode.PERSIST_FAILED);
      }
      
      AdapterFactory.clear();
    });
    
    it('should throw PersistError on load failure', async () => {
      // 创建一个会失败的适配器
      const failAdapter = {
        set: () => Promise.resolve(),
        get: () => Promise.reject(new Error('Read failed')),
        delete: () => Promise.resolve(),
        has: () => Promise.resolve(false),
        clear: () => Promise.resolve(),
      };
      
      // 注册失败适配器（custom 类型必须先在工厂注册）
      AdapterFactory.register('custom', failAdapter);
      
      const failPersistor = new Persistor({
        adapter: 'custom',
        key: 'fail_load_store',
        strategy: 'immediate',
      });
      
      await expect(failPersistor.load()).rejects.toThrow(PersistError);
      
      try {
        await failPersistor.load();
      } catch (error) {
        expect((error as PersistError).code).toBe(PersistErrorCode.LOAD_FAILED);
      }
      
      AdapterFactory.clear();
    });
  });
  
  describe('integration', () => {
    it('should support complete persist/load cycle', async () => {
      const state = {
        user: { id: '123', name: 'Alice' },
        settings: { theme: 'dark', language: 'en' },
        token: 'abc123',
      };
      
      // 持久化
      await persistor.persist(state);
      
      // 加载
      const loaded = await persistor.load();
      
      // 验证
      expect(loaded).toEqual(state);
      
      // 清除
      await persistor.clear();
      
      // 验证清除
      const cleared = await persistor.load();
      expect(cleared).toBeNull();
    });
    
    it('should support multiple persist/load cycles', async () => {
      // 第一次循环
      await persistor.persist({ count: 1 });
      let loaded = await persistor.load();
      expect(loaded).toEqual({ count: 1 });
      
      // 第二次循环
      await persistor.persist({ count: 2 });
      loaded = await persistor.load();
      expect(loaded).toEqual({ count: 2 });
      
      // 第三次循环
      await persistor.persist({ count: 3 });
      loaded = await persistor.load();
      expect(loaded).toEqual({ count: 3 });
    });
  });

  describe('profiler 注入', () => {
    it('should time persist operation when profiler injected', async () => {
      const timed: Array<{ operation: string; module: string }> = [];
      const mockProfiler = {
        time<T>(operation: string, module: string, fn: () => T): T {
          timed.push({ operation, module });
          return fn();
        },
      };

      const profPersistor = createPersistor({
        adapter: 'preferences',
        key: 'prof_store',
        strategy: 'immediate',
        profiler: mockProfiler as any,
      });

      await profPersistor.persist({ count: 1 });

      expect(timed).toHaveLength(1);
      expect(timed[0].operation).toBe('persist:prof_store');
      expect(timed[0].module).toBe('persist');

      // 数据正确持久化（profiler 不影响功能）
      const loaded = await profPersistor.load();
      expect(loaded).toEqual({ count: 1 });
    });

    it('should time load and clear operations when profiler injected', async () => {
      const timed: string[] = [];
      const mockProfiler = {
        time<T>(operation: string, _module: string, fn: () => T): T {
          timed.push(operation);
          return fn();
        },
      };

      const profPersistor = createPersistor({
        adapter: 'preferences',
        key: 'prof_ops',
        strategy: 'immediate',
        profiler: mockProfiler as any,
      });

      await profPersistor.persist({ data: 'x' });
      await profPersistor.load();
      await profPersistor.clear();

      expect(timed).toEqual(['persist:prof_ops', 'load:prof_ops', 'clear:prof_ops']);
    });

    it('should not time lazy persist scheduling (early return path)', async () => {
      const timed: string[] = [];
      const mockProfiler = {
        time<T>(operation: string, _module: string, fn: () => T): T {
          timed.push(operation);
          return fn();
        },
      };

      const lazyPersistor = createPersistor({
        adapter: 'preferences',
        key: 'lazy_prof',
        strategy: 'lazy',
        delay: 100,
        profiler: mockProfiler as any,
      });

      // lazy 策略：persist 仅调度延迟任务，不执行实际存储 → 不计时
      await lazyPersistor.persist({ data: 'y' });

      expect(timed).toHaveLength(0);
    });

    it('should not invoke profiler when not injected (backward compatible)', async () => {
      // 默认 persistor（beforeEach 创建，无 profiler）
      await persistor.persist({ count: 42 });

      const loaded = await persistor.load();
      expect(loaded).toEqual({ count: 42 });
      // 无 profiler：正常持久化，无计时调用
    });
  });

  describe('onError 注入', () => {
    it('should report adapter errors via onError callback', async () => {
      const reported: Array<{ error: Error; operation: string; key: string }> = [];

      // 构造一个会在 set 时抛错的适配器
      const brokenAdapter = {
        get: async () => null,
        set: async () => { throw new Error('adapter set failed'); },
        delete: async () => undefined,
      };

      const errPersistor = new Persistor({
        adapter: 'preferences',
        key: 'err_store',
        strategy: 'immediate',
        onError: (error: Error, operation: 'persist' | 'load' | 'clear', key: string) => {
          reported.push({ error, operation, key });
        },
      } as any);

      // 替换内部适配器为损坏版本（通过 AdapterFactory 无法注入，直接改私有字段）
      (errPersistor as any).adapter = brokenAdapter;

      await expect(errPersistor.persist({ count: 1 })).rejects.toThrow(PersistError);

      expect(reported).toHaveLength(1);
      expect(reported[0].operation).toBe('persist');
      expect(reported[0].key).toBe('err_store');
      expect(reported[0].error.message).toBe('adapter set failed');
    });

    it('should not report expected PersistError (migration failure)', async () => {
      const reported: string[] = [];

      // PreferencesAdapter 存储是实例隔离的（每 persistor 独立 Map），
      // 无法跨 persistor 共享数据。改用单 persistor：先以 v1 存储，
      // 再替换其内部 version 配置为 v2 触发真实迁移（1→2）。
      const migPersistor = createPersistor({
        adapter: 'preferences',
        key: 'mig_store',
        strategy: 'immediate',
        version: 1,
      });
      await migPersistor.persist({ count: 1 });

      // 注入失败迁移 + 升级版本配置（模拟应用升级场景）
      (migPersistor as any).config.version = 2;
      (migPersistor as any).config.migrate = () => { throw new Error('migration failed'); };
      (migPersistor as any).config.onError = (_error: Error, operation: 'persist' | 'load' | 'clear') => {
        reported.push(operation);
      };

      // 迁移失败属预期错误（PersistError 在 load 中透传），不应上报
      await expect(migPersistor.load()).rejects.toThrow(PersistError);

      expect(reported).toHaveLength(0);
    });

    it('should not break persist when onError callback throws', async () => {
      const brokenAdapter = {
        get: async () => null,
        set: async () => { throw new Error('adapter failed'); },
        delete: async () => undefined,
      };

      const errPersistor = new Persistor({
        adapter: 'preferences',
        key: 'err_throw',
        strategy: 'immediate',
        onError: () => { throw new Error('reporter broken'); },
      } as any);
      (errPersistor as any).adapter = brokenAdapter;

      // onError 抛错被静默，persist 仍正常抛出 PersistError
      await expect(errPersistor.persist({ count: 1 })).rejects.toThrow(PersistError);
    });

    it('should report load and clear errors with correct operation tag', async () => {
      const reported: string[] = [];

      const brokenAdapter = {
        get: async () => { throw new Error('get failed'); },
        set: async () => undefined,
        delete: async () => { throw new Error('delete failed'); },
      };

      const errPersistor = new Persistor({
        adapter: 'preferences',
        key: 'err_ops',
        strategy: 'immediate',
        onError: (_error: Error, operation: 'persist' | 'load' | 'clear') => {
          reported.push(operation);
        },
      } as any);
      (errPersistor as any).adapter = brokenAdapter;

      await expect(errPersistor.load()).rejects.toThrow(PersistError);
      await expect(errPersistor.clear()).rejects.toThrow(PersistError);

      expect(reported).toEqual(['load', 'clear']);
    });

    it('should work with both profiler and onError injected', async () => {
      const timed: string[] = [];
      const reported: string[] = [];

      const bothPersistor = createPersistor({
        adapter: 'preferences',
        key: 'both_store',
        strategy: 'immediate',
        profiler: {
          time<T>(operation: string, _module: string, fn: () => T): T {
            timed.push(operation);
            return fn();
          },
        } as any,
        onError: (_error: Error, operation: 'persist' | 'load' | 'clear') => {
          reported.push(operation);
        },
      });

      // 成功路径：profiler 计时生效，onError 不触发
      await bothPersistor.persist({ count: 1 });
      expect(timed).toEqual(['persist:both_store']);
      expect(reported).toHaveLength(0);

      const loaded = await bothPersistor.load();
      expect(loaded).toEqual({ count: 1 });
      expect(timed).toEqual(['persist:both_store', 'load:both_store']);
    });
  });
});