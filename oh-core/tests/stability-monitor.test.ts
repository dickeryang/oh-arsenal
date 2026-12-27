import { StabilityMonitor, createStabilityMonitor } from '../src/stability-monitor';
import type { GlobalErrorSource, ErrorCaptureType, StabilityReport } from '../src/stability-types';
import type { ErrorReport } from '../src/types';

/**
 * OH-Arsenal 稳定性监控单元测试
 *
 * 覆盖：生命周期（start/stop/dispose）、手动捕获、全局错误源（mock trigger）、
 * 限流（滑动窗口丢弃）、聚合统计（byModule/byCode/byType/rate）、
 * 最近报告环形缓冲、操作记录上下文、ReporterCenter 分发、回调容错。
 */

/** Mock 全局错误源：手动 trigger 触发捕获（测试可控，不依赖真实 process/window） */
interface MockErrorSource extends GlobalErrorSource {
  trigger: (error: unknown, type?: ErrorCaptureType) => void;
  isSubscribed: () => boolean;
}
function createMockErrorSource(): MockErrorSource {
  let callback: ((error: unknown, type: ErrorCaptureType) => void) | undefined;
  return {
    capture: (onError) => {
      callback = onError;
      return () => { callback = undefined; };
    },
    trigger: (error, type = 'manual') => {
      callback?.(error, type);
    },
    isSubscribed: () => callback !== undefined,
  };
}

/** Mock ReporterCenter：记录 dispatch 的报告 */
function createMockReporterCenter(): { dispatch: (report: ErrorReport) => Promise<void>; reports: ErrorReport[] } {
  const reports: ErrorReport[] = [];
  return {
    reports,
    dispatch: async (report: ErrorReport) => {
      reports.push(report);
    },
  };
}

describe('StabilityMonitor', () => {
  describe('生命周期', () => {
    it('should start and stop (idempotent)', () => {
      const source = createMockErrorSource();
      const monitor = new StabilityMonitor({ errorSource: source });

      expect(monitor.isRunning()).toBe(false);
      monitor.start();
      expect(monitor.isRunning()).toBe(true);

      monitor.start(); // 幂等：重复 start 不重复注册
      expect(monitor.isRunning()).toBe(true);

      monitor.stop();
      expect(monitor.isRunning()).toBe(false);

      monitor.stop(); // 幂等：重复 stop 静默
      monitor.dispose();
    });

    it('should register global error source on start (when enabled)', () => {
      const source = createMockErrorSource();
      const monitor = new StabilityMonitor({ errorSource: source });

      monitor.start();
      expect(source.isSubscribed()).toBe(true); // 错误源已订阅

      monitor.stop();
      expect(source.isSubscribed()).toBe(false); // 取消订阅

      monitor.dispose();
    });

    it('should not register error source when disabled', () => {
      const source = createMockErrorSource();
      const monitor = new StabilityMonitor({ errorSource: source, enabled: false });

      monitor.start();
      expect(source.isSubscribed()).toBe(false); // enabled=false：不注册
      expect(monitor.isRunning()).toBe(true); // 仍标记运行（手动捕获可用）

      // 手动捕获仍可用
      monitor.captureError(new Error('manual while disabled'));
      expect(monitor.getStats().totalCount).toBe(1);

      monitor.dispose();
    });

    it('should dispose cleanly (clear history/stats)', () => {
      const source = createMockErrorSource();
      const monitor = new StabilityMonitor({ errorSource: source });
      monitor.start();
      monitor.captureError(new Error('test'));
      expect(monitor.getStats().totalCount).toBe(1);

      monitor.dispose();
      expect(monitor.isRunning()).toBe(false);
      expect(monitor.getStats().totalCount).toBe(0); // 统计已清空
      expect(monitor.getRecentReports()).toHaveLength(0); // 报告已清空

      monitor.dispose(); // 幂等
      expect(() => monitor.dispose()).not.toThrow();
    });

    it('should report uptime when running', async () => {
      const monitor = new StabilityMonitor({ errorSource: createMockErrorSource() });
      monitor.start();
      await new Promise((r) => setTimeout(r, 10));
      expect(monitor.getStats().uptime).toBeGreaterThanOrEqual(0);
      monitor.dispose();
    });
  });

  describe('手动捕获（captureError）', () => {
    let monitor: StabilityMonitor;

    beforeEach(() => {
      monitor = new StabilityMonitor({ errorSource: createMockErrorSource() });
    });

    afterEach(() => {
      monitor.dispose();
    });

    it('should capture manual error (non-fatal)', () => {
      const errors: StabilityReport[] = [];
      const m = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        onError: (report) => errors.push(report),
      });

      m.captureError(new Error('validation failed'), { module: 'app', operation: 'form:submit' });

      expect(errors).toHaveLength(1);
      expect(errors[0].fatal).toBe(false); // 手动捕获非致命
      expect(errors[0].type).toBe('manual');
      expect(errors[0].error.message).toBe('validation failed');
      expect(errors[0].module).toBe('app');
      expect(errors[0].operation).toBe('form:submit');

      m.dispose();
    });

    it('should convert non-Error value to Error', () => {
      const errors: StabilityReport[] = [];
      const m = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        onError: (report) => errors.push(report),
      });

      m.captureError('string error'); // 非 Error 值
      m.captureError({ code: 500 }); // 对象值
      m.captureError(null); // null

      expect(errors).toHaveLength(3);
      // toError 用 String(value) 构造：'string error' → message='string error'
      expect(errors[0].error.message).toBe('string error');
      // 验证不抛错且生成报告
      expect(m.getStats().totalCount).toBe(3);

      m.dispose();
    });

    it('should not capture after dispose', () => {
      monitor.dispose();
      monitor.captureError(new Error('after dispose'));
      expect(monitor.getStats().totalCount).toBe(0); // disposed 后不捕获
    });

    it('should work without start (manual capture independent of global source)', () => {
      // 未 start：手动捕获仍可用
      monitor.captureError(new Error('not started'));
      expect(monitor.getStats().totalCount).toBe(1);
      expect(monitor.isRunning()).toBe(false);
    });
  });

  describe('全局错误源捕获（mock trigger）', () => {
    it('should capture uncaughtException as fatal crash', () => {
      const source = createMockErrorSource();
      const crashes: StabilityReport[] = [];
      const monitor = new StabilityMonitor({
        errorSource: source,
        onCrash: (report) => crashes.push(report),
      });
      monitor.start();

      source.trigger(new Error('fatal sync error'), 'uncaughtException');

      expect(crashes).toHaveLength(1);
      expect(crashes[0].fatal).toBe(true); // uncaughtException 致命
      expect(crashes[0].type).toBe('uncaughtException');
      expect(monitor.getStats().crashCount).toBe(1);

      monitor.dispose();
    });

    it('should capture unhandledRejection as non-fatal by default', () => {
      const source = createMockErrorSource();
      const errors: StabilityReport[] = [];
      const crashes: StabilityReport[] = [];
      const monitor = new StabilityMonitor({
        errorSource: source,
        onError: (report) => errors.push(report),
        onCrash: (report) => crashes.push(report),
      });
      monitor.start();

      source.trigger(new Error('async rejection'), 'unhandledRejection');

      expect(errors).toHaveLength(1); // 非致命 → onError
      expect(crashes).toHaveLength(0); // 不进 crash 通道
      expect(errors[0].fatal).toBe(false);
      expect(monitor.getStats().errorCount).toBe(1);

      monitor.dispose();
    });

    it('should treat unhandledRejection as fatal when fatalUnhandledRejection=true', () => {
      const source = createMockErrorSource();
      const crashes: StabilityReport[] = [];
      const monitor = new StabilityMonitor({
        errorSource: source,
        fatalUnhandledRejection: true,
        onCrash: (report) => crashes.push(report),
      });
      monitor.start();

      source.trigger(new Error('strict rejection'), 'unhandledRejection');

      expect(crashes).toHaveLength(1); // 严格模式：进 crash 通道
      expect(crashes[0].fatal).toBe(true);

      monitor.dispose();
    });

    it('should not capture after stop (global source unsubscribed)', () => {
      const source = createMockErrorSource();
      const monitor = new StabilityMonitor({ errorSource: source });
      monitor.start();

      monitor.stop();
      source.trigger(new Error('after stop'), 'uncaughtException'); // 取消订阅后 trigger 无效

      expect(monitor.getStats().totalCount).toBe(0); // 未捕获

      monitor.dispose();
    });
  });

  describe('限流（rate limiting）', () => {
    it('should drop captures exceeding rate limit', () => {
      const source = createMockErrorSource();
      const monitor = new StabilityMonitor({
        errorSource: source,
        rateLimit: { maxPerWindow: 3, windowMs: 60000 },
      });
      monitor.start();

      // 前 3 次捕获（限流内）
      source.trigger(new Error('e1'), 'uncaughtException');
      source.trigger(new Error('e2'), 'uncaughtException');
      source.trigger(new Error('e3'), 'uncaughtException');
      expect(monitor.getStats().totalCount).toBe(3);
      expect(monitor.getStats().droppedCount).toBe(0);

      // 第 4 次超出限流：丢弃
      source.trigger(new Error('e4'), 'uncaughtException');
      expect(monitor.getStats().totalCount).toBe(3); // 仍 3（第 4 次被丢弃）
      expect(monitor.getStats().droppedCount).toBe(1);

      monitor.dispose();
    });

    it('should reset rate limit window after windowMs', async () => {
      const source = createMockErrorSource();
      const monitor = new StabilityMonitor({
        errorSource: source,
        rateLimit: { maxPerWindow: 2, windowMs: 50 }, // 50ms 窗口（测试快速过期）
      });
      monitor.start();

      source.trigger(new Error('e1'), 'uncaughtException');
      source.trigger(new Error('e2'), 'uncaughtException');
      expect(monitor.getStats().droppedCount).toBe(0);

      source.trigger(new Error('e3'), 'uncaughtException'); // 超出
      expect(monitor.getStats().droppedCount).toBe(1);

      // 等待窗口过期
      await new Promise((r) => setTimeout(r, 60));

      source.trigger(new Error('e4'), 'uncaughtException'); // 新窗口：允许
      expect(monitor.getStats().droppedCount).toBe(1); // 仍 1（e4 未被丢弃）
      expect(monitor.getStats().totalCount).toBe(3); // e1/e2/e4

      monitor.dispose();
    });

    it('should not rate limit when maxPerWindow=0', () => {
      const source = createMockErrorSource();
      const monitor = new StabilityMonitor({
        errorSource: source,
        rateLimit: { maxPerWindow: 0, windowMs: 60000 }, // 0 = 不限流
      });
      monitor.start();

      for (let i = 0; i < 20; i++) {
        source.trigger(new Error(`e${i}`), 'uncaughtException');
      }

      expect(monitor.getStats().totalCount).toBe(20); // 全部捕获
      expect(monitor.getStats().droppedCount).toBe(0);

      monitor.dispose();
    });

    it('should report rateLimited in aggregation when at limit', () => {
      const source = createMockErrorSource();
      const monitor = new StabilityMonitor({
        errorSource: source,
        rateLimit: { maxPerWindow: 2, windowMs: 60000 },
      });
      monitor.start();

      source.trigger(new Error('e1'), 'uncaughtException');
      source.trigger(new Error('e2'), 'uncaughtException');

      const agg = monitor.getAggregation();
      expect(agg.rateLimited).toBe(true); // 达到限流

      monitor.dispose();
    });
  });

  describe('聚合统计（ErrorAggregation）', () => {
    let monitor: StabilityMonitor;

    beforeEach(() => {
      monitor = new StabilityMonitor({ errorSource: createMockErrorSource() });
      monitor.start();
    });

    afterEach(() => {
      monitor.dispose();
    });

    it('should aggregate by module', () => {
      monitor.captureError(new Error('e1'), { module: 'inject' });
      monitor.captureError(new Error('e2'), { module: 'inject' });
      monitor.captureError(new Error('e3'), { module: 'state' });

      const agg = monitor.getAggregation();
      expect(agg.byModule.inject).toBe(2);
      expect(agg.byModule.state).toBe(1);
      expect(agg.totalCount).toBe(3);
    });

    it('should aggregate by error code (name)', () => {
      const typeError = new Error('type err');
      typeError.name = 'TypeError';
      monitor.captureError(typeError);
      monitor.captureError(new Error('generic')); // name='Error'

      const agg = monitor.getAggregation();
      expect(agg.byCode.TypeError).toBe(1);
      expect(agg.byCode.Error).toBe(1);
    });

    it('should aggregate by capture type', () => {
      const source = createMockErrorSource();
      const m = new StabilityMonitor({ errorSource: source });
      m.start();

      m.captureError(new Error('manual')); // manual
      source.trigger(new Error('uncaught'), 'uncaughtException');
      source.trigger(new Error('rejection'), 'unhandledRejection');

      const agg = m.getAggregation();
      expect(agg.byType.manual).toBe(1);
      expect(agg.byType.uncaughtException).toBe(1);
      expect(agg.byType.unhandledRejection).toBe(1);

      m.dispose();
    });

    it('should count crash vs error separately', () => {
      const source = createMockErrorSource();
      const m = new StabilityMonitor({ errorSource: source });
      m.start();

      m.captureError(new Error('non-fatal')); // error
      source.trigger(new Error('fatal'), 'uncaughtException'); // crash

      const stats = m.getStats();
      expect(stats.errorCount).toBe(1);
      expect(stats.crashCount).toBe(1);
      expect(stats.totalCount).toBe(2);

      m.dispose();
    });

    it('should compute ratePerMinute', () => {
      const source = createMockErrorSource();
      const m = new StabilityMonitor({
        errorSource: source,
        rateLimit: { maxPerWindow: 100, windowMs: 60000 }, // 1 分钟窗口
      });
      m.start();

      // 捕获 6 次（1 分钟内 → 6/分钟）
      for (let i = 0; i < 6; i++) {
        m.captureError(new Error(`e${i}`));
      }

      const agg = m.getAggregation();
      expect(agg.ratePerMinute).toBeCloseTo(6, 0); // ~6/分钟

      m.dispose();
    });

    it('should return recentReports (newest last, copy)', () => {
      monitor.captureError(new Error('first'));
      monitor.captureError(new Error('second'));
      monitor.captureError(new Error('third'));

      const reports = monitor.getRecentReports();
      expect(reports).toHaveLength(3);
      expect(reports[0].error.message).toBe('first');
      expect(reports[2].error.message).toBe('third');

      // 副本：修改不影响内部
      reports[0].error.message = 'hacked';
      expect(monitor.getRecentReports()[0].error.message).toBe('first');

      // limit 参数
      expect(monitor.getRecentReports(2)).toHaveLength(2);
      expect(monitor.getRecentReports(2)[1].error.message).toBe('third'); // 最近 2 条
    });
  });

  describe('最近报告环形缓冲', () => {
    it('should drop oldest when exceeding maxRecentReports', () => {
      const monitor = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        maxRecentReports: 3,
      });
      monitor.start();

      for (let i = 0; i < 5; i++) {
        monitor.captureError(new Error(`e${i}`));
      }

      const reports = monitor.getRecentReports();
      expect(reports).toHaveLength(3); // 上限 3
      expect(reports[0].error.message).toBe('e2'); // e0/e1 已丢弃
      expect(reports[2].error.message).toBe('e4');

      monitor.dispose();
    });
  });

  describe('操作记录上下文（recordOperations）', () => {
    it('should record operations and attach to crash report', () => {
      const source = createMockErrorSource();
      const crashes: StabilityReport[] = [];
      const monitor = new StabilityMonitor({
        errorSource: source,
        recordOperations: true,
        maxRecentOperations: 5,
        onCrash: (report) => crashes.push(report),
      });
      monitor.start();

      monitor.recordOperation('resolve:database', 'inject', 12);
      monitor.recordOperation('callAction:increment', 'state', 3);
      source.trigger(new Error('crash after ops'), 'uncaughtException');

      expect(crashes).toHaveLength(1);
      expect(crashes[0].recentOperations).toHaveLength(2);
      expect(crashes[0].recentOperations![0].name).toBe('resolve:database');
      expect(crashes[0].recentOperations![1].name).toBe('callAction:increment');
      expect(crashes[0].recentOperations![0].duration).toBe(12);

      monitor.dispose();
    });

    it('should drop oldest operation when exceeding maxRecentOperations', () => {
      const monitor = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        recordOperations: true,
        maxRecentOperations: 2,
      });
      monitor.start();

      monitor.recordOperation('op1', 'app');
      monitor.recordOperation('op2', 'app');
      monitor.recordOperation('op3', 'app'); // 超出上限：op1 丢弃

      expect(monitor.getStats().operationCount).toBe(2);

      monitor.dispose();
    });

    it('should not record operations when recordOperations=false', () => {
      const monitor = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        recordOperations: false, // 默认
      });
      monitor.start();

      monitor.recordOperation('op1', 'app');
      expect(monitor.getStats().operationCount).toBe(0); // 不记录

      // 崩溃报告不含 recentOperations
      const crashes: StabilityReport[] = [];
      const m2 = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        recordOperations: false,
        onCrash: (r) => crashes.push(r),
      });
      m2.start();
      m2.recordOperation('op1', 'app');
      (m2 as any).handleError(new Error('crash'), 'uncaughtException'); // 内部触发
      // 注：handleError 是 private，用 trigger 替代
      m2.dispose();

      monitor.dispose();
    });
  });

  describe('ReporterCenter 集成', () => {
    it('should dispatch crash report to ReporterCenter (ErrorReport format)', async () => {
      const source = createMockErrorSource();
      const reporterCenter = createMockReporterCenter();
      const monitor = new StabilityMonitor({
        errorSource: source,
        reporterCenter,
      });
      monitor.start();

      source.trigger(new Error('crash for report'), 'uncaughtException');
      await new Promise((r) => setTimeout(r, 10)); // 等待异步 dispatch

      expect(reporterCenter.reports).toHaveLength(1);
      const report = reporterCenter.reports[0];
      expect(report.message).toBe('crash for report');
      expect(report.module).toBe('core'); // uncaught 默认 core
      expect(report.recovered).toBe(false);
      expect((report.extra as any).stabilityType).toBe('uncaughtException');
      expect((report.extra as any).fatal).toBe(true);

      monitor.dispose();
    });

    it('should dispatch manual error to ReporterCenter', async () => {
      const reporterCenter = createMockReporterCenter();
      const monitor = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        reporterCenter,
      });

      monitor.captureError(new Error('manual report'), { module: 'app', operation: 'custom' });
      await new Promise((r) => setTimeout(r, 10));

      expect(reporterCenter.reports).toHaveLength(1);
      expect(reporterCenter.reports[0].module).toBe('app');
      expect(reporterCenter.reports[0].operation).toBe('custom');

      monitor.dispose();
    });

    it('should not break when ReporterCenter dispatch throws', () => {
      const throwingCenter = {
        dispatch: () => { throw new Error('dispatch broken'); },
      };
      const monitor = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        reporterCenter: throwingCenter,
      });
      monitor.start();

      // dispatch 抛错不影响捕获与聚合
      expect(() => monitor.captureError(new Error('test'))).not.toThrow();
      expect(monitor.getStats().totalCount).toBe(1);

      monitor.dispose();
    });

    it('should not break when ReporterCenter dispatch rejects (async)', async () => {
      const rejectingCenter = {
        dispatch: () => Promise.reject(new Error('async reject')),
      };
      const monitor = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        reporterCenter: rejectingCenter,
      });
      monitor.start();

      expect(() => monitor.captureError(new Error('test'))).not.toThrow();
      await new Promise((r) => setTimeout(r, 10)); // 等待 reject 被 catch
      expect(monitor.getStats().totalCount).toBe(1); // 聚合不受影响

      monitor.dispose();
    });

    it('should work without ReporterCenter (local aggregation only)', () => {
      const monitor = new StabilityMonitor({ errorSource: createMockErrorSource() });
      monitor.start();

      // 无 reporterCenter：仅本地聚合 + 回调
      monitor.captureError(new Error('local only'));
      expect(monitor.getStats().totalCount).toBe(1);

      monitor.dispose();
    });
  });

  describe('回调容错', () => {
    it('should not break when onCrash callback throws', () => {
      const monitor = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        onCrash: () => { throw new Error('onCrash broken'); },
      });
      monitor.start();

      // 回调抛错不中断捕获
      expect(() => monitor.captureError(new Error('test'))).not.toThrow();
      expect(monitor.getStats().totalCount).toBe(1);

      monitor.dispose();
    });

    it('should not break when onError callback throws', () => {
      const monitor = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        onError: () => { throw new Error('onError broken'); },
      });
      monitor.start();

      expect(() => monitor.captureError(new Error('test'))).not.toThrow();
      expect(monitor.getStats().totalCount).toBe(1);

      monitor.dispose();
    });
  });

  describe('堆栈裁剪（sanitizeStack）', () => {
    it('should sanitize stack when sanitizeStack provided', () => {
      const monitor = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        sanitizeStack: (stack) => stack.split('\n').slice(0, 2).join('\n'), // 仅保留前 2 行
        onError: (report) => {
          expect(report.error.stack).toBeDefined();
          // 裁剪后行数 ≤ 2
          expect((report.error.stack as string).split('\n').length).toBeLessThanOrEqual(2);
        },
      });
      monitor.start();

      monitor.captureError(new Error('stack test'));

      monitor.dispose();
    });

    it('should keep original stack when sanitizeStack throws', () => {
      const errors: StabilityReport[] = [];
      const monitor = new StabilityMonitor({
        errorSource: createMockErrorSource(),
        sanitizeStack: () => { throw new Error('sanitize broken'); },
        onError: (report) => errors.push(report),
      });
      monitor.start();

      monitor.captureError(new Error('keep stack'));

      expect(errors).toHaveLength(1);
      expect(errors[0].error.stack).toBeDefined(); // 原始堆栈保留

      monitor.dispose();
    });
  });

  describe('统计信息（StabilityStats）', () => {
    it('should report stats correctly', () => {
      const source = createMockErrorSource();
      const monitor = new StabilityMonitor({
        errorSource: source,
        recordOperations: true,
        rateLimit: { maxPerWindow: 2, windowMs: 60000 },
      });
      monitor.start();

      monitor.recordOperation('op1', 'app');
      monitor.captureError(new Error('e1'));
      source.trigger(new Error('e2'), 'uncaughtException'); // crash
      source.trigger(new Error('e3'), 'uncaughtException'); // 超出限流 → dropped

      const stats = monitor.getStats();
      expect(stats.running).toBe(true);
      expect(stats.totalCount).toBe(2); // e1 + e2（e3 被丢弃）
      expect(stats.crashCount).toBe(1); // e2 是 uncaughtException
      expect(stats.errorCount).toBe(1); // e1 是 manual
      expect(stats.droppedCount).toBe(1); // e3
      expect(stats.operationCount).toBe(1); // op1

      monitor.dispose();
    });

    it('should report uptime=0 when not started', () => {
      const monitor = new StabilityMonitor({ errorSource: createMockErrorSource() });
      expect(monitor.getStats().uptime).toBe(0); // 未 start
      expect(monitor.getStats().running).toBe(false);
      monitor.dispose();
    });
  });

  describe('工厂函数', () => {
    it('should create via createStabilityMonitor', () => {
      const monitor = createStabilityMonitor({ errorSource: createMockErrorSource() });
      monitor.start();
      expect(monitor.isRunning()).toBe(true);
      monitor.dispose();
    });

    it('should use default error source when not provided (Node process in test env)', () => {
      // 测试环境为 Node：默认源应为 NodeErrorSource（process 存在）
      const monitor = createStabilityMonitor();
      monitor.start();
      expect(monitor.isRunning()).toBe(true);
      // 注：不实际 trigger process 事件（避免测试风险），仅验证 start 不抛错
      monitor.dispose();
    });

    it('should auto-detect browser error source when window exists and process.on is absent', () => {
      const handlers = new Map<string, Array<(event: unknown) => void>>();
      const fakeWindow = {
        addEventListener: (type: string, fn: (event: unknown) => void) => {
          handlers.set(type, [...(handlers.get(type) ?? []), fn]);
        },
        removeEventListener: (type: string, fn: (event: unknown) => void) => {
          handlers.set(type, (handlers.get(type) ?? []).filter((h) => h !== fn));
        },
      };
      const globalAny = globalThis as Record<string, any>;
      const originalWindow = globalAny.window;
      const originalProcessOn = process.on;
      try {
        globalAny.window = fakeWindow;
        (process as unknown as Record<string, unknown>).on = undefined;

        const monitor = createStabilityMonitor({ logOnError: false });
        monitor.start();
        expect(handlers.get('error')).toHaveLength(1);
        expect(handlers.get('unhandledrejection')).toHaveLength(1);

        handlers.get('error')![0]({ message: 'script failed', error: new Error('browser-boom') });
        handlers.get('unhandledrejection')![0]({ reason: new Error('rejection-boom') });
        const messages = monitor.getRecentReports().map((r) => r.error.message);
        expect(messages).toContain('browser-boom');
        expect(messages).toContain('rejection-boom');
        expect(monitor.getStats().crashCount).toBe(1); // uncaughtException 视为崩溃

        monitor.stop();
        expect(handlers.get('error')).toHaveLength(0);
        expect(handlers.get('unhandledrejection')).toHaveLength(0);
        monitor.dispose();
      } finally {
        (process as unknown as Record<string, unknown>).on = originalProcessOn;
        if (originalWindow === undefined) {
          delete globalAny.window;
        } else {
          globalAny.window = originalWindow;
        }
      }
    });
  });
});