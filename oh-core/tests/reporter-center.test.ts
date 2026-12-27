import { ReporterCenterImpl } from '../src/reporter-center';
import type { ErrorReport } from '../src/types';

/**
 * 构建测试用 ErrorReport
 */
function makeReport(overrides: Partial<ErrorReport> = {}): ErrorReport {
  return {
    message: 'Test error',
    name: 'InjectError',
    code: 'PROVIDER_NOT_FOUND',
    module: 'inject',
    operation: 'resolve:db',
    timestamp: Date.now(),
    recovered: false,
    ...overrides,
  };
}

/**
 * OH-Arsenal ReporterCenter 单元测试
 */
describe('ReporterCenter', () => {
  let center: ReporterCenterImpl;

  beforeEach(() => {
    center = new ReporterCenterImpl({ enabled: true, maxDispatchHistory: 5 });
  });

  afterEach(() => {
    center.dispose();
  });

  describe('register()', () => {
    it('should register a reporter and return unregister function', () => {
      const handler = jest.fn();
      const unregister = center.register({ name: 'test', handler });

      expect(center.hasReporter('test')).toBe(true);
      expect(center.getReporters()).toHaveLength(1);

      unregister();
      expect(center.hasReporter('test')).toBe(false);
    });

    it('should override same-name reporter preserving stats', () => {
      center.register({ name: 'dup', handler: jest.fn() });

      // 模拟已处理过
      const first = center.getReporters()[0];
      first.handledCount = 5;

      center.register({ name: 'dup', handler: jest.fn() });

      const reporters = center.getReporters();
      expect(reporters).toHaveLength(1);
      expect(reporters[0].handledCount).toBe(5); // 统计保留
    });

    it('should sort reporters by priority ascending', () => {
      center.register({ name: 'low', priority: 99, handler: jest.fn() });
      center.register({ name: 'high', priority: 1, handler: jest.fn() });
      center.register({ name: 'mid', priority: 50, handler: jest.fn() });

      const reporters = center.getReporters();
      expect(reporters.map((r) => r.name)).toEqual(['high', 'mid', 'low']);
    });

    it('should default priority to 0', () => {
      center.register({ name: 'default', handler: jest.fn() });

      expect(center.getReporters()[0].priority).toBe(0);
    });
  });

  describe('unregister() / setReporterEnabled()', () => {
    it('should unregister by name', () => {
      center.register({ name: 'temp', handler: jest.fn() });

      const removed = center.unregister('temp');

      expect(removed).toBe(true);
      expect(center.hasReporter('temp')).toBe(false);
      expect(center.unregister('nonexistent')).toBe(false);
    });

    it('should enable/disable individual reporter', async () => {
      const handler = jest.fn();
      center.register({ name: 'toggle', handler });

      center.setReporterEnabled('toggle', false);
      await center.dispatch(makeReport());
      expect(handler).not.toHaveBeenCalled();

      center.setReporterEnabled('toggle', true);
      await center.dispatch(makeReport());
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('should skip disabled reporter in dispatch results', async () => {
      center.register({ name: 'off', handler: jest.fn(), enabled: false });
      center.register({ name: 'on', handler: jest.fn() });

      const result = await center.dispatch(makeReport());

      const offResult = result.results.find((r) => r.name === 'off');
      const onResult = result.results.find((r) => r.name === 'on');
      expect(offResult!.status).toBe('skipped');
      expect(onResult!.status).toBe('success');
    });
  });

  describe('dispatch() - 基础分发', () => {
    it('should dispatch to all enabled reporters in priority order', async () => {
      const order: string[] = [];
      center.register({
        name: 'second',
        priority: 2,
        handler: () => { order.push('second'); },
      });
      center.register({
        name: 'first',
        priority: 1,
        handler: () => { order.push('first'); },
      });

      await center.dispatch(makeReport());

      expect(order).toEqual(['first', 'second']);
    });

    it('should support async handlers', async () => {
      const handler = jest.fn(async () => {
        await new Promise((r) => setTimeout(r, 5));
      });
      center.register({ name: 'async', handler });

      const result = await center.dispatch(makeReport());

      expect(handler).toHaveBeenCalledTimes(1);
      expect(result.results[0].status).toBe('success');
      expect(result.results[0].duration).toBeGreaterThanOrEqual(4);
    });

    it('should record failed status when handler throws', async () => {
      center.register({
        name: 'failing',
        handler: () => { throw new Error('handler broken'); },
      });

      const result = await center.dispatch(makeReport());

      expect(result.results[0].status).toBe('failed');
      expect(result.results[0].error).toBe('handler broken');
      expect(center.getReporters()[0].failedCount).toBe(1);
    });

    it('should not let one reporter failure block others', async () => {
      const goodHandler = jest.fn();
      center.register({ name: 'bad', priority: 1, handler: () => { throw new Error('bad'); } });
      center.register({ name: 'good', priority: 2, handler: goodHandler });

      const result = await center.dispatch(makeReport());

      expect(result.results).toHaveLength(2);
      expect(result.results.find((r) => r.name === 'bad')!.status).toBe('failed');
      expect(result.results.find((r) => r.name === 'good')!.status).toBe('success');
      expect(goodHandler).toHaveBeenCalledTimes(1);
    });

    it('should return empty result when center disabled', async () => {
      center.configure({ enabled: false });
      const handler = jest.fn();
      center.register({ name: 'test', handler });

      const result = await center.dispatch(makeReport());

      expect(handler).not.toHaveBeenCalled();
      expect(result.results).toHaveLength(0);
      expect(result.totalDuration).toBe(0);
    });

    it('should accumulate handledCount across dispatches', async () => {
      const handler = jest.fn();
      center.register({ name: 'counted', handler });

      await center.dispatch(makeReport());
      await center.dispatch(makeReport());
      await center.dispatch(makeReport());

      expect(center.getReporters()[0].handledCount).toBe(3);
      expect(center.getReporters()[0].lastHandledAt).toBeGreaterThan(0);
    });
  });

  describe('dispatch() - filter', () => {
    it('should skip reporter when filter rejects', async () => {
      const handler = jest.fn();
      center.register({
        name: 'filtered',
        handler,
        filter: (r) => r.module === 'state', // 只处理 state 模块
      });

      const result = await center.dispatch(makeReport({ module: 'inject' }));

      expect(handler).not.toThrow();
      expect(result.results[0].status).toBe('skipped');
    });

    it('should dispatch when filter accepts', async () => {
      const handler = jest.fn();
      center.register({
        name: 'state-only',
        handler,
        filter: (r) => r.module === 'state',
      });

      const result = await center.dispatch(makeReport({ module: 'state' }));

      expect(handler).toHaveBeenCalledTimes(1);
      expect(result.results[0].status).toBe('success');
    });

    it('should treat filter throwing as rejection (skip)', async () => {
      const handler = jest.fn();
      center.register({
        name: 'bad-filter',
        handler,
        filter: () => { throw new Error('filter broken'); },
      });

      const result = await center.dispatch(makeReport());

      expect(handler).not.toHaveBeenCalled();
      expect(result.results[0].status).toBe('skipped');
    });

    it('should dispatch to all when no filter configured', async () => {
      const h1 = jest.fn();
      const h2 = jest.fn();
      center.register({ name: 'a', handler: h1 });
      center.register({ name: 'b', handler: h2 });

      await center.dispatch(makeReport());

      expect(h1).toHaveBeenCalledTimes(1);
      expect(h2).toHaveBeenCalledTimes(1);
    });
  });

  describe('dispatch() - 超时控制', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should mark timeout when handler exceeds timeout', async () => {
      center.register({
        name: 'slow',
        timeout: 100,
        handler: () => new Promise((resolve) => setTimeout(resolve, 5000)),
      });

      const dispatchPromise = center.dispatch(makeReport());

      // 推进时间超过 timeout
      jest.advanceTimersByTime(150);

      const result = await dispatchPromise;

      expect(result.results[0].status).toBe('timeout');
    });

    it('should respect globalTimeout cap', async () => {
      center.configure({ globalTimeout: 50 });
      center.register({
        name: 'capped',
        timeout: 5000, // 单 reporter 超时 5s，但全局 cap 50ms
        handler: () => new Promise((resolve) => setTimeout(resolve, 5000)),
      });

      const dispatchPromise = center.dispatch(makeReport());
      jest.advanceTimersByTime(100);

      const result = await dispatchPromise;

      expect(result.results[0].status).toBe('timeout');
    });

    it('should not timeout fast handler', async () => {
      center.register({
        name: 'fast',
        timeout: 1000,
        handler: async () => {
          await new Promise((r) => setTimeout(r, 10));
        },
      });

      const dispatchPromise = center.dispatch(makeReport());
      jest.advanceTimersByTime(20);

      const result = await dispatchPromise;

      expect(result.results[0].status).toBe('success');
    });
  });

  describe('分发历史', () => {
    it('should record dispatch history', async () => {
      center.register({ name: 'hist', handler: jest.fn() });

      await center.dispatch(makeReport({ code: 'ERR_1' }));
      await center.dispatch(makeReport({ code: 'ERR_2' }));

      const history = center.getDispatchHistory();
      expect(history).toHaveLength(2);
      expect(history[0].report.code).toBe('ERR_1');
      expect(history[1].report.code).toBe('ERR_2');
    });

    it('should drop oldest history beyond maxDispatchHistory', async () => {
      center.configure({ maxDispatchHistory: 2 });
      center.register({ name: 'hist', handler: jest.fn() });

      for (let i = 0; i < 4; i++) {
        await center.dispatch(makeReport({ code: `ERR_${i}` }));
      }

      const history = center.getDispatchHistory();
      expect(history).toHaveLength(2);
      expect(history[0].report.code).toBe('ERR_2');
      expect(history[1].report.code).toBe('ERR_3');
    });

    it('should filter history by reporterName', async () => {
      center.register({ name: 'included', handler: jest.fn() });
      center.register({ name: 'excluded', handler: jest.fn(), enabled: false });

      await center.dispatch(makeReport());
      await center.dispatch(makeReport());

      const filtered = center.getDispatchHistory({ reporterName: 'included' });
      expect(filtered).toHaveLength(2);
      expect(center.getDispatchHistory({ reporterName: 'excluded' })).toHaveLength(0);
    });

    it('should filter history by status', async () => {
      center.register({ name: 'ok', handler: jest.fn() });
      center.register({ name: 'bad', handler: () => { throw new Error('x'); } });

      await center.dispatch(makeReport());

      expect(center.getDispatchHistory({ status: 'success' })).toHaveLength(1);
      expect(center.getDispatchHistory({ status: 'failed' })).toHaveLength(1);
    });

    it('should clear history on demand', async () => {
      center.register({ name: 'clear', handler: jest.fn() });
      await center.dispatch(makeReport());
      expect(center.getDispatchHistory()).toHaveLength(1);

      center.clearDispatchHistory();
      expect(center.getDispatchHistory()).toHaveLength(0);
    });
  });

  describe('onDispatch 回调', () => {
    it('should fire onDispatch after each dispatch', async () => {
      const onDispatch = jest.fn();
      center.configure({ onDispatch });
      center.register({ name: 'cb', handler: jest.fn() });

      await center.dispatch(makeReport());

      expect(onDispatch).toHaveBeenCalledTimes(1);
      const result = onDispatch.mock.calls[0][0];
      expect(result.report.code).toBe('PROVIDER_NOT_FOUND');
      expect(result.results).toHaveLength(1);
    });

    it('should not let onDispatch errors break dispatch', async () => {
      center.configure({
        onDispatch: () => { throw new Error('callback broken'); },
      });
      center.register({ name: 'safe', handler: jest.fn() });

      await expect(center.dispatch(makeReport())).resolves.toBeDefined();
      expect(center.getReporters()[0].handledCount).toBe(1);
    });

    it('should not let async onDispatch rejection break dispatch', async () => {
      center.configure({
        onDispatch: () => Promise.reject(new Error('async broken')),
      });
      center.register({ name: 'safe-async', handler: jest.fn() });

      await expect(center.dispatch(makeReport())).resolves.toBeDefined();
    });
  });

  describe('配置与生命周期', () => {
    it('should update config via configure()', () => {
      center.configure({ enabled: false, maxDispatchHistory: 10, globalTimeout: 1000 });

      expect(center.isEnabled()).toBe(false);
    });

    it('should dispose: clear reporters and history', async () => {
      center.register({ name: 'dispose-test', handler: jest.fn() });
      await center.dispatch(makeReport());

      center.dispose();

      expect(center.getReporters()).toHaveLength(0);
      expect(center.getDispatchHistory()).toHaveLength(0);
    });
  });
});