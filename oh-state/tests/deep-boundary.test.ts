import { defineStore } from '../src/store';
import { createPersistor } from '../../oh-persist/src';
import { AdapterFactory } from '../../oh-persist/src/adapter';
import { StateError } from '../src/types';

interface CounterState { count: number; label: string }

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

function makeStore(
  strategy: 'immediate' | 'lazy' | 'incremental',
  storage: Map<string, string | Uint8Array>,
  key = 'deep_counter',
) {
  const persistor = createPersistor({
    adapter: 'custom',
    key,
    strategy: 'immediate', // 由 Store 层的 strategy 控制调度时机
  });
  return defineStore<CounterState>('deep-counter', {
    state: () => ({ count: 0, label: 'init' }),
    actions: {
      inc() { this.state.count++; },
      setLabel(label: string) { this.state.label = label; },
      fail() { throw new Error('action-boom'); },
    },
    getters: {
      doubled(): number { return this.state.count * 2; },
    },
    persist: {
      adapter: 'file',
      key,
      strategy,
      persistor: () => persistor,
    },
  });
}

describe('Store 深度边界与生命周期测试', () => {
  afterEach(() => {
    AdapterFactory.clear();
  });

  it('immediate 策略：状态变更自动持久化', async () => {
    const storage = setupStorage();
    const store = makeStore('immediate', storage);
    store.callAction('inc');
    await flush();
    expect(storage.has('deep_counter')).toBe(true);
    expect(JSON.parse(String(storage.get('deep_counter')))).toEqual({ count: 1, label: 'init' });
  });

  it('lazy 策略：合并连续变更为一次持久化', async () => {
    const storage = setupStorage();
    const store = makeStore('lazy', storage, 'lazy_counter');
    for (let i = 0; i < 5; i++) store.callAction('inc');
    await flush(600);
    expect(JSON.parse(String(storage.get('lazy_counter')))).toEqual({ count: 5, label: 'init' });
  });

  it('clear() 应取消未触发的 lazy 持久化定时器，防止数据复活', async () => {
    const storage = setupStorage();
    const store = makeStore('lazy', storage, 'clear_counter');
    store.callAction('inc');
    await store.clear();
    await flush(600);
    expect(storage.has('clear_counter')).toBe(false);
  });

  it('load() 不应把刚读取的状态回写存储', async () => {
    const storage = setupStorage();
    const store = makeStore('immediate', storage, 'load_counter');
    storage.set('load_counter', JSON.stringify({ count: 42, label: 'from-disk' }));
    await store.load();
    await flush();
    expect(store.state.count).toBe(42);
    expect(JSON.parse(String(storage.get('load_counter')))).toEqual({ count: 42, label: 'from-disk' });
  });

  it('history 环形上限、分支丢弃与 travelTo 越界', async () => {
    const store = defineStore<CounterState>('hist', {
      state: () => ({ count: 0, label: 'a' }),
      actions: { inc() { this.state.count++; }, setLabel(label: string) { this.state.label = label; } },
      history: { maxSize: 3 },
    });
    store.callAction('inc');
    await flush();
    store.callAction('inc');
    await flush();
    store.callAction('inc');
    await flush();
    expect(store.historyCount()).toBe(3); // 上限 3，丢弃最早快照
    expect(store.travelTo(-1)).toBeNull();
    expect(store.travelTo(999)).toBeNull();

    expect(store.undo()?.count).toBe(2);
    store.callAction('setLabel', 'branch'); // 新变更应清空 future
    await flush();
    expect(store.canRedo()).toBe(false);
    expect(store.redo()).toBeNull();
  });

  it('订阅者异常隔离、action 错误上报与 getter/action 未找到错误', () => {
    const reported: string[] = [];
    const store = defineStore<CounterState>('err-store', {
      state: () => ({ count: 0, label: 'x' }),
      actions: { inc() { this.state.count++; }, fail() { throw new Error('action-boom'); } },
      getters: { doubled(): number { return this.state.count * 2; } },
      onError: (error, action) => reported.push(`${action}:${error.message}`),
    });
    const seen: number[] = [];
    store.subscribe(() => { throw new Error('subscriber-boom'); });
    store.subscribe((state) => seen.push(state.count));

    store.callAction('inc');
    expect(() => store.callAction('fail')).toThrow('action-boom');
    expect(reported).toEqual(['fail:action-boom']);
    expect(store.getGetter('doubled')).toBe(2);
    expect(() => store.getGetter('missing')).toThrow(StateError);
    expect(() => store.callAction('missing')).toThrow(StateError);
    return flush().then(() => expect(seen).toEqual([1]));
  });
});
