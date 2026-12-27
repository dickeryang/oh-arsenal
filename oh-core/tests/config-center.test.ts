import { ConfigCenter, createConfigCenter } from '../src/config-center';
import type { ConfigSource, ConfigObject } from '../src/config-types';

/**
 * OH-Arsenal 配置中心单元测试
 *
 * 覆盖：多环境合并（layers/base/远程优先级）、点路径读取、
 * 环境切换、远程源（watch 推送/异步加载/失败容错）、变更订阅 diff、统计与生命周期。
 */
describe('ConfigCenter', () => {
  describe('多环境合并', () => {
    it('should merge base + default + current environment layers', () => {
      const config = new ConfigCenter({
        environment: 'production',
        base: { timeout: 5000, debug: false },
        layers: {
          default: { apiUrl: '/api', region: 'cn' },
          development: { apiUrl: 'http://dev.api', debug: true },
          production: { apiUrl: 'https://api.example.com', timeout: 10000 },
        },
      });

      // production 层最高：apiUrl/timeout 取 production，debug 取 development？否——debug 仅 development 层有，production 无 → 回退 base false
      expect(config.get('apiUrl')).toBe('https://api.example.com');
      expect(config.get('timeout')).toBe(10000); // production 覆盖 base
      expect(config.get('debug')).toBe(false);   // base（development 层不适用）
      expect(config.get('region')).toBe('cn');   // default 层
    });

    it('should default to development environment', () => {
      const config = new ConfigCenter({
        layers: {
          development: { mode: 'dev' },
          production: { mode: 'prod' },
        },
      });

      expect(config.getEnvironment()).toBe('development');
      expect(config.get('mode')).toBe('dev');
    });

    it('should fall back to default layer for unrecognized environment', () => {
      const config = new ConfigCenter({
        environment: 'canary',
        layers: {
          default: { tier: 'basic' },
          production: { tier: 'pro' },
        },
      });

      // canary 未定义层：default 层生效
      expect(config.get('tier')).toBe('basic');
    });

    it('should deep-merge nested objects across layers', () => {
      const config = new ConfigCenter({
        environment: 'production',
        base: { api: { url: '/base', timeout: 1000, retry: { count: 1 } } },
        layers: {
          production: { api: { url: 'https://api.example.com', retry: { count: 3, backoff: true } } },
        },
      });

      // 嵌套深合并：url 取 production，timeout 取 base，retry 深合并
      expect(config.get('api.url')).toBe('https://api.example.com');
      expect(config.get('api.timeout')).toBe(1000);
      expect(config.get('api.retry.count')).toBe(3);
      expect(config.get('api.retry.backoff')).toBe(true);
    });

    it('should override arrays (shallow replace, not merge)', () => {
      const config = new ConfigCenter({
        environment: 'production',
        base: { hosts: ['a', 'b', 'c'] },
        layers: {
          production: { hosts: ['x', 'y'] },
        },
      });

      // 数组浅替换：production 完全覆盖 base
      expect(config.get('hosts')).toEqual(['x', 'y']);
    });

    it('should not mutate input config objects', () => {
      const base: ConfigObject = { timeout: 5000 };
      const layers = { production: { timeout: 10000 } };
      const config = new ConfigCenter({ environment: 'production', base, layers });

      expect(config.get('timeout')).toBe(10000);
      expect(base.timeout).toBe(5000); // 入参未被修改
    });
  });

  describe('配置读取', () => {
    let config: ConfigCenter;

    beforeEach(() => {
      config = new ConfigCenter({
        environment: 'production',
        base: { timeout: 5000 },
        layers: {
          production: {
            apiUrl: 'https://api.example.com',
            api: { url: 'https://api.example.com/v1', timeout: 3000, retry: { count: 3 } },
          },
        },
      });
    });

    afterEach(() => {
      config.dispose();
    });

    it('should read top-level key', () => {
      expect(config.get('apiUrl')).toBe('https://api.example.com');
      expect(config.get('timeout')).toBe(5000);
    });

    it('should read nested key via dot path', () => {
      expect(config.get('api.url')).toBe('https://api.example.com/v1');
      expect(config.get('api.retry.count')).toBe(3);
    });

    it('should return defaultValue for missing key', () => {
      expect(config.get('missing')).toBeUndefined();
      expect(config.get('missing', 42)).toBe(42);
      expect(config.get('api.deep.missing', 'fallback')).toBe('fallback');
    });

    it('should check key existence with has()', () => {
      expect(config.has('apiUrl')).toBe(true);
      expect(config.has('api.url')).toBe(true);
      expect(config.has('missing')).toBe(false);
    });

    it('should return config section (deep copy)', () => {
      const apiSection = config.section('api');
      expect(apiSection).toBeDefined();
      expect((apiSection as ConfigObject).url).toBe('https://api.example.com/v1');

      // 修改副本不影响内部状态
      (apiSection as any).url = 'hacked';
      expect(config.get('api.url')).toBe('https://api.example.com/v1');
    });

    it('should return full config copy via section() without key', () => {
      const full = config.section();
      expect(full).toBeDefined();
      expect(Object.keys(full!).length).toBeGreaterThan(0);
    });

    it('should return undefined for section of missing key', () => {
      expect(config.section('missing')).toBeUndefined();
      expect(config.section('api.missing.deep')).toBeUndefined();
    });
  });

  describe('环境切换', () => {
    it('should recompute config on setEnvironment', () => {
      const config = new ConfigCenter({
        environment: 'development',
        layers: {
          development: { apiUrl: 'http://dev.api', debug: true },
          production: { apiUrl: 'https://api.example.com', debug: false },
        },
      });

      expect(config.get('apiUrl')).toBe('http://dev.api');

      config.setEnvironment('production');

      expect(config.get('apiUrl')).toBe('https://api.example.com');
      expect(config.get('debug')).toBe(false);
      expect(config.getEnvironment()).toBe('production');

      config.dispose();
    });

    it('should notify subscribers on environment change', () => {
      const events: Array<{ key: string; newValue: unknown }> = [];
      const config = new ConfigCenter({
        environment: 'development',
        layers: {
          development: { apiUrl: 'http://dev.api' },
          production: { apiUrl: 'https://api.example.com' },
        },
      });

      config.onChange((e) => events.push({ key: e.key, newValue: e.newValue }));
      config.setEnvironment('production');

      expect(events.some((e) => e.key === 'apiUrl' && e.newValue === 'https://api.example.com')).toBe(true);

      config.dispose();
    });

    it('should not notify when environment unchanged', () => {
      const events: string[] = [];
      const config = new ConfigCenter({
        environment: 'development',
        layers: { development: { mode: 'dev' } },
      });

      config.onChange((e) => events.push(e.key));
      config.setEnvironment('development'); // 相同环境

      expect(events).toHaveLength(0); // 无变更不通知

      config.dispose();
    });

    it('should validate environment when validateEnvironment provided', () => {
      const config = new ConfigCenter({
        environment: 'development',
        validateEnvironment: (env) => env === 'development' || env === 'production',
        layers: { development: {}, production: {} },
      });

      expect(() => config.setEnvironment('staging')).toThrow(); // 校验拒绝

      config.dispose();
    });

    it('should throw on invalid environment in constructor', () => {
      expect(() => new ConfigCenter({
        environment: 'invalid' as any,
        validateEnvironment: () => false,
      })).toThrow();
    });
  });

  describe('远程配置源', () => {
    it('should merge sync remote source (highest priority)', async () => {
      const config = new ConfigCenter({
        environment: 'production',
        base: { timeout: 5000 },
        layers: { production: { apiUrl: 'https://api.example.com' } },
        remote: {
          name: 'sync-remote',
          load: () => ({ timeout: 9999, featureX: true }), // 远程最高：覆盖 timeout
        },
      });

      // 同步远程源：构造时即时合并
      expect(config.get('timeout')).toBe(9999); // 远程覆盖 base/layers
      expect(config.get('featureX')).toBe(true); // 远程新增键
      expect(config.get('apiUrl')).toBe('https://api.example.com'); // 无远程覆盖：layers 生效

      config.dispose();
    });

    it('should load async remote source via setRemoteSource', async () => {
      const config = new ConfigCenter({ environment: 'production', base: { timeout: 5000 } });

      const remote: ConfigSource = {
        load: async () => ({ timeout: 1234, asyncLoaded: true }),
      };

      await config.setRemoteSource(remote);

      expect(config.get('timeout')).toBe(1234);
      expect(config.get('asyncLoaded')).toBe(true);
      expect(config.getStats().remoteEnabled).toBe(true);

      config.dispose();
    });

    it('should handle remote watch push updates', async () => {
      let watchCallback: ((config: ConfigObject) => void) | undefined;
      const events: Array<{ key: string; newValue: unknown }> = [];

      const config = new ConfigCenter({ environment: 'production', base: { version: '1.0' } });
      config.onChange((e) => events.push({ key: e.key, newValue: e.newValue }));

      const remote: ConfigSource = {
        load: () => ({ version: '1.0' }),
        watch: (cb) => {
          watchCallback = cb;
          return () => { watchCallback = undefined; };
        },
      };

      await config.setRemoteSource(remote);

      // 模拟远程推送变更
      watchCallback?.({ version: '2.0', newFeature: 'enabled' });

      expect(config.get('version')).toBe('2.0');
      expect(config.get('newFeature')).toBe('enabled');
      expect(events.some((e) => e.key === 'version' && e.newValue === '2.0')).toBe(true);

      config.dispose();
    });

    it('should remove remote source via setRemoteSource(null)', async () => {
      const config = new ConfigCenter({
        environment: 'production',
        base: { timeout: 5000 },
        layers: { production: { mode: 'prod' } },
        remote: { load: () => ({ timeout: 9999 }) },
      });

      expect(config.get('timeout')).toBe(9999);

      await config.setRemoteSource(null);

      // 远程移除：timeout 回退 base
      expect(config.get('timeout')).toBe(5000);
      expect(config.getStats().remoteEnabled).toBe(false);

      config.dispose();
    });

    it('should silently handle remote load failure', async () => {
      const config = new ConfigCenter({ environment: 'production', base: { timeout: 5000 } });

      const failingRemote: ConfigSource = {
        load: () => { throw new Error('remote exploded'); },
      };

      // 同步远程加载失败：静默（保留 layers/base 配置）
      await expect(config.setRemoteSource(failingRemote)).resolves.toBeUndefined();
      expect(config.get('timeout')).toBe(5000); // base 仍生效

      config.dispose();
    });

    it('should refresh manual (re-merge layers + remote)', async () => {
      let remoteVersion = '1.0';
      const config = new ConfigCenter({
        environment: 'production',
        base: { version: 'base' },
        remote: { load: () => ({ version: remoteVersion }) },
      });

      expect(config.get('version')).toBe('1.0'); // 远程覆盖 base

      remoteVersion = '2.0';
      await config.refresh();

      expect(config.get('version')).toBe('2.0'); // 刷新拉取新远程快照

      config.dispose();
    });

    it('should not subscribe remote watch when enableWatch=false', async () => {
      let watchCalled = false;
      const config = new ConfigCenter({
        environment: 'production',
        enableWatch: false,
      });

      const remote: ConfigSource = {
        load: () => ({ v: 1 }),
        watch: (_cb) => { watchCalled = true; return () => {}; },
      };

      await config.setRemoteSource(remote);

      expect(watchCalled).toBe(false); // enableWatch=false：不订阅 watch
      expect(config.get('v')).toBe(1); // 快照仍加载合并

      config.dispose();
    });
  });

  describe('变更订阅', () => {
    let config: ConfigCenter;

    beforeEach(() => {
      config = new ConfigCenter({
        environment: 'production',
        base: { timeout: 5000 },
        layers: { production: { apiUrl: 'https://api.example.com' } },
      });
    });

    afterEach(() => {
      config.dispose();
    });

    it('should fire diff events on remote push', async () => {
      let watchCallback: ((config: ConfigObject) => void) | undefined;
      const events: Array<{ key: string; oldValue: unknown; newValue: unknown; source: string }> = [];

      config.onChange((e) => events.push({ key: e.key, oldValue: e.oldValue, newValue: e.newValue, source: e.source }));

      await config.setRemoteSource({
        load: () => ({ timeout: 8888 }),
        watch: (cb) => { watchCallback = cb; return () => {}; },
      });

      // 初始远程合并：timeout 5000 → 8888
      const timeoutEvent = events.find((e) => e.key === 'timeout');
      expect(timeoutEvent).toBeDefined();
      expect(timeoutEvent!.oldValue).toBe(5000);
      expect(timeoutEvent!.newValue).toBe(8888);
      expect(timeoutEvent!.source).toBe('remote');

      // 推送变更：新增键
      events.length = 0;
      watchCallback?.({ newKey: 'added' });
      expect(events.some((e) => e.key === 'newKey' && e.newValue === 'added')).toBe(true);
    });

    it('should not fire events when no actual change', async () => {
      const events: string[] = [];
      config.onChange((e) => events.push(e.key));

      // 远程返回与当前完全相同的配置：无 diff → 不通知
      await config.setRemoteSource({ load: () => ({ timeout: 5000, apiUrl: 'https://api.example.com' }) });

      expect(events).toHaveLength(0);
    });

    it('should support unsubscribe', () => {
      const events: string[] = [];
      const off = config.onChange((e) => events.push(e.key));

      off(); // 取消订阅

      // 取消后远程变更不触发
      return config.setRemoteSource({ load: () => ({ timeout: 1 }) }).then(() => {
        expect(events).toHaveLength(0);
      });
    });

    it('should not break when subscriber throws', async () => {
      const goodEvents: string[] = [];
      config.onChange(() => { throw new Error('subscriber broken'); });
      config.onChange((e) => goodEvents.push(e.key));

      await config.setRemoteSource({ load: () => ({ timeout: 777 }) });

      // 坏订阅者抛错不影响好订阅者
      expect(goodEvents).toContain('timeout');
    });

    it('should fire events with manual source on refresh', async () => {
      let version = '1.0';
      const events: Array<{ key: string; source: string }> = [];
      const config2 = new ConfigCenter({
        environment: 'production',
        remote: { load: () => ({ version }) },
      });
      config2.onChange((e) => events.push({ key: e.key, source: e.source }));

      version = '2.0';
      await config2.refresh();

      expect(events.some((e) => e.key === 'version' && e.source === 'manual')).toBe(true);

      config2.dispose();
    });
  });

  describe('统计与生命周期', () => {
    it('should report stats correctly', () => {
      const config = new ConfigCenter({
        environment: 'staging',
        base: { a: 1 },
        layers: { staging: { b: 2 } },
        remote: { load: () => ({ c: 3 }) },
      });

      const stats = config.getStats();
      expect(stats.environment).toBe('staging');
      expect(stats.keyCount).toBe(3); // a + b + c（扁平化）
      expect(stats.subscriberCount).toBe(0);
      expect(stats.remoteEnabled).toBe(true);
      expect(stats.changeCount).toBe(0); // 无变更通知

      config.dispose();
    });

    it('should count subscribers', () => {
      const config = new ConfigCenter({ environment: 'development', layers: { development: {} } });
      const off1 = config.onChange(() => {});
      const off2 = config.onChange(() => {});

      expect(config.getStats().subscriberCount).toBe(2);

      off1();
      expect(config.getStats().subscriberCount).toBe(1);

      off2();
      expect(config.getStats().subscriberCount).toBe(0);

      config.dispose();
    });

    it('should dispose cleanly (no further updates)', async () => {
      const config = new ConfigCenter({
        environment: 'production',
        base: { v: 1 },
      });

      config.dispose();

      // dispose 后 setRemoteSource 透传（不加载）
      await config.setRemoteSource({ load: () => ({ v: 999 }) });
      expect(config.get('v')).toBeUndefined(); // 配置已清空

      // dispose 后 onChange 订阅不触发
      const events: string[] = [];
      config.onChange((e) => events.push(e.key));
      expect(events).toHaveLength(0);
    });

    it('should be idempotent on double dispose', () => {
      const config = new ConfigCenter({ environment: 'development', layers: { development: {} } });
      config.dispose();
      expect(() => config.dispose()).not.toThrow(); // 二次 dispose 静默
    });

    it('should create via factory function', () => {
      const config = createConfigCenter({ environment: 'production', layers: { production: { x: 1 } } });
      expect(config.get('x')).toBe(1);
      config.dispose();
    });
  });
});