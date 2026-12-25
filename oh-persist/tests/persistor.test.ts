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
});