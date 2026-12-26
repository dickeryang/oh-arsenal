import { DevToolsImpl } from '../src/devtools';
import type {
  StoreLike,
  ContainerLike,
  EventBusLike,
  ChannelLike,
  PersistorLike,
  ProfilerDataSource,
} from '../src/devtools';

/**
 * Mock Store（模拟 oh-state StoreImpl 接口）
 */
class MockStore implements StoreLike {
  constructor(
    public state: Record<string, unknown>,
    public actions: string[] = [],
    public getters: string[] = [],
    public subscriberCount = 0
  ) {}

  getActions(): string[] {
    return this.actions;
  }

  getGetters(): string[] {
    return this.getters;
  }

  getSubscriberCount(): number {
    return this.subscriberCount;
  }

  subscribe(callback: () => void): () => void {
    void callback;
    return () => {};
  }
}

/**
 * Mock Container（模拟 oh-inject Container 接口）
 */
class MockContainer implements ContainerLike {
  constructor(
    public providerCount: number,
    public instanceCount: number,
    public resolveCount: number,
    public cacheHitRate: number,
    public providerNames: string[] = []
  ) {}

  getStats() {
    return {
      providerCount: this.providerCount,
      instanceCount: this.instanceCount,
      resolveCount: this.resolveCount,
      cacheHitRate: this.cacheHitRate,
    };
  }

  getProviderNames(): string[] {
    return this.providerNames;
  }
}

/**
 * Mock Channel（模拟 oh-bridge Channel 接口）
 */
class MockChannel implements ChannelLike {
  constructor(
    public count: number,
    public names: string[],
    public byEvent: Record<string, number> = {}
  ) {}

  listenerCount(): number {
    return this.count;
  }

  eventNames(): string[] {
    return this.names;
  }

  getListenersByEvent(): Record<string, number> {
    return this.byEvent;
  }
}

/**
 * Mock EventBus（模拟 oh-bridge EventBus 接口）
 */
class MockEventBus implements EventBusLike {
  constructor(
    public channelCountValue: number,
    public publishCountValue: number,
    public subscribeCountValue: number,
    public unsubscribeCountValue: number,
    public avgDurationValue: number,
    public channels: Map<string, ChannelLike> = new Map()
  ) {}

  getStats() {
    return {
      channelCount: this.channelCountValue,
      publishCount: this.publishCountValue,
      subscribeCount: this.subscribeCountValue,
      unsubscribeCount: this.unsubscribeCountValue,
      avgDuration: this.avgDurationValue,
    };
  }

  getChannelNames(): string[] {
    return Array.from(this.channels.keys());
  }

  getChannel(name: string): ChannelLike | undefined {
    return this.channels.get(name);
  }
}

/**
 * Mock Persistor（模拟 oh-persist Persistor 接口）
 */
class MockPersistor implements PersistorLike {
  constructor(
    public persistCountValue: number,
    public loadCountValue: number,
    public clearCountValue: number,
    public avgPersistDurationValue: number,
    public avgLoadDurationValue: number,
    public storageSizeValue: number,
    public config: { key?: string; adapter?: string; strategy?: string } = {}
  ) {}

  getStats() {
    return {
      persistCount: this.persistCountValue,
      loadCount: this.loadCountValue,
      clearCount: this.clearCountValue,
      avgPersistDuration: this.avgPersistDurationValue,
      avgLoadDuration: this.avgLoadDurationValue,
      storageSize: this.storageSizeValue,
    };
  }

  getConfig() {
    return this.config;
  }
}

/**
 * OH-Arsenal DevTools 单元测试
 */
describe('DevTools', () => {
  let devtools: DevToolsImpl;

  beforeEach(() => {
    devtools = new DevToolsImpl({ enabled: true, maxHistory: 5 });
  });

  afterEach(() => {
    devtools.dispose();
  });

  describe('Store 注册（oh-state）', () => {
    it('should register and snapshot a store', () => {
      const store = new MockStore({ count: 0 }, ['increment'], ['double'], 2);
      devtools.registerStore('counter', store);

      const snap = devtools.snapshot();

      expect(snap.modules.state).toHaveLength(1);
      expect(snap.modules.state![0].name).toBe('counter');
      expect(snap.modules.state![0].state).toEqual({ count: 0 });
      expect(snap.modules.state![0].actions).toEqual(['increment']);
      expect(snap.modules.state![0].getters).toEqual(['double']);
      expect(snap.modules.state![0].subscriberCount).toBe(2);
      expect(snap.registeredModules).toContain('state');
    });

    it('should deep-copy state to prevent panel mutation', () => {
      const store = new MockStore({ nested: { value: 1 } });
      devtools.registerStore('test', store);

      const snap = devtools.snapshot();
      const snapshotState = snap.modules.state![0].state;

      // 修改快照不应影响源状态
      (snapshotState.nested as { value: number }).value = 999;
      expect(store.state.nested).toEqual({ value: 1 });
    });

    it('should unregister a store', () => {
      const store = new MockStore({ count: 0 });
      devtools.registerStore('counter', store);
      devtools.unregisterStore('counter');

      const snap = devtools.snapshot();
      expect(snap.modules.state).toBeUndefined();
      expect(snap.registeredModules).not.toContain('state');
    });

    it('should handle multiple stores', () => {
      devtools.registerStore('counter', new MockStore({ count: 0 }));
      devtools.registerStore('user', new MockStore({ name: 'Alice' }));

      const snap = devtools.snapshot();
      expect(snap.modules.state).toHaveLength(2);
      const names = snap.modules.state!.map((s) => s.name);
      expect(names).toContain('counter');
      expect(names).toContain('user');
    });
  });

  describe('Container 注册（oh-inject）', () => {
    it('should register and snapshot a container', () => {
      const container = new MockContainer(3, 1, 5, 0.4, ['db', 'api', 'auth']);
      devtools.registerContainer('main', container);

      const snap = devtools.snapshot();

      expect(snap.modules.inject).toBeDefined();
      expect(snap.modules.inject!.providerCount).toBe(3);
      expect(snap.modules.inject!.instanceCount).toBe(1);
      expect(snap.modules.inject!.resolveCount).toBe(5);
      expect(snap.modules.inject!.cacheHitRate).toBe(0.4);
      expect(snap.modules.inject!.providerNames).toEqual(['db', 'api', 'auth']);
      expect(snap.registeredModules).toContain('inject');
    });

    it('should handle container without getProviderNames', () => {
      const container: ContainerLike = {
        getStats: () => ({
          providerCount: 1,
          instanceCount: 0,
          resolveCount: 0,
          cacheHitRate: 0,
        }),
      };
      devtools.registerContainer('minimal', container);

      const snap = devtools.snapshot();
      expect(snap.modules.inject!.providerNames).toEqual([]);
    });
  });

  describe('EventBus 注册（oh-bridge）', () => {
    it('should register and snapshot an event bus with channels', () => {
      const channel1 = new MockChannel(2, ['user:login', 'user:logout'], {
        'user:login': 1,
        'user:logout': 1,
      });
      const channel2 = new MockChannel(1, ['cart:updated'], { 'cart:updated': 1 });
      const eventBus = new MockEventBus(2, 10, 5, 3, 1.5, new Map([
        ['auth', channel1],
        ['cart', channel2],
      ]));
      devtools.registerEventBus('global', eventBus);

      const snap = devtools.snapshot();

      expect(snap.modules.bridge).toBeDefined();
      expect(snap.modules.bridge!.channelCount).toBe(2);
      expect(snap.modules.bridge!.publishCount).toBe(10);
      expect(snap.modules.bridge!.channels).toHaveLength(2);

      const authChannel = snap.modules.bridge!.channels.find((c) => c.name === 'auth');
      expect(authChannel!.listenerCount).toBe(2);
      expect(authChannel!.eventNames).toEqual(['user:login', 'user:logout']);
      expect(authChannel!.listenersByEvent).toEqual({ 'user:login': 1, 'user:logout': 1 });
    });

    it('should handle event bus without channels', () => {
      const eventBus = new MockEventBus(0, 0, 0, 0, 0, new Map());
      devtools.registerEventBus('empty', eventBus);

      const snap = devtools.snapshot();
      expect(snap.modules.bridge!.channelCount).toBe(0);
      expect(snap.modules.bridge!.channels).toEqual([]);
    });
  });

  describe('Persistor 注册（oh-persist）', () => {
    it('should register and snapshot a persistor', () => {
      const persistor = new MockPersistor(5, 3, 1, 2.5, 1.8, 1024, {
        key: 'user_store',
        adapter: 'preferences',
        strategy: 'lazy',
      });
      devtools.registerPersistor('user', persistor);

      const snap = devtools.snapshot();

      expect(snap.modules.persist).toHaveLength(1);
      expect(snap.modules.persist![0].key).toBe('user_store');
      expect(snap.modules.persist![0].adapter).toBe('preferences');
      expect(snap.modules.persist![0].strategy).toBe('lazy');
      expect(snap.modules.persist![0].persistCount).toBe(5);
      expect(snap.modules.persist![0].storageSize).toBe(1024);
      expect(snap.registeredModules).toContain('persist');
    });

    it('should handle persistor without config', () => {
      const persistor = new MockPersistor(0, 0, 0, 0, 0, 0);
      devtools.registerPersistor('minimal', persistor);

      const snap = devtools.snapshot();
      expect(snap.modules.persist![0].key).toBe('minimal'); // fallback to name
      expect(snap.modules.persist![0].adapter).toBe('unknown');
    });
  });

  describe('快照聚合', () => {
    it('should aggregate all registered modules', () => {
      devtools.registerStore('counter', new MockStore({ count: 0 }));
      devtools.registerContainer('main', new MockContainer(1, 0, 0, 0));
      devtools.registerEventBus('global', new MockEventBus(0, 0, 0, 0, 0));
      devtools.registerPersistor('user', new MockPersistor(0, 0, 0, 0, 0, 0));

      const snap = devtools.snapshot();

      expect(snap.registeredModules).toHaveLength(4);
      expect(snap.modules.inject).toBeDefined();
      expect(snap.modules.state).toBeDefined();
      expect(snap.modules.bridge).toBeDefined();
      expect(snap.modules.persist).toBeDefined();
      expect(snap.timestamp).toBeGreaterThan(0);
    });

    it('should return empty modules when nothing registered', () => {
      const snap = devtools.snapshot();

      expect(snap.registeredModules).toEqual([]);
      expect(snap.modules.inject).toBeUndefined();
      expect(snap.modules.state).toBeUndefined();
      expect(snap.modules.bridge).toBeUndefined();
      expect(snap.modules.persist).toBeUndefined();
    });

    it('should maintain history with maxHistory limit', () => {
      devtools.registerStore('counter', new MockStore({ count: 0 }));

      // 生成 10 个快照（maxHistory=5）
      for (let i = 0; i < 10; i++) {
        devtools.snapshot();
      }

      const history = devtools.getHistory();
      expect(history).toHaveLength(5);
      // 最新快照在最后
      expect(history[history.length - 1].timestamp).toBeGreaterThanOrEqual(history[0].timestamp);
    });

    it('should clear history on demand', () => {
      devtools.snapshot();
      devtools.snapshot();
      expect(devtools.getHistory()).toHaveLength(2);

      devtools.clearHistory();
      expect(devtools.getHistory()).toHaveLength(0);
    });
  });

  describe('订阅机制', () => {
    it('should notify listeners on register', () => {
      const listener = jest.fn();
      devtools.subscribe(listener);

      // subscribe 立即触发一次
      expect(listener).toHaveBeenCalledTimes(1);

      devtools.registerStore('counter', new MockStore({ count: 0 }));

      // register 触发第二次
      expect(listener).toHaveBeenCalledTimes(2);
    });

    it('should notify listeners on unregister', () => {
      const listener = jest.fn();
      devtools.registerStore('counter', new MockStore({ count: 0 }));
      devtools.subscribe(listener);
      listener.mockClear(); // 清除 subscribe 时的初始调用

      devtools.unregisterStore('counter');

      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('should support multiple listeners', () => {
      const listener1 = jest.fn();
      const listener2 = jest.fn();
      devtools.subscribe(listener1);
      devtools.subscribe(listener2);

      listener1.mockClear();
      listener2.mockClear();

      devtools.registerStore('counter', new MockStore({ count: 0 }));

      expect(listener1).toHaveBeenCalledTimes(1);
      expect(listener2).toHaveBeenCalledTimes(1);
    });

    it('should support unsubscribe', () => {
      const listener = jest.fn();
      const unsubscribe = devtools.subscribe(listener);
      listener.mockClear();

      unsubscribe();
      devtools.registerStore('counter', new MockStore({ count: 0 }));

      expect(listener).not.toHaveBeenCalled();
    });

    it('should not fail when listener throws', () => {
      const goodListener = jest.fn();
      devtools.subscribe(() => {
        throw new Error('listener error');
      });
      devtools.subscribe(goodListener);
      goodListener.mockClear();

      expect(() => {
        devtools.registerStore('counter', new MockStore({ count: 0 }));
      }).not.toThrow();

      expect(goodListener).toHaveBeenCalledTimes(1);
    });
  });

  describe('配置与生命周期', () => {
    it('should not register when disabled', () => {
      devtools.dispose();
      devtools = new DevToolsImpl({ enabled: false });

      devtools.registerStore('counter', new MockStore({ count: 0 }));

      const snap = devtools.snapshot();
      expect(snap.modules.state).toBeUndefined();
      expect(devtools.isEnabled()).toBe(false);
    });

    it('should update config on configure', () => {
      devtools.configure({ maxHistory: 10 });
      devtools.registerStore('counter', new MockStore({ count: 0 }));

      for (let i = 0; i < 15; i++) {
        devtools.snapshot();
      }

      expect(devtools.getHistory()).toHaveLength(10);
    });

    it('should dispose all registrations', () => {
      devtools.registerStore('counter', new MockStore({ count: 0 }));
      devtools.registerContainer('main', new MockContainer(1, 0, 0, 0));
      devtools.registerEventBus('global', new MockEventBus(0, 0, 0, 0, 0));
      devtools.registerPersistor('user', new MockPersistor(0, 0, 0, 0, 0, 0));

      devtools.dispose();

      const snap = devtools.snapshot();
      expect(snap.registeredModules).toEqual([]);
      expect(devtools.getHistory()).toHaveLength(0);
      expect(devtools.isEnabled()).toBe(true); // dispose 不改变 enabled
    });
  });

  describe('autoRefresh（自动刷新）', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should auto-refresh at configured interval', () => {
      const listener = jest.fn();
      devtools.dispose();
      devtools = new DevToolsImpl({ enabled: true, autoRefreshInterval: 1000 });
      devtools.subscribe(listener);
      listener.mockClear(); // 清除 subscribe 初始调用

      jest.advanceTimersByTime(3000);

      // 3 次自动刷新
      expect(listener).toHaveBeenCalledTimes(3);
    });

    it('should stop auto-refresh on stopAutoRefresh', () => {
      const listener = jest.fn();
      devtools.dispose();
      devtools = new DevToolsImpl({ enabled: true, autoRefreshInterval: 1000 });
      devtools.subscribe(listener);
      listener.mockClear();

      devtools.stopAutoRefresh();
      jest.advanceTimersByTime(3000);

      expect(listener).not.toHaveBeenCalled();
    });

    it('should restart auto-refresh on configure change', () => {
      const listener = jest.fn();
      devtools.dispose();
      devtools = new DevToolsImpl({ enabled: true });
      devtools.subscribe(listener);
      listener.mockClear();

      // 启动自动刷新
      devtools.configure({ autoRefreshInterval: 500 });
      jest.advanceTimersByTime(1000);
      expect(listener).toHaveBeenCalledTimes(2);

      // 停止自动刷新
      devtools.configure({ autoRefreshInterval: 0 });
      listener.mockClear();
      jest.advanceTimersByTime(1000);
      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe('Profiler 数据源接入', () => {
    /**
     * Mock Profiler（模拟 oh-core Profiler 的 ProfilerDataSource 接口）
     */
    class MockProfiler implements ProfilerDataSource {
      constructor(
        public enabledValue: boolean,
        private statsData: Array<{
          operation: string;
          module: string;
          count: number;
          avgDuration: number;
          minDuration: number;
          maxDuration: number;
          p95Duration: number;
          p99Duration: number;
          exceededCount: number;
          lastTimestamp: number;
        }> = [],
        private alertsData: Array<{
          operation: string;
          module: string;
          duration: number;
          threshold: number;
          excessRatio: number;
          timestamp: number;
          handled: boolean;
        }> = []
      ) {}

      isEnabled(): boolean {
        return this.enabledValue;
      }

      snapshot() {
        return {
          stats: this.statsData,
          alerts: this.alertsData,
          totalRecords: this.statsData.length,
          enabled: this.enabledValue,
          timestamp: Date.now(),
        };
      }
    }

    it('should include profiler data in snapshot when registered', () => {
      const profiler = new MockProfiler(true, [
        { operation: 'resolve:db', module: 'inject', count: 5, avgDuration: 1.2, minDuration: 0.5, maxDuration: 3, p95Duration: 2.5, p99Duration: 2.9, exceededCount: 0, lastTimestamp: Date.now() },
      ]);
      devtools.registerProfiler(profiler);

      const snap = devtools.snapshot();

      expect(snap.modules.profiler).toBeDefined();
      expect(snap.modules.profiler!.enabled).toBe(true);
      expect(snap.modules.profiler!.stats).toHaveLength(1);
      expect(snap.modules.profiler!.stats[0].operation).toBe('resolve:db');
      expect(snap.modules.profiler!.totalRecords).toBe(1);
      // registeredModules 应包含 profiler（与四业务模块一致的语义）
      expect(snap.registeredModules).toContain('profiler');
    });

    it('should exclude profiler from registeredModules when not registered', () => {
      const snap = devtools.snapshot();

      expect(snap.modules.profiler).toBeUndefined();
      expect(snap.registeredModules).not.toContain('profiler');
    });

    it('should remove profiler from registeredModules after unregisterProfiler()', () => {
      const profiler = new MockProfiler(true);
      devtools.registerProfiler(profiler);
      expect(devtools.snapshot().registeredModules).toContain('profiler');

      devtools.unregisterProfiler();

      const snap = devtools.snapshot();
      expect(snap.registeredModules).not.toContain('profiler');
      expect(snap.modules.profiler).toBeUndefined();
    });

    it('should exclude profiler data when profiler disabled', () => {
      const profiler = new MockProfiler(false);
      devtools.registerProfiler(profiler);

      const snap = devtools.snapshot();

      // 注册了但 isEnabled()=false → modules.profiler 仍为 undefined
      expect(snap.modules.profiler).toBeUndefined();
    });

    it('should unregister profiler on unregisterProfiler()', () => {
      const profiler = new MockProfiler(true);
      devtools.registerProfiler(profiler);
      expect(devtools.snapshot().modules.profiler).toBeDefined();

      devtools.unregisterProfiler();

      expect(devtools.snapshot().modules.profiler).toBeUndefined();
    });

    it('should clear profiler reference on dispose()', () => {
      const profiler = new MockProfiler(true);
      devtools.registerProfiler(profiler);

      devtools.dispose();

      // dispose 后 snapshot 仍可调用，但 profiler 数据不应出现
      const snap = devtools.snapshot();
      expect(snap.modules.profiler).toBeUndefined();
    });

    it('should not break snapshot when profiler.snapshot() throws', () => {
      const brokenProfiler = {
        isEnabled: () => true,
        snapshot: () => {
          throw new Error('profiler broken');
        },
      };
      devtools.registerProfiler(brokenProfiler);
      devtools.registerStore('counter', new MockStore({ count: 0 }));

      // Profiler 抛错不应影响其他模块快照
      expect(() => devtools.snapshot()).not.toThrow();
      const snap = devtools.snapshot();
      expect(snap.modules.state).toHaveLength(1);
      expect(snap.modules.profiler).toBeUndefined();
    });

    it('should include profiler alerts in snapshot', () => {
      const profiler = new MockProfiler(true, [], [
        { operation: 'slow:op', module: 'state', duration: 15, threshold: 5, excessRatio: 3, timestamp: Date.now(), handled: false },
      ]);
      devtools.registerProfiler(profiler);

      const snap = devtools.snapshot();

      expect(snap.modules.profiler!.alerts).toHaveLength(1);
      expect(snap.modules.profiler!.alerts[0].operation).toBe('slow:op');
      expect(snap.modules.profiler!.alerts[0].excessRatio).toBe(3);
    });

    it('should not register profiler when devtools disabled', () => {
      devtools.dispose();
      devtools = new DevToolsImpl({ enabled: false });

      const profiler = new MockProfiler(true);
      devtools.registerProfiler(profiler);

      expect(devtools.snapshot().modules.profiler).toBeUndefined();
    });
  });
});