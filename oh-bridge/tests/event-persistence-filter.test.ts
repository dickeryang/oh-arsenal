import { Channel } from '../src/channel';
import { InMemoryEventStore, createInMemoryEventStore } from '../src/event-store';
import type { EventStore, RecordedEvent } from '../src/types';

/**
 * OH-Arsenal 事件持久化 + 过滤链单元测试
 *
 * 覆盖：
 * - InMemoryEventStore：save/load/clear/count、环形缓冲、深拷贝隔离
 * - Channel 持久化委托：eventPersistence 配置、replay.eventStore 快捷注入、
 *   错误策略（throw/log/ignore）、loadPersistedEvents/clearPersistedEvents/countPersistedEvents
 * - 过滤链：addFilter/removeFilter/getFilters/setFilterEnabled/clearFilters、
 *   优先级排序、放行/拒绝、短路、异步过滤、抛错拒绝、publish 集成、中间件交互
 */

type TestEvents = {
  'user:login': { userId: string; tenantId?: string; role?: string };
  'order:created': { orderId: string; amount: number; tenantId?: string };
};

describe('InMemoryEventStore', () => {
  let store: InMemoryEventStore;

  beforeEach(() => {
    store = createInMemoryEventStore();
  });

  it('should save and load events in order', () => {
    store.save({ event: 'a', payload: { v: 1 }, timestamp: 100, sequence: 1 });
    store.save({ event: 'b', payload: { v: 2 }, timestamp: 200, sequence: 2 });

    const loaded = store.load();
    expect(loaded).toHaveLength(2);
    expect(loaded[0].event).toBe('a');
    expect(loaded[1].event).toBe('b');
  });

  it('should honor maxSize (ring buffer drops oldest)', () => {
    const bounded = new InMemoryEventStore({ maxSize: 3 });
    for (let i = 0; i < 5; i++) {
      bounded.save({ event: `e${i}`, payload: { i }, timestamp: i, sequence: i });
    }

    const loaded = bounded.load();
    expect(loaded).toHaveLength(3);
    expect(loaded[0].event).toBe('e2'); // 最旧 e0/e1 已丢弃
    expect(loaded[2].event).toBe('e4');
  });

  it('should not bound when maxSize=0', () => {
    const unbounded = new InMemoryEventStore({ maxSize: 0 });
    for (let i = 0; i < 10; i++) {
      unbounded.save({ event: `e${i}`, payload: { i }, timestamp: i, sequence: i });
    }
    expect(unbounded.load()).toHaveLength(10);
  });

  it('should load only last N when limit provided', () => {
    for (let i = 0; i < 5; i++) {
      store.save({ event: `e${i}`, payload: { i }, timestamp: i, sequence: i });
    }
    const recent = store.load(2);
    expect(recent).toHaveLength(2);
    expect(recent[0].event).toBe('e3');
    expect(recent[1].event).toBe('e4');
  });

  it('should isolate payloads via deep copy on save', () => {
    const payload = { nested: { value: 1 } };
    store.save({ event: 'a', payload, timestamp: 1, sequence: 1 });

    // 修改原载荷不影响存储
    payload.nested.value = 99;
    const loaded = store.load();
    expect(loaded[0].payload).toEqual({ nested: { value: 1 } });
  });

  it('should isolate load result from internal buffer', () => {
    store.save({ event: 'a', payload: { v: 1 }, timestamp: 1, sequence: 1 });
    const loaded = store.load();
    (loaded[0].payload as any).v = 99;

    expect(store.load()[0].payload).toEqual({ v: 1 }); // 内部不受影响
  });

  it('should count stored events', () => {
    expect(store.count()).toBe(0);
    store.save({ event: 'a', payload: {}, timestamp: 1, sequence: 1 });
    store.save({ event: 'b', payload: {}, timestamp: 2, sequence: 2 });
    expect(store.count()).toBe(2);
  });

  it('should clear all events', () => {
    store.save({ event: 'a', payload: {}, timestamp: 1, sequence: 1 });
    store.clear();
    expect(store.count()).toBe(0);
    expect(store.load()).toHaveLength(0);
  });

  it('should handle non-serializable payload via shallow-copy fallback', () => {
    // 含循环引用的载荷：JSON.stringify 抛错 → 浅拷贝兜底
    const circular: any = { self: null };
    circular.self = circular;
    circular.value = 1;

    expect(() => {
      store.save({ event: 'a', payload: circular, timestamp: 1, sequence: 1 });
    }).not.toThrow();
    expect(store.count()).toBe(1);
  });
});

describe('Channel 事件持久化委托', () => {
  let channel: Channel<TestEvents>;

  afterEach(() => {
    channel?.clear();
  });

  it('should persist events to injected store (eventPersistence)', async () => {
    const store = createInMemoryEventStore();
    channel = new Channel('audit', {
      replay: { enabled: true },
      eventPersistence: { enabled: true, store },
    });

    channel.publish('user:login', { userId: '123' });
    // 等待异步 store.save（InMemory 同步，但委托路径可能异步）
    await new Promise((r) => setTimeout(r, 5));

    expect(store.count()).toBe(1);
    const loaded = store.load();
    expect(loaded[0].event).toBe('user:login');
    expect(loaded[0].payload).toEqual({ userId: '123' });
  });

  it('should persist via replay.eventStore shortcut (no eventPersistence)', async () => {
    const store = createInMemoryEventStore();
    channel = new Channel('chat', {
      replay: { enabled: true, eventStore: store }, // 快捷注入
    });

    channel.publish('user:login', { userId: '456' });
    await new Promise((r) => setTimeout(r, 5));

    expect(store.count()).toBe(1);
  });

  it('eventPersistence should take priority over replay.eventStore', async () => {
    const primaryStore = createInMemoryEventStore();
    const secondaryStore = createInMemoryEventStore();
    channel = new Channel('prio', {
      replay: { enabled: true, eventStore: secondaryStore },
      eventPersistence: { enabled: true, store: primaryStore }, // 优先
    });

    channel.publish('user:login', { userId: '789' });
    await new Promise((r) => setTimeout(r, 5));

    expect(primaryStore.count()).toBe(1); // 写入主存储
    expect(secondaryStore.count()).toBe(0); // 快捷存储未用
  });

  it('should not persist when neither configured (backward compatible)', async () => {
    channel = new Channel('plain', { replay: { enabled: true } });

    channel.publish('user:login', { userId: '123' });
    await new Promise((r) => setTimeout(r, 5));

    // 无外部存储：仅内存缓冲（getRecordedEvents），无 store 调用
    expect(channel.getRecordedEvents()).toHaveLength(1);
    expect(channel.isPersistenceEnabled()).toBe(false);
  });

  it('isPersistenceEnabled reflects store configuration', () => {
    channel = new Channel('check', {
      eventPersistence: { enabled: true, store: createInMemoryEventStore() },
    });
    expect(channel.isPersistenceEnabled()).toBe(true);

    const plain = new Channel('check2');
    expect(plain.isPersistenceEnabled()).toBe(false);
    plain.clear();
  });

  it('loadPersistedEvents reads from store', async () => {
    const store = createInMemoryEventStore();
    store.save({ event: 'user:login', payload: { userId: 'restored' }, timestamp: 1, sequence: 1 });

    channel = new Channel('restore', {
      eventPersistence: { enabled: true, store },
    });

    const events = await channel.loadPersistedEvents();
    expect(events).toHaveLength(1);
    expect(events[0].payload).toEqual({ userId: 'restored' });
  });

  it('loadPersistedEvents honors limit', async () => {
    const store = createInMemoryEventStore();
    for (let i = 0; i < 5; i++) {
      store.save({ event: 'user:login', payload: { i }, timestamp: i, sequence: i });
    }

    channel = new Channel('limit', { eventPersistence: { enabled: true, store } });
    const recent = await channel.loadPersistedEvents(2);
    expect(recent).toHaveLength(2);
  });

  it('loadPersistedEvents returns empty when no store', async () => {
    channel = new Channel('nostore');
    expect(await channel.loadPersistedEvents()).toEqual([]);
  });

  it('loadPersistedEvents returns empty when store.load throws', async () => {
    const failingStore: EventStore = {
      save: () => {},
      load: () => { throw new Error('load broken'); },
      clear: () => {},
    };
    channel = new Channel('failload', { eventPersistence: { enabled: true, store: failingStore } });

    expect(await channel.loadPersistedEvents()).toEqual([]); // 静默回退
  });

  it('clearPersistedEvents clears both memory buffer and store', async () => {
    const store = createInMemoryEventStore();
    channel = new Channel('clearall', {
      replay: { enabled: true },
      eventPersistence: { enabled: true, store },
    });

    channel.publish('user:login', { userId: '123' });
    await new Promise((r) => setTimeout(r, 5));
    expect(channel.getRecordedEvents()).toHaveLength(1);
    expect(store.count()).toBe(1);

    await channel.clearPersistedEvents();

    expect(channel.getRecordedEvents()).toHaveLength(0); // 内存缓冲已清
    expect(store.count()).toBe(0); // 外部存储已清
  });

  it('countPersistedEvents delegates to store.count', async () => {
    const store = createInMemoryEventStore();
    channel = new Channel('count', { eventPersistence: { enabled: true, store } });

    channel.publish('user:login', { userId: '123' });
    await new Promise((r) => setTimeout(r, 5));

    expect(await channel.countPersistedEvents()).toBe(1);
  });

  it('countPersistedEvents returns undefined when store lacks count', async () => {
    const noCountStore: EventStore = {
      save: () => {},
      load: () => [],
      clear: () => {},
      // 无 count
    };
    channel = new Channel('nocount', { eventPersistence: { enabled: true, store: noCountStore } });

    expect(await channel.countPersistedEvents()).toBeUndefined();
  });

  describe('持久化错误策略', () => {
    it('onError=log should not throw (default)', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation();
      const failingStore: EventStore = {
        save: () => { throw new Error('save broken'); },
        load: () => [],
        clear: () => {},
      };
      channel = new Channel('logerr', {
        replay: { enabled: true },
        eventPersistence: { enabled: true, store: failingStore, onError: 'log' },
      });

      // 持久化失败不中断 publish（事件仍录制到内存缓冲）
      expect(() => channel.publish('user:login', { userId: '123' })).not.toThrow();
      await new Promise((r) => setTimeout(r, 5));
      expect(channel.getRecordedEvents()).toHaveLength(1); // 内存录制不受影响

      errorSpy.mockRestore();
    });

    it('onError=ignore should silently swallow', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation();
      const failingStore: EventStore = {
        save: () => { throw new Error('save broken'); },
        load: () => [],
        clear: () => {},
      };
      channel = new Channel('ignoreerr', {
        replay: { enabled: true },
        eventPersistence: { enabled: true, store: failingStore, onError: 'ignore' },
      });

      expect(() => channel.publish('user:login', { userId: '123' })).not.toThrow();
      await new Promise((r) => setTimeout(r, 5));
      expect(errorSpy).not.toHaveBeenCalled(); // 静默

      errorSpy.mockRestore();
    });

    it('onError=throw should surface BridgeError for sync save failure', async () => {
      const failingStore: EventStore = {
        save: () => { throw new Error('save broken'); },
        load: () => [],
        clear: () => {},
      };
      channel = new Channel('throwerr', {
        replay: { enabled: true },
        eventPersistence: { enabled: true, store: failingStore, onError: 'throw' },
      });

      // throw 策略：同步 save 失败抛出 BridgeError
      expect(() => channel.publish('user:login', { userId: '123' })).toThrow();
    });

    it('async store rejection should be handled per onError policy', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation();
      const asyncFailingStore: EventStore = {
        save: () => Promise.reject(new Error('async save broken')),
        load: () => [],
        clear: () => {},
      };
      channel = new Channel('asyncerr', {
        replay: { enabled: true },
        eventPersistence: { enabled: true, store: asyncFailingStore, onError: 'log' },
      });

      // 异步 rejection：fire-and-forget，不中断 publish，错误按 log 策略记录
      expect(() => channel.publish('user:login', { userId: '123' })).not.toThrow();
      await new Promise((r) => setTimeout(r, 10));

      errorSpy.mockRestore();
    });
  });

  it('should record middleware-transformed payload to store', async () => {
    const store = createInMemoryEventStore();
    channel = new Channel('transform', {
      replay: { enabled: true },
      eventPersistence: { enabled: true, store },
      middleware: [
        { name: 'enrich', fn: (ctx) => { (ctx.payload as any).enriched = true; }, priority: 0 },
      ],
    });

    channel.publish('user:login', { userId: '123' });
    await new Promise((r) => setTimeout(r, 10)); // 中间件管道异步

    const loaded = store.load();
    expect(loaded[0].payload).toEqual({ userId: '123', enriched: true }); // 录制转换后载荷
  });

  it('should not persist middleware-stopped events', async () => {
    const store = createInMemoryEventStore();
    channel = new Channel('stopped', {
      replay: { enabled: true },
      eventPersistence: { enabled: true, store },
      middleware: [
        { name: 'blocker', fn: (ctx) => { ctx.stopped = true; }, priority: 0 },
      ],
    });

    channel.publish('user:login', { userId: '123' });
    await new Promise((r) => setTimeout(r, 10));

    expect(store.count()).toBe(0); // 短路事件不持久化
    expect(channel.getRecordedEvents()).toHaveLength(0);
  });
});

describe('Channel 事件过滤链', () => {
  let channel: Channel<TestEvents>;

  afterEach(() => {
    channel?.clear();
  });

  describe('注册管理', () => {
    it('should add filter and return unregister function', () => {
      channel = new Channel('filters');
      const off = channel.addFilter('f1', (payload) => true);

      expect(channel.getFilters()).toHaveLength(1);
      expect(channel.getFilters()[0].name).toBe('f1');

      off();
      expect(channel.getFilters()).toHaveLength(0);
    });

    it('should register initial filters via config', () => {
      channel = new Channel('init', {
        filters: [
          { name: 'a', fn: () => true, priority: 1 },
          { name: 'b', fn: () => true, priority: 0 },
        ],
      });

      const names = channel.getFilters().map((f) => f.name);
      expect(names).toEqual(['b', 'a']); // 按优先级排序（0 < 1）
    });

    it('should override same-name filter preserving priority and stats', async () => {
      channel = new Channel('override');
      channel.addFilter('dup', () => false, 5);

      // 执行一次产生统计（过滤链路由异步管道，需等待执行完成）
      channel.subscribe('user:login', () => {});
      channel.publish('user:login', { userId: '1' });
      await new Promise((r) => setTimeout(r, 10));

      const before = channel.getFilters()[0];
      expect(before.executedCount).toBeGreaterThanOrEqual(1);

      // 同名覆盖：保留优先级与统计
      channel.addFilter('dup', () => true, 99);
      expect(channel.getFilters()).toHaveLength(1); // 仍 1 个（覆盖非新增）
      expect(channel.getFilters()[0].priority).toBe(5); // 保留原优先级
      expect(channel.getFilters()[0].executedCount).toBe(before.executedCount); // 统计保留
    });

    it('should remove filter by name', () => {
      channel = new Channel('remove');
      channel.addFilter('temp', () => true);

      expect(channel.removeFilter('temp')).toBe(true);
      expect(channel.removeFilter('nonexistent')).toBe(false);
      expect(channel.getFilters()).toHaveLength(0);
    });

    it('should enable/disable individual filter', () => {
      channel = new Channel('toggle');
      channel.addFilter('toggle-me', () => false);

      channel.setFilterEnabled('toggle-me', false);
      expect(channel.getFilters()[0].enabled).toBe(false);

      channel.setFilterEnabled('toggle-me', true);
      expect(channel.getFilters()[0].enabled).toBe(true);
    });

    it('should clear all filters', () => {
      channel = new Channel('clearall');
      channel.addFilter('a', () => true);
      channel.addFilter('b', () => true);

      channel.clearFilters();
      expect(channel.getFilters()).toHaveLength(0);
    });
  });

  describe('publish 集成（放行/拒绝）', () => {
    it('should allow event when all filters pass', (done) => {
      channel = new Channel('allow');
      channel.addFilter('pass', (payload) => (payload as any).userId === '123');

      channel.subscribe('user:login', (payload) => {
        expect(payload.userId).toBe('123');
        done();
      });

      channel.publish('user:login', { userId: '123' });
    });

    it('should reject event when any filter returns false (drops dispatch)', (done) => {
      channel = new Channel('reject');
      channel.addFilter('tenant', (payload) => (payload as any).tenantId === 'my-tenant');

      let handlerCalled = false;
      channel.subscribe('user:login', () => { handlerCalled = true; });

      channel.publish('user:login', { userId: '123', tenantId: 'other' });

      setTimeout(() => {
        expect(handlerCalled).toBe(false); // 拒绝：监听器未执行
        done();
      }, 10);
    });

    it('should short-circuit subsequent filters after first rejection', (done) => {
      channel = new Channel('shortcircuit');
      const secondFilter = jest.fn(() => true);

      channel.addFilter('first-reject', () => false, 0);
      channel.addFilter('second', secondFilter, 1);

      channel.subscribe('user:login', () => {});
      channel.publish('user:login', { userId: '123' });

      setTimeout(() => {
        expect(secondFilter).not.toHaveBeenCalled(); // 短路：第二个过滤未执行
        done();
      }, 10);
    });

    it('should execute filters in priority order', (done) => {
      channel = new Channel('order');
      const order: string[] = [];

      channel.addFilter('second', (payload) => { order.push('second'); return true; }, 2);
      channel.addFilter('first', (payload) => { order.push('first'); return true; }, 1);
      channel.addFilter('third', (payload) => { order.push('third'); return true; }, 3);

      channel.subscribe('user:login', () => {
        expect(order).toEqual(['first', 'second', 'third']);
        done();
      });

      channel.publish('user:login', { userId: '123' });
    });

    it('should skip disabled filters', (done) => {
      channel = new Channel('skip-disabled');
      const disabledFilter = jest.fn(() => false);

      channel.addFilter('disabled', disabledFilter, 0);
      channel.setFilterEnabled('disabled', false);
      channel.addFilter('enabled', () => true, 1);

      channel.subscribe('user:login', () => {
        expect(disabledFilter).not.toHaveBeenCalled(); // 禁用过滤未执行
        done();
      });

      channel.publish('user:login', { userId: '123' });
    });

    it('should reject when filter throws (safe-side: no pass on uncertainty)', (done) => {
      channel = new Channel('throw-filter');
      channel.addFilter('bad', () => { throw new Error('filter broken'); });

      let handlerCalled = false;
      channel.subscribe('user:login', () => { handlerCalled = true; });

      channel.publish('user:login', { userId: '123' });

      setTimeout(() => {
        expect(handlerCalled).toBe(false); // 抛错视为拒绝（安全侧）
        done();
      }, 10);
    });

    it('should support async filters (pause chain until resolve)', (done) => {
      channel = new Channel('async-filter');
      const order: string[] = [];

      channel.addFilter('async-slow', async (payload) => {
        await new Promise((r) => setTimeout(r, 10));
        order.push('async-done');
        return true;
      }, 0);
      channel.addFilter('sync-after', (payload) => { order.push('sync-after'); return true; }, 1);

      channel.subscribe('user:login', () => {
        expect(order).toEqual(['async-done', 'sync-after']); // 异步顺序保证
        done();
      });

      channel.publish('user:login', { userId: '123' });
    });

    it('should pass event name to filter function', (done) => {
      channel = new Channel('event-name');
      let capturedEvent = '';

      channel.addFilter('capture', (payload, event) => {
        capturedEvent = event;
        return true;
      });

      channel.subscribe('user:login', () => {
        expect(capturedEvent).toBe('user:login');
        done();
      });

      channel.publish('user:login', { userId: '123' });
    });

    it('should track executedCount and rejectedCount stats', (done) => {
      channel = new Channel('stats');
      channel.addFilter('counted', (payload) => (payload as any).allow);

      channel.subscribe('user:login', () => {});
      channel.publish('user:login', { userId: '1', allow: true } as any);
      channel.publish('user:login', { userId: '2', allow: false } as any);

      setTimeout(() => {
        const filter = channel.getFilters()[0];
        expect(filter.executedCount).toBe(2);
        expect(filter.rejectedCount).toBe(1); // 一次拒绝
        done();
      }, 10);
    });
  });

  describe('过滤链与中间件/录制交互', () => {
    it('should filter see middleware-transformed payload', (done) => {
      channel = new Channel('mw-filter', {
        middleware: [
          { name: 'enrich', fn: (ctx) => { (ctx.payload as any).role = 'admin'; }, priority: 0 },
        ],
      });

      // 过滤链基于转换后的 payload 判定
      channel.addFilter('admin-only', (payload) => (payload as any).role === 'admin');

      let handlerCalled = false;
      channel.subscribe('user:login', () => { handlerCalled = true; });

      // 中间件附加 role=admin → 过滤放行
      channel.publish('user:login', { userId: '123' });

      setTimeout(() => {
        expect(handlerCalled).toBe(true); // 中间件转换后过滤通过
        done();
      }, 10);
    });

    it('should not record rejected events to replay buffer', (done) => {
      channel = new Channel('reject-record', { replay: { enabled: true } });
      channel.addFilter('deny-all', () => false);

      channel.publish('user:login', { userId: '123' });

      setTimeout(() => {
        // 拒绝事件不进入回放历史（未到达任何监听器）
        expect(channel.getRecordedEvents()).toHaveLength(0);
        done();
      }, 10);
    });

    it('should not persist rejected events to store', async () => {
      const store = createInMemoryEventStore();
      channel = new Channel('reject-persist', {
        replay: { enabled: true },
        eventPersistence: { enabled: true, store },
      });
      channel.addFilter('deny-all', () => false);

      channel.publish('user:login', { userId: '123' });
      await new Promise((r) => setTimeout(r, 10));

      expect(store.count()).toBe(0); // 拒绝事件不持久化
    });

    it('should record allowed events after filter pass', (done) => {
      channel = new Channel('allow-record', { replay: { enabled: true } });
      channel.addFilter('allow', (payload) => (payload as any).userId === '123');

      channel.subscribe('user:login', () => {});
      channel.publish('user:login', { userId: '123' });

      setTimeout(() => {
        expect(channel.getRecordedEvents()).toHaveLength(1); // 放行事件录制
        done();
      }, 10);
    });
  });

  describe('零开销保证（无过滤链）', () => {
    it('should publish synchronously when no middleware/filters (v0.2.x semantics)', () => {
      channel = new Channel('sync-only');
      let syncCalled = false;

      channel.subscribe('user:login', () => { syncCalled = true; });
      channel.publish('user:login', { userId: '123' });

      // 无管道：同步分发（handler 在 publish 调用栈内被发起）
      expect(syncCalled).toBe(true);
    });

    it('should route to async pipe when only filters configured (no middleware)', (done) => {
      channel = new Channel('filter-only');
      channel.addFilter('f', () => true);

      channel.subscribe('user:login', () => {
        // 有过滤链 → 异步管道（过滤函数可能异步）
        done();
      });

      channel.publish('user:login', { userId: '123' });
    });
  });
});