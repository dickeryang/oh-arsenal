import { defineStore } from '../../oh-state/src/store';
import { createPersistor } from '../../oh-persist/src';
import { createSensitiveDataPlugin } from '../../oh-persist/src/sensitive-data-plugin';
import { createFieldFilterPlugin } from '../../oh-persist/src/builtin-plugins';
import { AdapterFactory } from '../../oh-persist/src/adapter';
import { DevTools } from '../../oh-devtools/src/devtools';
import { DevToolsRemoteBridge } from '../../oh-devtools/src/remote-bridge';
import { Container } from '../../oh-inject/src/container';
import { memoizeFactory, validateFactory, wrapFactoryErrors } from '../../oh-inject/src/factory-utils';
import { Channel } from '../../oh-bridge/src/channel';
import { Subscribe } from '../../oh-bridge/src/decorators';
import type { RecordedEvent } from '../../oh-bridge/src/types';
import { ConfigCenter } from '../src/config-center';
import type { ConfigObject } from '../src/config-types';
import { FeatureFlagCenter } from '../src/feature-flag';
import { ABTestManager } from '../src/abtest';
import { RemoteConfigProvider } from '../src/remote-config';
import { SecurityAuditor } from '../src/security-auditor';
import { StabilityMonitor } from '../src/stability-monitor';
import { ErrorBoundary } from '../src/error-boundary';
import { ReporterCenter } from '../src/reporter-center';
import type { ErrorReport } from '../src/types';
import { Profiler } from '../src/profiler';

interface AccountState {
  name: string;
  token: string;
  age: number;
  temp: number;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

/**
 * 跨模块真实业务链路功能性测试
 */
describe('OH-Arsenal 全功能链路集成测试', () => {
  afterEach(() => {
    AdapterFactory.clear();
    DevTools.dispose();
    Profiler.dispose();
    ReporterCenter.dispose();
  });

  it('Store 历史/持久化/脱敏/过滤/加密与 DevTools 远程快照全链路', async () => {
    const storage = new Map<string, string | Uint8Array>();
    AdapterFactory.register('custom', {
      async set(k: string, v: string | Uint8Array) { storage.set(k, v); },
      async get(k: string) { return storage.get(k) ?? null; },
      async delete(k: string) { storage.delete(k); },
      async has(k: string) { return storage.has(k); },
      async clear() { storage.clear(); },
    });

    let encryptedCount = 0;
    const persistor = createPersistor({
      adapter: 'custom',
      key: 'account_v1',
      encrypt: true,
      encryptionKey: 'k1',
      cipher: {
        encrypt: async (data) => { encryptedCount++; return `ENC:${String(data)}`; },
        decrypt: async (data) => String(data).replace(/^ENC:/, ''),
      },
      plugins: [
        createSensitiveDataPlugin({ rules: [{ pattern: 'token', strategy: 'redact' }] }),
        createFieldFilterPlugin({ omit: ['temp'] }),
      ],
    });

    const store = defineStore<AccountState>('account', {
      state: () => ({ name: 'alice', token: 'super-secret', age: 20, temp: 99 }),
      actions: {
        setName(name: string) { this.state.name = name; },
        setAge(age: number) { this.state.age = age; },
      },
      history: { maxSize: 10 },
      persist: {
        adapter: 'file',
        key: 'account_v1',
        persistor: () => persistor,
      },
    });

    DevTools.registerStore('account', store);
    store.callAction('setName', 'bob');
    await flush();
    store.callAction('setAge', 21);
    await flush();
    expect(store.state.name).toBe('bob');
    expect(store.canUndo()).toBe(true);

    // undo / redo / travelTo 历史一致性
    expect(store.undo()?.age).toBe(20);
    expect(store.redo()?.age).toBe(21);
    expect(store.travelTo(0)?.name).toBe('alice');

    await store.persist();
    expect(encryptedCount).toBeGreaterThan(0);
    const raw = storage.get('account_v1');
    expect(raw).toBeDefined();
    expect(String(raw)).toBe(`ENC:${JSON.stringify({ name: 'alice', token: '[REDACTED]', age: 20 })}`);
    expect(String(raw)).not.toContain('super-secret');
    expect(String(raw)).not.toContain('temp');

    // 远程 RPC 快照（DevTools 聚合 Store）
    const sent: string[] = [];
    const bridge = new DevToolsRemoteBridge({
      send: (m) => sent.push(m),
      onMessage: () => () => {},
    });
    const response = JSON.parse(bridge.handleMessage(JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'DevTools.getSnapshot',
    }))!);
    expect(response.result.modules.state[0].name).toBe('account');
    expect(response.result.modules.state[0].state.name).toBe('alice');
    expect(sent).toHaveLength(0);
  });

  it('DI 懒加载/动态模块/条件注入 + 工厂组合 + 错误边界/上报中心/稳定性监控', async () => {
    const container = new Container();
    const factory = wrapFactoryErrors(
      validateFactory(
        memoizeFactory((args?: Record<string, any>) => ({ value: Number(args?.n) * 2 })),
        (args) => typeof args?.n === 'number' && args.n > 0
      ),
      'double'
    );
    container.register('double', (args?: Record<string, any>) => factory(args), 'singleton');
    container.register('double-checked', (args?: Record<string, any>) => factory(args), 'transient');
    expect(container.resolveWithArgs<{ value: number }>('double', { n: 3 })).toEqual({ value: 6 });
    expect(() => container.resolveWithArgs('double-checked', { n: -1 })).toThrow(/double/);

    container.register('env', () => 'prod', 'singleton');
    container.registerConditional<string>(
      'env.mode',
      (c) => c.resolve<string>('env') === 'prod',
      () => 'prod-mode',
      'singleton',
      [],
      0
    );
    container.registerConditional<string>('env.mode', () => true, () => 'dev-mode', 'singleton', [], 1);
    expect(container.resolve<string>('env.mode')).toBe('prod-mode');

    let lazyCalls = 0;
    container.registerLazy<string>('lazy.token', async () => { lazyCalls++; return 'lazy-ok'; }, 'singleton');
    expect(await container.resolveAsync<string>('lazy.token')).toBe('lazy-ok');
    expect(await container.resolveAsync<string>('lazy.token')).toBe('lazy-ok');
    expect(lazyCalls).toBe(1);

    container.registerDynamic<string>('dyn.service', async () => 'dyn-ok', 'singleton');
    expect(await container.resolveAsync<string>('dyn.service')).toBe('dyn-ok');

    const reports: ErrorReport[] = [];
    ReporterCenter.register({
      name: 'memory',
      handler: (r) => { reports.push(r); },
    });
    const boundary = new ErrorBoundary({
      module: 'core',
      recovery: () => true,
      reporter: (report) => { void ReporterCenter.dispatch(report); },
    });
    const recovered = await boundary.guardAsync(
      async () => { throw new Error('boom'); },
      { operation: 'checkout' }
    );
    expect(recovered).toBeUndefined();
    await flush();
    expect(reports.some((r) => r.message.includes('boom'))).toBe(true);
    expect(boundary.getRecords()).toHaveLength(1);

    const monitor = new StabilityMonitor({
      enabled: true,
      captureUncaughtException: false,
      captureUnhandledRejection: false,
      recordOperations: true,
    });
    monitor.recordOperation('before-checkout', 'core');
    monitor.captureError(new Error('checkout-failed'), { module: 'core' });
    expect(monitor.getRecentReports()[0]?.recentOperations?.map((op) => op.name)).toContain('before-checkout');
    monitor.dispose();
  });

  it('配置中心 + 功能开关 + AB 实验 + 远程配置回退 + 安全审计', async () => {
    let remoteData: ConfigObject = { api: { timeout: 3000 } };
    const config = new ConfigCenter({
      environment: 'production',
      base: { api: { url: 'https://base', timeout: 1000 } },
      layers: {
        default: { api: { timeout: 2000 } },
        production: { api: { url: 'https://prod' } },
      },
      remote: {
        load: () => remoteData,
        watch: (cb: (cfg: ConfigObject) => void) => {
          remoteData = { api: { timeout: 9000 } };
          cb(remoteData);
          return () => {};
        },
      },
    });
    expect(config.get('api.url')).toBe('https://prod');
    expect(config.get('api.timeout')).toBe(9000);
    expect(config.get('missing', 'fallback')).toBe('fallback');

    const flags = new FeatureFlagCenter({
      flags: [{
        key: 'new-ui',
        defaultValue: false,
        rules: [{
          conditions: [{ type: 'percent', percentage: 100 }],
          value: true,
        }],
      }],
    });
    expect(flags.isEnabled('new-ui', { userId: 'u-1' })).toBe(true);

    const ab = new ABTestManager();
    ab.defineExperiment({
      key: 'checkout',
      status: 'running',
      variants: [
        { value: 'control', weight: 50 },
        { value: 'treatment', weight: 50 },
      ],
    });
    const variant = ab.getVariant('checkout', 'u-1');
    expect(['control', 'treatment']).toContain(variant?.variant);
    ab.trackMetric('checkout', 'u-1', 'revenue', 10);
    expect(ab.getExperiment('checkout')?.key).toBe('checkout');

    let fail = true;
    const remote = new RemoteConfigProvider({
      source: {
        load: async () => {
          if (fail) throw new Error('network down');
          return { 'api.timeout': 1234 };
        },
      },
      cacheTtl: 0,
      immediate: false,
      fallback: { 'api.timeout': 555 },
    });
    await remote.load();
    expect(remote.getCurrent()).toEqual({ 'api.timeout': 555 });
    fail = false;
    await remote.load();
    expect(remote.getCurrent()).toEqual({ 'api.timeout': 1234 });
    remote.dispose();

    const auditor = new SecurityAuditor({
      policies: [{
        name: 'allow-read',
        effect: 'allow',
        action: 'data:access',
        resource: 'doc:*',
        priority: 1,
      }],
    });
    const result = auditor.guard(
      { actor: 'alice', action: 'data:access', resource: 'doc:1' },
      () => 'content'
    );
    expect(result).toBe('content');
    expect(auditor.getRecords({ outcome: 'success' })).toHaveLength(1);
    expect(() => auditor.guard(
      { actor: 'bob', action: 'data:delete', resource: 'doc:1' },
      () => 'x'
    )).toThrow();
    config.dispose();
  });

  it('事件总线回放/中间件/过滤链/持久化 + 装饰器生命周期', async () => {
    interface Payload { seq: number }
    const events: RecordedEvent[] = [];
    const channel = new Channel<{ tick: Payload }>('functional', {
      replay: { enabled: true, maxSize: 10 },
      eventPersistence: {
        enabled: true,
        store: {
          save(e: RecordedEvent) { events.push(e); },
          load: () => events,
          clear() { events.length = 0; },
          count: () => events.length,
        },
      },
    });
    channel.useMiddleware('double', (ctx) => {
      ctx.payload = { seq: (ctx.payload as Payload).seq * 2 };
    });
    channel.addFilter('even-only', (payload) => (payload as Payload).seq % 2 === 0);

    const seen: number[] = [];
    channel.publish('tick', { seq: 3 });
    await flush();
    channel.subscribe('tick', (p) => { seen.push(p.seq); }, { replay: true });
    await flush();
    channel.publish('tick', { seq: 5 });
    await flush();

    // 中间件将 3/5 转换为 6/10；过滤链仅放行偶数；回放交付历史事件 6
    expect(seen).toEqual([6, 10]);
    expect(events.map((e) => e.payload.seq)).toEqual([6, 10]);
    expect(await channel.loadPersistedEvents()).toHaveLength(2);
    expect(await channel.countPersistedEvents()).toBe(2);
    await channel.clearPersistedEvents();
    expect(events).toHaveLength(0);

    // 组件装饰器生命周期：this 绑定与 aboutToDisappear 全量退订
    const received: string[] = [];
    class DemoComponent {
      prefix = 'COMP';

      @Subscribe(channel, 'tick')
      onTickA(payload: Payload): void {
        received.push(`${this.prefix}:A:${payload.seq}`);
      }

      @Subscribe(channel, 'tick')
      onTickB(payload: Payload): void {
        received.push(`${this.prefix}:B:${payload.seq}`);
      }

      aboutToDisappear(): void {
        received.push('disappear');
      }
    }
    const component = new DemoComponent();
    void component.onTickA;
    void component.onTickB;
    channel.publish('tick', { seq: 4 });
    await flush();
    expect(received).toContain('COMP:A:8');
    expect(received).toContain('COMP:B:8');
    component.aboutToDisappear();
    received.length = 0;
    channel.publish('tick', { seq: 6 });
    await flush();
    expect(received).toEqual([]);
  });
});
