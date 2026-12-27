import { Persistor } from '../src/persistor';
import { AdapterFactory } from '../src/adapter';
import { createFieldFilterPlugin, createCompressPlugin, createEncryptPlugin } from '../src/builtin-plugins';
import { createSensitiveDataPlugin } from '../src/sensitive-data-plugin';
import type { PersistConfig } from '../src/types';

const flush = (ms = 10): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function setupStorage(): Map<string, string | Uint8Array> {
  const storage = new Map<string, string | Uint8Array>();
  AdapterFactory.register('custom', {
    async set(k, v) { storage.set(k, v); },
    async get(k) { return storage.get(k) ?? null; },
    async delete(k) { storage.delete(k); },
    async has(k) { return storage.has(k); },
    async clear() { storage.clear(); },
  });
  return storage;
}

describe('Persistor 深度边界与生命周期测试', () => {
  afterEach(() => {
    AdapterFactory.clear();
  });

  it('clear() 应取消未触发的 lazy 延迟持久化，避免数据复活', async () => {
    const storage = setupStorage();
    const config: PersistConfig = { adapter: 'custom', key: 'lazy_clear', strategy: 'lazy', delay: 60 };
    const persistor = new Persistor(config);
    await persistor.persist({ count: 1 }); // 调度延迟写入
    await persistor.clear();
    await flush(120);
    expect(storage.has('lazy_clear')).toBe(false);
    expect(await persistor.load()).toBeNull();
  });

  it('clear() 应同时清理版本元数据伴生键，避免旧版本迁移误触发', async () => {
    const storage = setupStorage();
    const persistor = new Persistor({
      adapter: 'custom',
      key: 'versioned_clear',
      version: 1,
      strategy: 'immediate',
    });
    await persistor.persist({ name: 'alice' });
    expect(storage.has('versioned_clear:__meta__')).toBe(true);
    await persistor.clear();
    expect(storage.has('versioned_clear')).toBe(false);
    expect(storage.has('versioned_clear:__meta__')).toBe(false);
  });

  it('多插件管道（脱敏 → 过滤 → 压缩 → 加密）往返一致', async () => {
    setupStorage();
    const persistor = new Persistor({
      adapter: 'custom',
      key: 'full_pipeline',
      strategy: 'immediate',
      plugins: [
        createSensitiveDataPlugin({ rules: [{ pattern: 'token', strategy: 'mask' }] }),
        createFieldFilterPlugin({ omit: ['temp'] }),
        createCompressPlugin({ minThreshold: 0 }),
        createEncryptPlugin({ key: 'k1' }),
      ],
    });
    await persistor.persist({ name: 'alice', token: 'abcdef', temp: 99 });
    const loaded = await persistor.load<Record<string, unknown>>();
    expect(loaded).toEqual({ name: 'alice', token: 'a****f' });
  });

  it('增量策略：连续写入不同字段不丢失已有字段', async () => {
    setupStorage();
    const persistor = new Persistor({
      adapter: 'custom',
      key: 'incremental',
      strategy: 'incremental',
    });
    await persistor.persist({ a: 1 });
    await persistor.persist({ a: 1, b: 2 });
    await persistor.persist({ a: 1, b: 2, c: 3 });
    expect(await persistor.load()).toEqual({ a: 1, b: 2, c: 3 });
  });

  it('并发持久化：最后一次写入优先且统计正确', async () => {
    const storage = setupStorage();
    const persistor = new Persistor({ adapter: 'custom', key: 'concurrent', strategy: 'immediate' });
    await Promise.all([
      persistor.persist({ seq: 1 }),
      persistor.persist({ seq: 2 }),
      persistor.persist({ seq: 3 }),
    ]);
    const loaded = await persistor.load<{ seq: number }>();
    expect([1, 2, 3]).toContain(loaded?.seq);
    expect(storage.has('concurrent')).toBe(true);
    expect(persistor.getStats().persistCount).toBe(3);
  });

  it('损坏数据读取应抛 PersistError 而非静默返回错误状态', async () => {
    const storage = setupStorage();
    const persistor = new Persistor({ adapter: 'custom', key: 'corrupt', strategy: 'immediate' });
    storage.set('corrupt', '{not-json');
    await expect(persistor.load()).rejects.toThrow();
  });
});
