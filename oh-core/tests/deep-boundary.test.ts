import { ConfigCenter } from '../src/config-center';
import { FeatureFlagCenter } from '../src/feature-flag';
import { ABTestManager } from '../src/abtest';
import { RemoteConfigProvider } from '../src/remote-config';
import { ErrorBoundary } from '../src/error-boundary';
import { ReporterCenterImpl } from '../src/reporter-center';
import { ProfilerImpl } from '../src/profiler';
import { SecurityAuditor } from '../src/security-auditor';
import type { ErrorReport } from '../src/types';

const flush = (ms = 10): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const makeReport = (message = 'err'): ErrorReport => ({
  message,
  name: 'Error',
  code: 'ERR',
  module: 'core',
  timestamp: Date.now(),
  recovered: false,
});

describe('oh-core 深度边界与压力测试', () => {
  it('ConfigCenter：异步远程加载、环境切换 diff、validateEnvironment 与移除远程源', async () => {
    const changes: string[] = [];
    const config = new ConfigCenter({
      environment: 'development',
      validateEnvironment: (env) => env === 'development' || env === 'production',
      base: { tier: 'free' },
      layers: {
        development: { api: { url: 'http://dev' } },
        production: { api: { url: 'https://prod' } },
      },
    });
    const off = config.onChange((e) => changes.push(`${e.key}=${String(e.newValue)}`));
    expect(() => config.setEnvironment('staging')).toThrow(/invalid environment/);
    config.setEnvironment('production');
    expect(config.get('api.url')).toBe('https://prod');
    expect(changes).toContain('api.url=https://prod');

    await config.setRemoteSource({ load: async () => ({ api: { url: 'https://remote' }, feature: true }) });
    expect(config.get('api.url')).toBe('https://remote');
    expect(config.get('feature')).toBe(true);

    await config.setRemoteSource(null);
    expect(config.get('api.url')).toBe('https://prod');
    expect(config.get('feature')).toBeUndefined();
    off();
    config.dispose();
    expect(config.get('tier')).toBeUndefined();
  });

  it('FeatureFlagCenter：缓存失效、自定义谓词异常与 combinator none', () => {
    let predicateCalls = 0;
    const flags = new FeatureFlagCenter({
      enableCache: true,
      flags: [
        { key: 'cached', defaultValue: false, rules: [{ conditions: [{ type: 'custom', predicate: () => { predicateCalls++; return true; } }], value: true }] },
        { key: 'throws', defaultValue: false, rules: [{ conditions: [{ type: 'custom', predicate: () => { throw new Error('predicate-boom'); } }], value: true }] },
        { key: 'none', defaultValue: false, rules: [{ combinator: 'none', conditions: [{ type: 'attribute', key: 'role', operator: 'eq', value: 'admin' }], value: true }] },
      ],
    });
    expect(flags.isEnabled('cached', { userId: 'u1' })).toBe(true);
    expect(flags.isEnabled('cached', { userId: 'u1' })).toBe(true);
    expect(predicateCalls).toBe(1);
    flags.clearCache();
    expect(flags.isEnabled('cached', { userId: 'u1' })).toBe(true);
    expect(predicateCalls).toBe(2);
    expect(flags.isEnabled('throws')).toBe(false);
    expect(flags.isEnabled('none', { attributes: { role: 'guest' } })).toBe(true);
    expect(flags.isEnabled('none', { attributes: { role: 'admin' } })).toBe(false);
    flags.dispose();
  });

  it('ABTestManager：状态机非法转换、零权重退化与空观测报告', () => {
    const ab = new ABTestManager();
    ab.defineExperiment({
      key: 'zero',
      variants: [{ value: 'a', weight: 0 }, { value: 'b', weight: 0 }],
    });
    expect(ab.getVariant('zero', 'u1')?.participating).toBe(false); // draft 未参与
    expect(ab.start('zero')).toBe(true);
    expect(ab.getVariant('zero', 'u1')?.variant).toBe('a'); // 零权重退化到首分支
    expect(ab.start('zero')).toBe(true); // running → running 幂等（不重置 startedAt）
    expect(ab.pause('zero')).toBe(true);
    expect(ab.complete('zero')).toBe(true);
    expect(ab.archive('zero')).toBe(true);
    expect(ab.start('zero')).toBe(false); // archived 终态

    const report = ab.getReport('zero');
    expect(report?.significance).toHaveLength(0); // metricsSet 空
    expect(report?.totalObservations).toBe(0);
    ab.dispose();
  });

  it('RemoteConfigProvider：重试成功、并发刷新互斥与陈旧缓存兜底', async () => {
    let attempts = 0;
    let online = true;
    const statuses: string[] = [];
    const provider = new RemoteConfigProvider({
      source: {
        load: async () => {
          attempts++;
          if (!online) throw new Error('offline');
          return { v: attempts };
        },
      },
      retryCount: 2,
      cacheTtl: 0,
      immediate: false,
      onStatusChange: (e) => statuses.push(e.status),
    });

    // 并发刷新：仅一次远程加载
    await Promise.all([provider.load(), provider.load(), provider.load()]);
    expect(attempts).toBe(1);
    expect(provider.getCurrent()).toEqual({ v: 1 });

    online = false;
    await provider.load(); // 1 次初始 + 2 次重试 = 3
    expect(attempts).toBe(4);
    expect(provider.getStatus()).toBe('stale');
    expect(provider.getCurrent()).toEqual({ v: 1 });
    expect(statuses).toContain('stale');
    provider.dispose();
  });

  it('ReporterCenterImpl：优先级、过滤器、超时与禁用 reporter', async () => {
    const center = new ReporterCenterImpl({ globalTimeout: 100 });
    const order: string[] = [];
    const unregister = center.register({ name: 'first', priority: 1, handler: () => { order.push('first'); } });
    center.register({ name: 'filtered', priority: 2, handler: () => { order.push('filtered'); }, filter: () => false });
    center.register({ name: 'slow', priority: 3, handler: () => new Promise<void>((resolve) => setTimeout(resolve, 500)), timeout: 20 });
    center.register({ name: 'disabled', priority: 4, handler: () => { order.push('disabled'); }, enabled: false });
    center.register({ name: 'last', priority: 5, handler: () => { order.push('last'); } });

    const result = await center.dispatch(makeReport('boom'));
    expect(order).toEqual(['first', 'last']);
    expect(result.results.find((r) => r.name === 'slow')?.status).toBe('timeout');
    expect(result.results.find((r) => r.name === 'filtered')?.status).toBe('skipped');
    expect(center.getDispatchHistory({ reporterName: 'first' })).toHaveLength(1);

    unregister();
    expect(center.hasReporter('first')).toBe(false);
    center.configure({ enabled: false });
    const disabledResult = await center.dispatch(makeReport('boom'));
    expect(disabledResult.results).toHaveLength(0);
    center.dispose();
  });

  it('ErrorBoundary：异步恢复失败、记录环形上限与 dispose 后透传', async () => {
    const boundary = new ErrorBoundary({
      module: 'core',
      maxRecords: 2,
      logOnError: false,
      recovery: () => false,
    });
    await expect(boundary.guardAsync(async () => { throw new Error('e1'); })).rejects.toThrow('e1');
    await expect(boundary.guardAsync(async () => { throw new Error('e2'); })).rejects.toThrow('e2');
    await expect(boundary.guardAsync(async () => { throw new Error('e3'); })).rejects.toThrow('e3');
    expect(boundary.getRecords()).toHaveLength(2);
    expect(boundary.getRecords()[1].report.message).toBe('e3');

    // Promise 型恢复策略：不阻塞抛出决策（fire-and-forget）
    const asyncBoundary = new ErrorBoundary({
      module: 'core',
      logOnError: false,
      recovery: () => Promise.resolve(true),
    });
    expect(await asyncBoundary.guardAsync(async () => { throw new Error('async-recover'); })).toBeUndefined();
    expect(asyncBoundary.getRecords()[0].report.recoveryStrategy).toBe('async');
    expect(boundary.findRecords({ operation: 'none' })).toHaveLength(0);

    boundary.dispose();
    expect(boundary.isDisposed()).toBe(true);
    expect(boundary.guard(() => 42)).toBe(42);
  });

  it('Profiler：时间源确定性、告警冷却、记录上限与 timeAsync 异常透传', async () => {
    let clock = 0;
    const alerts: string[] = [];
    const profiler = new ProfilerImpl({
      defaultThreshold: 10,
      maxRecords: 5,
      maxAlerts: 3,
      timeSource: () => clock,
      onAlert: (a) => alerts.push(a.operation),
    });
    for (let i = 0; i < 20; i++) {
      clock += 5;
      profiler.time('op', 'core', () => { clock += 20; });
    }
    expect(profiler.getRecords()).toHaveLength(5);
    expect(alerts).toEqual(['op']); // 冷却期内仅首次告警
    expect(profiler.getStat('op')?.count).toBe(20); // 聚合统计不受环形记录上限影响
    expect(profiler.getStat('op')?.exceededCount).toBe(20);

    await expect(profiler.timeAsync('async-op', 'core', async () => { throw new Error('async-boom'); })).rejects.toThrow('async-boom');
    expect(profiler.getStat('async-op')?.count).toBe(1); // finally 记录失败操作的耗时
    profiler.dispose();
  });

  it('SecurityAuditor：策略优先级、正则资源与合规报告', () => {
    const auditor = new SecurityAuditor({
      policies: [
        { name: 'deny-delete', effect: 'deny', action: 'data:delete', priority: 1 },
        { name: 'allow-regex', effect: 'allow', action: 'data:access', resource: /^secret:\d+$/, priority: 2 },
        { name: 'deny-all', effect: 'deny', priority: 100 },
      ],
    });
    expect(auditor.checkPermission({ actor: 'a', action: 'data:access', resource: 'secret:42' }).allowed).toBe(true);
    expect(auditor.checkPermission({ actor: 'a', action: 'data:access', resource: 'secret:abc' }).allowed).toBe(false);
    expect(auditor.checkPermission({ actor: 'a', action: 'data:delete', resource: 'x' }).denyReason).toBe('policy:deny-delete:deny');
    auditor.guard({ actor: 'a', action: 'data:access', resource: 'secret:1' }, () => 'ok');
    expect(() => auditor.guard({ actor: 'a', action: 'data:access', resource: 'secret:1' }, () => { throw new Error('work-boom'); })).toThrow('work-boom');
    const report = auditor.getComplianceReport(0, Date.now() + 1000);
    expect(report.totalRecords).toBeGreaterThan(0);
    auditor.dispose();
    expect(auditor.checkPermission({ actor: 'a' }).allowed).toBe(false);
  });

  it('压力：1000 次事件发布与状态更新在环形上限内稳定运行', async () => {
    const profiler = new ProfilerImpl({ maxRecords: 50, defaultThreshold: 0 });
    for (let i = 0; i < 1000; i++) {
      profiler.time(`op-${i % 10}`, 'bridge', () => { void i; });
    }
    expect(profiler.getRecords().length).toBeLessThanOrEqual(50);
    expect(profiler.getStats()).toHaveLength(10);
    profiler.dispose();
    await flush();
  });
});
