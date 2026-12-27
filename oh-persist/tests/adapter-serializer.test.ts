import {
  AdapterFactory,
  FileAdapter,
  PreferencesAdapter,
  RelationalStoreAdapter,
  createAdapter,
} from '../src/adapter';
import {
  JsonSerializer,
  MessagePackSerializer,
  SerializerFactory,
  createSerializer,
} from '../src/serializer';
import { Persistor } from '../src/persistor';
import { PersistError, PersistErrorCode } from '../src/types';

describe('持久化适配器与序列化器功能性测试', () => {
  afterEach(() => {
    AdapterFactory.clear();
    SerializerFactory.clear();
  });

  const adapters = [
    ['PreferencesAdapter', () => new PreferencesAdapter()],
    ['RelationalStoreAdapter', () => new RelationalStoreAdapter('kv_table')],
    ['FileAdapter', () => new FileAdapter('/mock/files/')],
  ] as const;

  it.each(adapters)('%s 应完成 set/get/has/delete/clear 与二进制数据往返', async (_name, factory) => {
    const adapter = factory();
    expect(await adapter.has('k1')).toBe(false);
    expect(await adapter.get('k1')).toBeNull();

    await adapter.set('k1', 'hello');
    expect(await adapter.has('k1')).toBe(true);
    expect(await adapter.get('k1')).toBe('hello');

    const bytes = new Uint8Array([1, 2, 3, 255]);
    await adapter.set('bin', bytes);
    expect(await adapter.get('bin')).toEqual(bytes);

    await adapter.delete('k1');
    expect(await adapter.has('k1')).toBe(false);
    expect(await adapter.get('k1')).toBeNull();
    expect(await adapter.get('bin')).toEqual(bytes);

    await adapter.clear();
    expect(await adapter.has('bin')).toBe(false);
  });

  it('RelationalStoreAdapter 与 FileAdapter 应暴露配置', () => {
    expect(new RelationalStoreAdapter('orders').getTableName()).toBe('orders');
    expect(new RelationalStoreAdapter().getTableName()).toBe('persist_store');
    expect(createAdapter('relationalStore', { tableName: 'cfg' })).toBeInstanceOf(RelationalStoreAdapter);
    expect((createAdapter('relationalStore', { tableName: 'cfg' }) as RelationalStoreAdapter).getTableName()).toBe('cfg');
    expect(createAdapter('file', { basePath: '/tmp/x/' })).toBeInstanceOf(FileAdapter);
    expect(createAdapter('preferences')).toBeInstanceOf(PreferencesAdapter);
  });

  it('AdapterFactory 注册/获取/未注册报错/clear', async () => {
    const custom = new PreferencesAdapter();
    AdapterFactory.register('custom', custom);
    expect(createAdapter('custom')).toBe(custom);
    expect(AdapterFactory.get('custom')).toBe(custom);
    AdapterFactory.clear();
    expect(() => AdapterFactory.get('custom')).toThrow(PersistError);
    try {
      AdapterFactory.get('custom');
    } catch (e) {
      expect((e as PersistError).code).toBe(PersistErrorCode.ADAPTER_NOT_FOUND);
    }
  });

  it('createAdapter 未知类型应抛 ADAPTER_NOT_FOUND', () => {
    expect(() => createAdapter('unknown' as 'preferences')).toThrow(PersistError);
  });

  it('JsonSerializer 与 MessagePackSerializer 应完成往返与损坏数据报错', () => {
    const json = new JsonSerializer();
    const msgpack = new MessagePackSerializer();
    const data = { a: 1, list: ['x', true, null], nested: { ok: true } };

    expect(json.getFormat()).toBe('json');
    expect(msgpack.getFormat()).toBe('messagepack');
    expect(json.deserialize(json.serialize(data))).toEqual(data);
    expect(msgpack.deserialize(msgpack.serialize(data))).toEqual(data);
    expect(json.deserialize(new TextEncoder().encode('{"b":2}'))).toEqual({ b: 2 });

    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => json.serialize(cyclic)).toThrow(PersistError);
    try {
      json.deserialize('{bad');
    } catch (e) {
      expect((e as PersistError).code).toBe(PersistErrorCode.SERIALIZER_NOT_FOUND);
    }
    expect(() => msgpack.deserialize('not-json')).toThrow(PersistError);
  });

  it('SerializerFactory 注册与默认回退', () => {
    expect(createSerializer('json')).toBeInstanceOf(JsonSerializer);
    expect(createSerializer('messagepack')).toBeInstanceOf(MessagePackSerializer);
    expect(createSerializer('custom')).toBeInstanceOf(JsonSerializer);
    expect(createSerializer('bogus' as 'json')).toBeInstanceOf(JsonSerializer);

    const custom = new MessagePackSerializer();
    SerializerFactory.register('custom', custom);
    expect(createSerializer('custom')).toBe(custom);
    expect(SerializerFactory.get('custom')).toBe(custom);
    SerializerFactory.clear();
    expect(SerializerFactory.get('custom')).toBeInstanceOf(JsonSerializer);
  });

  it('Persistor 应能与三个内置适配器端到端协同', async () => {
    for (const adapter of [
      new PreferencesAdapter(),
      new RelationalStoreAdapter('store'),
      new FileAdapter('/mock/'),
    ]) {
      AdapterFactory.register('custom', adapter);
      const persistor = new Persistor({ adapter: 'custom', key: 'e2e', strategy: 'immediate' });
      adapter.clear();
      await persistor.persist({ value: 42, name: 'ok' });
      expect(await persistor.exists()).toBe(true);
      expect(await persistor.load()).toEqual({ value: 42, name: 'ok' });
      await persistor.clear();
      expect(await persistor.exists()).toBe(false);
      expect(await persistor.load()).toBeNull();
    }
  });
});
