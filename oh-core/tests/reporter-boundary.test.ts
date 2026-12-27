import { ReporterCenterImpl } from '../src/reporter-center';
import type { ErrorReport } from '../src/types';

function makeReport(overrides: Partial<ErrorReport> = {}): ErrorReport {
  return {
    message: 'Test error',
    name: 'InjectError',
    code: 'PROVIDER_NOT_FOUND',
    module: 'inject',
    timestamp: Date.now(),
    recovered: false,
    ...overrides,
  };
}

/**
 * OH-Arsenal ReporterCenter 健壮性边界测试
 *
 * 覆盖并发 dispatch、handler 返回值边界、dispatch 期间注册/注销、
 * 超时 timer 清理、环形缓冲极值、filter 中途抛错等场景。
 */
describe('ReporterCenter boundary', () => {
  let center: ReporterCenterImpl;

  beforeEach(() => {
    center = new ReporterCenterImpl({ enabled: true, maxDispatchHistory: 5 });
  });

  afterEach(() => {
    center.dispose();
  });

  describe('并发 dispatch', () => {
    it('should accumulate handledCount correctly under concurrent dispatch', async () => {
      // 每个 dispatch 用独立 resolver，避免并发覆盖
      const resolvers: Array<() => void> = [];
      center.register({
        name: 'shared',
        handler: () => new Promise<void>((r) => { resolvers.push(r); }),
      });

      const p1 = center.dispatch(makeReport({ code: 'E1' }));
      const p2 = center.dispatch(makeReport({ code: 'E2' }));

      // 等待两个 handler 都注册 resolver 后释放
      await Promise.resolve();
      await Promise.resolve();
      resolvers.forEach((r) => r());
      await Promise.all([p1, p2]);

      const entry = center.getReporters()[0];
      expect(entry.handledCount).toBe(2);
      expect(center.getDispatchHistory()).toHaveLength(2);

      const r1 = await p1;
      const r2 = await p2;
      expect(r1.results.map((r) => r.status)).toEqual(['success']);
      expect(r2.results.map((r) => r.status)).toEqual(['success']);
    });

    it('should keep per-dispatch results isolated under concurrency', async () => {
      const resolvers: Array<() => void> = [];
      center.register({
        name: 'isolate',
        handler: () => new Promise<void>((r) => { resolvers.push(r); }),
      });
      center.register({
        name: 'fast',
        priority: 99,
        handler: () => { throw new Error('fast fails'); },
      });

      const p1 = center.dispatch(makeReport({ code: 'A' }));
      const p2 = center.dispatch(makeReport({ code: 'B' }));

      await Promise.resolve();
      await Promise.resolve();
      resolvers.forEach((r) => r());

      const [r1, r2] = await Promise.all([p1, p2]);

      // 每个 dispatch 独立 results（不互相污染）
      expect(r1.results).toHaveLength(2);
      expect(r2.results).toHaveLength(2);
      expect(r1.report.code).toBe('A');
      expect(r2.report.code).toBe('B');
      // fast reporter 在两个 dispatch 中都失败
      expect(r1.results.find((r) => r.name === 'fast')!.status).toBe('failed');
      expect(r2.results.find((r) => r.name === 'fast')!.status).toBe('failed');
    });
  });

  describe('handler 返回值边界', () => {
    it('should treat non-undefined non-Promise return as immediate success', async () => {
      center.register({
        name: 'weird',
        timeout: 100,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        handler: (() => 42) as any,
      });

      const result = await center.dispatch(makeReport());

      expect(result.results[0].status).toBe('success');
      expect(center.getReporters()[0].handledCount).toBe(1);
    });

    it('should treat null return as immediate success (not undefined)', async () => {
      center.register({
        name: 'nullish',
        timeout: 100,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        handler: (() => null) as any,
      });

      const result = await center.dispatch(makeReport());

      expect(result.results[0].status).toBe('success');
    });

    it('should treat undefined return as synchronous success (no timeout race)', async () => {
      let handlerRan = false;
      center.register({
        name: 'undef',
        timeout: 10,
        handler: () => { handlerRan = true; /* returns undefined */ },
      });

      const result = await center.dispatch(makeReport());

      expect(handlerRan).toBe(true);
      expect(result.results[0].status).toBe('success');
      // Date.now() 毫秒精度：同步 handler 常跨毫秒边界（duration 0 或 1 均合法）
      // 语义验证：同步快速路径无超时竞争（duration 远小于 timeout=10）
      expect(result.results[0].duration).toBeLessThan(10);
    });
  });

  describe('dispatch 期间注册/注销', () => {
    it('should not include reporters registered mid-dispatch (snapshot semantics)', async () => {
      // 用「已 resolve 的 Promise + 微任务让出」构造可控的并发窗口：
      // dispatch 顺序 await 每个 reporter，第一个 reporter 让出控制权时注册 late。
      let lateRegistered = false;
      center.register({
        name: 'first',
        priority: 1,
        // 返回 pending promise，在微任务中注册 late 后再 resolve
        handler: () =>
          new Promise<void>((resolve) => {
            queueMicrotask(() => {
              if (!lateRegistered) {
                lateRegistered = true;
                center.register({ name: 'late', priority: 2, handler: () => undefined });
              }
              resolve();
            });
          }),
      });

      const result = await center.dispatch(makeReport());

      // 快照语义：late 在 dispatch 开始后才注册，不应包含在本次 results
      expect(result.results.map((r) => r.name)).toEqual(['first']);
      expect(lateRegistered).toBe(true);
      // 但下次 dispatch 应包含 late
      const next = await center.dispatch(makeReport());
      expect(next.results.map((r) => r.name)).toContain('late');
    });

    it('should still process reporters unregistered mid-dispatch (snapshot semantics)', async () => {
      const resolvers: Array<() => void> = [];
      center.register({
        name: 'doomed',
        priority: 1,
        handler: () => new Promise<void>((r) => { resolvers.push(r); }),
      });
      center.register({ name: 'survivor', priority: 2, handler: () => undefined });

      const dispatchPromise = center.dispatch(makeReport());

      // 等待 handler 执行并注册 resolver
      await Promise.resolve();
      await Promise.resolve();

      // dispatch 进行中注销 doomed（快照中仍存在，仍被处理）
      center.unregister('doomed');

      resolvers.forEach((r) => r());
      const result = await dispatchPromise;

      // 快照语义：doomed 仍被处理（一致性优先于实时性）
      expect(result.results.map((r) => r.name)).toEqual(['doomed', 'survivor']);
      expect(center.hasReporter('doomed')).toBe(false);
    });
  });

  describe('超时控制边界', () => {
    it('should mark timeout and not block when handler outlives timeout', async () => {
      jest.useFakeTimers();
      let handlerResolved = false;
      center.register({
        name: 'orphan',
        timeout: 50,
        handler: () => new Promise<void>((r) => setTimeout(() => { handlerResolved = true; r(); }, 5000)),
      });

      const dispatchPromise = center.dispatch(makeReport());
      jest.advanceTimersByTime(100); // 超时触发
      const result = await dispatchPromise;

      expect(result.results[0].status).toBe('timeout');
      expect(result.results[0].error).toBe('timeout');

      // 孤悬 promise 最终 settle，但不影响已返回的 dispatch 结果
      jest.advanceTimersByTime(5000);
      expect(handlerResolved).toBe(true);

      jest.useRealTimers();
    });

    it('should clamp timeout to globalTimeout (min of both)', async () => {
      jest.useFakeTimers();
      center.configure({ globalTimeout: 30 });
      center.register({
        name: 'capped',
        timeout: 5000, // 单 reporter 5s，但全局 cap 30ms
        handler: () => new Promise<void>((r) => setTimeout(r, 5000)),
      });

      const dispatchPromise = center.dispatch(makeReport());
      jest.advanceTimersByTime(50); // 超过 globalTimeout 30ms
      const result = await dispatchPromise;

      expect(result.results[0].status).toBe('timeout');

      jest.useRealTimers();
    });

    it('should treat negative/zero timeout as immediate timeout', async () => {
      center.register({
        name: 'neg-timeout',
        timeout: -100,
        handler: async () => { await new Promise((r) => setTimeout(r, 10)); },
      });

      const result = await center.dispatch(makeReport());

      // setTimeout(-100) 立即触发 → timeout
      expect(result.results[0].status).toBe('timeout');
    });

    it('should not leak timers after successful dispatch', async () => {
      // 用真实 timers（fake timers 会接管全局 setTimeout 导致 spy 失效）
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');

      center.register({
        name: 'clean',
        timeout: 1000,
        handler: async () => { await new Promise((r) => setImmediate(r)); },
      });

      await center.dispatch(makeReport());

      // withTimeout 的 finally 应清理 timer
      expect(clearTimeoutSpy).toHaveBeenCalled();

      clearTimeoutSpy.mockRestore();
    });
  });

  describe('环形缓冲边界', () => {
    it('should keep no history when maxDispatchHistory=0', async () => {
      center.configure({ maxDispatchHistory: 0 });
      center.register({ name: 'zero', handler: () => undefined });

      await center.dispatch(makeReport());
      await center.dispatch(makeReport());

      expect(center.getDispatchHistory()).toHaveLength(0);
      // 但 reporter 统计仍工作
      expect(center.getReporters()[0].handledCount).toBe(2);
    });

    it('should keep exactly maxDispatchHistory entries (ring buffer)', async () => {
      center.configure({ maxDispatchHistory: 2 });
      center.register({ name: 'ring', handler: () => undefined });

      await center.dispatch(makeReport({ code: 'R1' }));
      await center.dispatch(makeReport({ code: 'R2' }));
      await center.dispatch(makeReport({ code: 'R3' }));

      const history = center.getDispatchHistory();
      expect(history).toHaveLength(2);
      expect(history[0].report.code).toBe('R2');
      expect(history[1].report.code).toBe('R3');
    });

    it('should bound history under concurrent dispatch', async () => {
      center.configure({ maxDispatchHistory: 3 });
      const resolvers: Array<() => void> = [];
      center.register({
        name: 'concurrent-ring',
        handler: () => new Promise<void>((r) => { resolvers.push(r); }),
      });

      const promises = Array.from({ length: 6 }, (_, i) =>
        center.dispatch(makeReport({ code: `C${i}` }))
      );

      await Promise.resolve();
      await Promise.resolve();
      resolvers.forEach((r) => r());
      await Promise.all(promises);

      expect(center.getDispatchHistory().length).toBeLessThanOrEqual(3);
    });
  });

  describe('filter 边界', () => {
    it('should skip reporter and continue when filter throws mid-dispatch', async () => {
      const order: string[] = [];
      center.register({
        name: 'first-ok',
        priority: 1,
        handler: () => { order.push('first'); },
      });
      center.register({
        name: 'bad-filter',
        priority: 2,
        filter: () => { throw new Error('filter broken'); },
        handler: () => { order.push('bad'); },
      });
      center.register({
        name: 'last-ok',
        priority: 3,
        handler: () => { order.push('last'); },
      });

      const result = await center.dispatch(makeReport());

      // filter 抛错视为不匹配（skip），不阻断后续
      expect(order).toEqual(['first', 'last']);
      expect(result.results.map((r) => `${r.name}:${r.status}`)).toEqual([
        'first-ok:success',
        'bad-filter:skipped',
        'last-ok:success',
      ]);
    });

    it('should skip when filter returns false (no handler invocation)', async () => {
      const handler = jest.fn();
      center.register({
        name: 'filtered-out',
        filter: () => false,
        handler,
      });

      const result = await center.dispatch(makeReport());

      expect(handler).not.toHaveBeenCalled();
      expect(result.results[0].status).toBe('skipped');
      expect(center.getReporters()[0].handledCount).toBe(0);
    });
  });

  describe('onDispatch 回调边界', () => {
    it('should fire onDispatch configured via configure() after construction', async () => {
      const calls: string[] = [];
      center.configure({ onDispatch: (r) => { calls.push(r.report.code); } });
      center.register({ name: 'cfg', handler: () => undefined });

      await center.dispatch(makeReport({ code: 'CFG_1' }));

      expect(calls).toEqual(['CFG_1']);
    });

    it('should not break dispatch when onDispatch throws synchronously', async () => {
      center.configure({
        onDispatch: () => { throw new Error('callback broken'); },
      });
      center.register({ name: 'safe', handler: () => undefined });

      await expect(center.dispatch(makeReport())).resolves.toBeDefined();
      expect(center.getReporters()[0].handledCount).toBe(1);
    });

    it('should not break dispatch when onDispatch returns rejected promise', async () => {
      center.configure({
        onDispatch: () => Promise.reject(new Error('async broken')),
      });
      center.register({ name: 'safe-async', handler: () => undefined });

      await expect(center.dispatch(makeReport())).resolves.toBeDefined();
    });

    it('should fire onDispatch even when center disabled (empty result)', async () => {
      const calls: number[] = [];
      center.configure({ enabled: false, onDispatch: (r) => { calls.push(r.results.length); } });
      center.register({ name: 'never', handler: () => undefined });

      const result = await center.dispatch(makeReport());

      expect(result.results).toHaveLength(0);
      expect(calls).toEqual([0]); // 空结果也触发回调
    });
  });

  describe('dispose 边界', () => {
    it('should clear reporters and history on dispose', async () => {
      center.register({ name: 'disp', handler: () => undefined });
      await center.dispatch(makeReport());
      expect(center.getDispatchHistory()).toHaveLength(1);

      center.dispose();

      expect(center.getReporters()).toHaveLength(0);
      expect(center.getDispatchHistory()).toHaveLength(0);
    });

    it('should return empty result for dispatch after dispose', async () => {
      center.register({ name: 'pre-dispose', handler: () => undefined });
      center.dispose();

      // dispose 后 reporters 已清空，dispatch 返回空 results
      const result = await center.dispatch(makeReport());

      expect(result.results).toHaveLength(0);
    });
  });
});