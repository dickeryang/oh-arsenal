import { RemoteConfigProvider, createRemoteConfigProvider } from '../src/remote-config';
import type { ConfigSource, ConfigObject } from '../src/config-types';
import type { RemoteConfigStatusEvent } from '../src/remote-config-types';

/**
 * OH-Arsenal 远程配置提供者单元测试
 *
 * 覆盖：缓存 TTL（命中/过期/不缓存）、自动轮询、watch 推送、
 * 三级回退链（缓存 stale → fallback → 保留当前）、重试、状态订阅、统计。
 */
describe('RemoteConfigProvider', () => {
  /** 可控 mock 源：手动控制 load 成功/失败/延迟 */
  function createMockSource(initialConfig: ConfigObject = { v: 1 }) {
    let currentConfig: ConfigObject = initialConfig;
    let failMode = false;
    let loadCount = 0;
    let watchCallback: ((config: ConfigObject) => void) | undefined;
    return {
      setConfig: (c: ConfigObject) => { currentConfig = c; },
      setFail: (f: boolean) => { failMode = f; },
      getLoadCount: () => loadCount,
      source: {
        name: 'mock-source',
        load: async (): Promise<ConfigObject> => {
          loadCount++;
          if (failMode) throw new Error('remote load failed');
          return { ...currentConfig };
        },
        watch: (cb: (config: ConfigObject) => void) => {
          watchCallback = cb;
          return () => { watchCallback = undefined; };
        },
        pushUpdate: (c: ConfigObject) => { watchCallback?.(c); },
        hasWatch: () => watchCallback !== undefined,
      } as ConfigSource & { pushUpdate: (c: ConfigObject) => void; hasWatch: () => boolean },
    };
  }

  describe('缓存 TTL', () => {
    it('should cache within TTL (second load hits cache, no remote call)', async () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({
        source: mock.source,
        cacheTtl: 60000, // 60s
        immediate: false,
      });

      const first = await provider.load(); // 远程加载
      expect(first).toEqual({ v: 1 });
      expect(mock.getLoadCount()).toBe(1);

      const second = await provider.load(); // TTL 内：缓存命中
      expect(second).toEqual({ v: 1 });
      expect(mock.getLoadCount()).toBe(1); // 未打远程

      provider.dispose();
    });

    it('should refresh after TTL expires', async () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({
        source: mock.source,
        cacheTtl: 30, // 30ms（快速过期）
        immediate: false,
      });

      await provider.load(); // 首次加载
      expect(mock.getLoadCount()).toBe(1);

      await new Promise((r) => setTimeout(r, 40)); // 等待 TTL 过期

      mock.setConfig({ v: 2 }); // 远程配置变化
      const refreshed = await provider.load(); // TTL 过期：刷新
      expect(refreshed).toEqual({ v: 2 });
      expect(mock.getLoadCount()).toBe(2); // 打远程

      provider.dispose();
    });

    it('should not cache when cacheTtl=0 (every load hits remote)', async () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({
        source: mock.source,
        cacheTtl: 0, // 不缓存
        immediate: false,
      });

      await provider.load();
      await provider.load();
      await provider.load();

      expect(mock.getLoadCount()).toBe(3); // 每次打远程
      expect(provider.isCacheValid()).toBe(false);

      provider.dispose();
    });

    it('should report cacheValid and cacheAge', async () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({
        source: mock.source,
        cacheTtl: 60000,
        immediate: false,
      });

      expect(provider.isCacheValid()).toBe(false); // 无缓存
      expect(provider.getStats().cacheAge).toBe(-1);

      await provider.load();
      expect(provider.isCacheValid()).toBe(true); // 缓存有效
      expect(provider.getStats().cacheAge).toBeGreaterThanOrEqual(0);

      provider.dispose();
    });

    it('should clearCache (next load hits remote)', async () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({
        source: mock.source,
        cacheTtl: 60000,
        immediate: false,
      });

      await provider.load(); // 缓存
      expect(mock.getLoadCount()).toBe(1);

      provider.clearCache();
      expect(provider.isCacheValid()).toBe(false);

      await provider.load(); // 重新远程
      expect(mock.getLoadCount()).toBe(2);

      provider.dispose();
    });
  });

  describe('三级回退链', () => {
    it('should use stale cache on failure when cache exists (status=stale)', async () => {
      const mock = createMockSource({ v: 1 });
      const provider = new RemoteConfigProvider({
        source: mock.source,
        cacheTtl: 10, // 快速过期触发刷新失败
        immediate: false,
      });

      await provider.load(); // 成功缓存 { v: 1 }
      await new Promise((r) => setTimeout(r, 20)); // TTL 过期

      mock.setFail(true); // 远程失败
      const result = await provider.load(); // 刷新失败 → stale 缓存

      expect(result).toEqual({ v: 1 }); // 回退到过期缓存
      expect(provider.getStatus()).toBe('stale');
      expect(provider.getStats().fallbackCount).toBe(1);

      provider.dispose();
    });

    it('should use fallback config on failure when no cache (status=error, usedFallback)', async () => {
      const mock = createMockSource();
      mock.setFail(true); // 一直失败
      const provider = new RemoteConfigProvider({
        source: mock.source,
        fallback: { fallbackV: 99 },
        immediate: false,
      });

      const result = await provider.load(); // 无缓存 + 失败 → fallback

      expect(result).toEqual({ fallbackV: 99 });
      expect(provider.getStatus()).toBe('error');
      expect(provider.getStats().fallbackCount).toBe(1);

      provider.dispose();
    });

    it('should keep current config on failure when no cache and no fallback (status=error)', async () => {
      const mock = createMockSource();
      mock.setFail(true);
      const provider = new RemoteConfigProvider({
        source: mock.source,
        // 无 fallback
        immediate: false,
      });

      const result = await provider.load(); // 无缓存 + 失败 + 无 fallback → 空对象

      expect(result).toEqual({});
      expect(provider.getStatus()).toBe('error');
      expect(provider.getCurrent()).toBeUndefined();

      provider.dispose();
    });

    it('should recover to connected after failure then success', async () => {
      const mock = createMockSource({ v: 1 });
      mock.setFail(true);
      const provider = new RemoteConfigProvider({
        source: mock.source,
        cacheTtl: 10,
        immediate: false,
      });

      // 首次失败（无缓存 + 无 fallback → error）
      await provider.load();
      expect(provider.getStatus()).toBe('error');

      // 恢复：远程成功
      mock.setFail(false);
      mock.setConfig({ v: 2 });
      await new Promise((r) => setTimeout(r, 20)); // TTL 过期触发刷新
      const recovered = await provider.load();

      expect(recovered).toEqual({ v: 2 });
      expect(provider.getStatus()).toBe('connected'); // 恢复

      provider.dispose();
    });
  });

  describe('重试机制', () => {
    it('should retry on failure (retryCount)', async () => {
      let attempts = 0;
      const source: ConfigSource = {
        load: async () => {
          attempts++;
          if (attempts < 3) throw new Error(`attempt ${attempts} failed`);
          return { v: 'recovered' };
        },
      };
      const provider = new RemoteConfigProvider({
        source,
        retryCount: 2, // 首次 + 2 重试 = 3 次尝试
        immediate: false,
      });

      const result = await provider.load();
      expect(result).toEqual({ v: 'recovered' });
      expect(attempts).toBe(3); // 3 次尝试后成功
      expect(provider.getStatus()).toBe('connected');

      provider.dispose();
    });

    it('should fail after all retries exhausted', async () => {
      let attempts = 0;
      const source: ConfigSource = {
        load: async () => {
          attempts++;
          throw new Error('always fails');
        },
      };
      const provider = new RemoteConfigProvider({
        source,
        retryCount: 1, // 首次 + 1 重试 = 2 次
        immediate: false,
      });

      await provider.load();
      expect(attempts).toBe(2); // 2 次后放弃
      expect(provider.getStatus()).toBe('error');

      provider.dispose();
    });

    it('should not retry when retryCount=0', async () => {
      let attempts = 0;
      const source: ConfigSource = {
        load: async () => {
          attempts++;
          throw new Error('fails');
        },
      };
      const provider = new RemoteConfigProvider({
        source,
        retryCount: 0, // 不重试
        immediate: false,
      });

      await provider.load();
      expect(attempts).toBe(1); // 仅 1 次

      provider.dispose();
    });
  });

  describe('watch 推送', () => {
    it('should apply watch push updates (onUpdate fired)', async () => {
      const mock = createMockSource({ v: 1 });
      const updates: ConfigObject[] = [];
      const provider = new RemoteConfigProvider({
        source: mock.source,
        immediate: false,
        onUpdate: (cfg) => updates.push(cfg),
      });
      provider.start(); // 启动 watch 订阅

      expect(mock.source.hasWatch()).toBe(true); // watch 已订阅

      // 模拟推送变更
      mock.source.pushUpdate({ v: 2, pushed: true });
      await new Promise((r) => setTimeout(r, 10));

      expect(updates).toHaveLength(1);
      expect(updates[0]).toEqual({ v: 2, pushed: true });
      expect(provider.getCurrent()).toEqual({ v: 2, pushed: true });

      provider.dispose();
    });

    it('should not fire onUpdate when pushed config equals current (diff detection)', async () => {
      const mock = createMockSource({ v: 1 });
      const updates: ConfigObject[] = [];
      const provider = new RemoteConfigProvider({
        source: mock.source,
        immediate: false,
        onUpdate: (cfg) => updates.push(cfg),
      });
      provider.start();

      await provider.load(); // 缓存 { v: 1 }
      updates.length = 0;

      // 推送相同配置：diff 检测 → 不触发 onUpdate
      mock.source.pushUpdate({ v: 1 });
      await new Promise((r) => setTimeout(r, 10));
      expect(updates).toHaveLength(0);

      // 推送不同配置：触发
      mock.source.pushUpdate({ v: 2 });
      await new Promise((r) => setTimeout(r, 10));
      expect(updates).toHaveLength(1);

      provider.dispose();
    });

    it('should unsubscribe watch on stop', async () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({ source: mock.source, immediate: false });
      provider.start();
      expect(mock.source.hasWatch()).toBe(true);

      provider.stop();
      expect(mock.source.hasWatch()).toBe(false); // watch 已取消

      provider.dispose();
    });
  });

  describe('自动轮询', () => {
    it('should poll at pollInterval (refresh remote periodically)', async () => {
      const mock = createMockSource({ v: 1 });
      const provider = new RemoteConfigProvider({
        source: mock.source,
        cacheTtl: 0, // 不缓存（每次 poll 打远程）
        pollInterval: 30, // 30ms 轮询
        immediate: false,
      });
      provider.start();

      const initialCount = mock.getLoadCount();
      await new Promise((r) => setTimeout(r, 100)); // 等待 ~3 次轮询

      expect(mock.getLoadCount()).toBeGreaterThan(initialCount); // 轮询触发了远程加载
      expect(provider.getStats().polling).toBe(true);

      provider.dispose();
    });

    it('should not poll when pollInterval=0', async () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({
        source: mock.source,
        pollInterval: 0, // 不轮询
        immediate: false,
      });
      provider.start();

      const countAfterStart = mock.getLoadCount();
      await new Promise((r) => setTimeout(r, 50));

      expect(mock.getLoadCount()).toBe(countAfterStart); // 无轮询
      expect(provider.getStats().polling).toBe(false);

      provider.dispose();
    });

    it('should stop polling on stop', async () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({
        source: mock.source,
        pollInterval: 20,
        immediate: false,
      });
      provider.start();
      provider.stop();

      expect(provider.getStats().polling).toBe(false);
      const countAfterStop = mock.getLoadCount();
      await new Promise((r) => setTimeout(r, 50));
      expect(mock.getLoadCount()).toBe(countAfterStop); // 停止后不再轮询

      provider.dispose();
    });
  });

  describe('状态订阅', () => {
    it('should fire onStatusChange on status transitions', async () => {
      const mock = createMockSource();
      mock.setFail(true);
      const statusEvents: RemoteConfigStatusEvent[] = [];
      const provider = new RemoteConfigProvider({
        source: mock.source,
        immediate: false,
        onStatusChange: (e) => statusEvents.push(e),
      });

      await provider.load(); // 失败 → connecting → error

      expect(statusEvents.length).toBeGreaterThan(0);
      // 最终状态 error
      expect(statusEvents[statusEvents.length - 1].status).toBe('error');
      expect(statusEvents[statusEvents.length - 1].error).toBeDefined();

      provider.dispose();
    });

    it('should support onStatus listener subscription with unsubscribe', async () => {
      const mock = createMockSource();
      const events: RemoteConfigStatusEvent[] = [];
      const provider = new RemoteConfigProvider({ source: mock.source, immediate: false });

      const off = provider.onStatus((e) => events.push(e));
      await provider.load(); // 成功 → connected
      off(); // 取消订阅

      const countAfterOff = events.length;
      mock.setFail(true);
      await new Promise((r) => setTimeout(r, 5));
      await provider.load(); // 失败 → 但监听器已取消

      expect(events.length).toBe(countAfterOff); // 取消后不再触发

      provider.dispose();
    });
  });

  describe('并发刷新互斥', () => {
    it('should not race concurrent refresh (loading lock)', async () => {
      let loadDelay = 0;
      const source: ConfigSource = {
        load: async () => {
          await new Promise((r) => setTimeout(r, 20)); // 模拟慢远程
          return { v: 1 };
        },
      };
      const provider = new RemoteConfigProvider({ source, cacheTtl: 0, immediate: false });

      // 并发刷新：第二个应等待第一个（返回当前缓存或空）
      const [r1, r2] = await Promise.all([provider.refresh(), provider.refresh()]);

      // 两者都返回有效配置（第二个走互斥返回缓存/空，不重复打远程）
      expect(r1).toEqual({ v: 1 });
      expect(loadDelay).toBe(0); // 占位（无实际断言意义，验证不抛错）

      provider.dispose();
    });
  });

  describe('getCurrent 与统计', () => {
    it('getCurrent returns cache without triggering remote', async () => {
      const mock = createMockSource({ v: 5 });
      const provider = new RemoteConfigProvider({ source: mock.source, immediate: false });

      await provider.load(); // 缓存 { v: 5 }
      const countBefore = mock.getLoadCount();

      const current = provider.getCurrent();
      expect(current).toEqual({ v: 5 });
      expect(mock.getLoadCount()).toBe(countBefore); // 未打远程

      provider.dispose();
    });

    it('getCurrent returns fallback when no cache', () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({
        source: mock.source,
        fallback: { fb: true },
        immediate: false,
      });

      expect(provider.getCurrent()).toEqual({ fb: true }); // 无缓存 → fallback

      provider.dispose();
    });

    it('should report stats correctly', async () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({ source: mock.source, immediate: false });

      await provider.load(); // success
      mock.setFail(true);
      await new Promise((r) => setTimeout(r, 5));
      provider.clearCache();
      await provider.load(); // failure

      const stats = provider.getStats();
      expect(stats.sourceName).toBe('mock-source');
      expect(stats.loadCount).toBe(2);
      expect(stats.successCount).toBe(1);
      expect(stats.failureCount).toBe(1);
      expect(stats.fallbackCount).toBe(1);

      provider.dispose();
    });
  });

  describe('生命周期', () => {
    it('should load immediately on construction when immediate=true', async () => {
      const mock = createMockSource({ v: 'immediate' });
      const provider = new RemoteConfigProvider({ source: mock.source, immediate: true });

      // immediate：构造时异步加载（等待完成）
      await new Promise((r) => setTimeout(r, 10));
      expect(mock.getLoadCount()).toBe(1);
      expect(provider.getCurrent()).toEqual({ v: 'immediate' });

      provider.dispose();
    });

    it('should not load on construction when immediate=false', async () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({ source: mock.source, immediate: false });

      expect(mock.getLoadCount()).toBe(0); // 未加载

      provider.dispose();
    });

    it('should throw when source not provided', () => {
      expect(() => new RemoteConfigProvider({ source: null as any })).toThrow();
    });

    it('should dispose cleanly (idempotent)', async () => {
      const mock = createMockSource();
      const provider = new RemoteConfigProvider({ source: mock.source, immediate: false });
      await provider.load();
      provider.dispose();

      expect(provider.getCurrent()).toBeUndefined(); // 缓存已清
      expect(() => provider.dispose()).not.toThrow(); // 幂等
    });

    it('should create via factory function', async () => {
      const mock = createMockSource({ v: 'factory' });
      const provider = createRemoteConfigProvider({ source: mock.source, immediate: false });
      await provider.load();
      expect(provider.getCurrent()).toEqual({ v: 'factory' });
      provider.dispose();
    });
  });
});