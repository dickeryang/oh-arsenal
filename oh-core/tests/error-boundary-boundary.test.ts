import { createErrorBoundary, CodedError } from '../src/error-boundary';
import type { ErrorReport } from '../src/types';

/**
 * OH-Arsenal ErrorBoundary 健壮性边界测试
 *
 * 覆盖异步恢复竞态、嵌套 guard、dispose 后行为、recovery 返回值边界、
 * reporter 容错、错误码回退、环形缓冲、findRecords 过滤等场景。
 */
describe('ErrorBoundary boundary', () => {
  describe('异步恢复竞态', () => {
    it('should return undefined immediately and补报 when async recovery resolves false', async () => {
      const reports: ErrorReport[] = [];
      let resolveRecovery: (v: boolean) => void;
      const boundary = createErrorBoundary({
        module: 'core',
        logOnError: false,
        recovery: () => new Promise<boolean>((r) => { resolveRecovery = r; }),
        reporter: (rep) => { reports.push(rep); },
      });

      const result = boundary.guard(() => { throw new Error('async test'); });

      // guard 立即返回 undefined（假设恢复中），初始 report 已记录
      expect(result).toBeUndefined();
      expect(reports).toHaveLength(1);
      expect(reports[0].recovered).toBe(true);

      // 异步恢复最终返回 false → 补报 recovered=false
      resolveRecovery!(false);
      await new Promise((r) => setTimeout(r, 10));

      expect(reports).toHaveLength(2);
      expect(reports[1].recovered).toBe(false);
      // 补报标记为 async-recovery（区别于初始的 async）
      expect(reports[1].recoveryStrategy).toBe('async-recovery');

      boundary.dispose();
    });

    it('should not补报 when async recovery resolves true', async () => {
      const reports: ErrorReport[] = [];
      let resolveRecovery: (v: boolean) => void;
      const boundary = createErrorBoundary({
        module: 'core',
        logOnError: false,
        recovery: () => new Promise<boolean>((r) => { resolveRecovery = r; }),
        reporter: (rep) => { reports.push(rep); },
      });

      boundary.guard(() => { throw new Error('async ok'); });
      expect(reports).toHaveLength(1);

      resolveRecovery!(true);
      await new Promise((r) => setTimeout(r, 10));

      // 恢复成功：不补报，仍只有初始 1 条
      expect(reports).toHaveLength(1);

      boundary.dispose();
    });

    it('should silence async recovery rejection (no crash, no补报)', async () => {
      const reports: ErrorReport[] = [];
      const boundary = createErrorBoundary({
        module: 'core',
        logOnError: false,
        recovery: () => Promise.reject(new Error('recovery broken')),
        reporter: (rep) => { reports.push(rep); },
      });

      // 恢复策略 reject：guard 仍返回 undefined（fire-and-forget 语义）
      const result = boundary.guard(() => { throw new Error('reject recovery'); });
      expect(result).toBeUndefined();

      await new Promise((r) => setTimeout(r, 10));

      // reject 被静默：只有初始 1 条，无补报
      expect(reports).toHaveLength(1);

      boundary.dispose();
    });

    it('should resolve undefined for guardAsync with Promise recovery (fire-and-forget semantics)', async () => {
      // guardAsync 与 guard 共享 handleError：Promise 型恢复是 fire-and-forget，
      // 不等待异步结果即返回 undefined，异步 false 时仅补报（不重新抛出）。
      const reports: ErrorReport[] = [];
      let resolveRecovery: (v: boolean) => void;
      const boundary = createErrorBoundary({
        module: 'core',
        logOnError: false,
        recovery: () => new Promise<boolean>((r) => { resolveRecovery = r; }),
        reporter: (rep) => { reports.push(rep); },
      });

      const result = await boundary.guardAsync(async () => { throw new Error('async guard'); });

      // fire-and-forget：立即返回 undefined，不等待恢复结果
      expect(result).toBeUndefined();
      expect(reports).toHaveLength(1); // 仅初始 report

      // 异步恢复 false → 补报（不重新抛出，因 guardAsync 已返回）
      resolveRecovery!(false);
      await new Promise((r) => setTimeout(r, 10));
      expect(reports).toHaveLength(2);
      expect(reports[1].recovered).toBe(false);

      boundary.dispose();
    });
  });

  describe('嵌套 guard', () => {
    it('should let inner guard recover independently without affecting outer', () => {
      const boundary = createErrorBoundary({
        module: 'core',
        logOnError: false,
        recovery: () => true,
      });

      const outerResult = boundary.guard(() => {
        const inner = boundary.guard(() => { throw new Error('inner'); }, { operation: 'inner' });
        expect(inner).toBeUndefined(); // 内层恢复成功
        return 'outer-ok';
      }, { operation: 'outer' });

      expect(outerResult).toBe('outer-ok');
      // 仅内层错误被记录（外层 fn 正常返回）
      const records = boundary.getRecords();
      expect(records).toHaveLength(1);
      expect(records[0].context.operation).toBe('inner');

      boundary.dispose();
    });

    it('should rethrow from inner when inner recovery fails, outer sees it', () => {
      let callCount = 0;
      const boundary = createErrorBoundary({
        module: 'core',
        logOnError: false,
        recovery: () => {
          callCount++;
          return callCount > 1; // 第一次（内层）false，第二次（外层）true
        },
      });

      // 内层恢复失败 → CodedError 抛出 → 被外层 guard 捕获 → 外层恢复成功
      const outerResult = boundary.guard(() => {
        boundary.guard(() => { throw new Error('inner fail'); }, { operation: 'inner' });
        return 'should-not-reach';
      }, { operation: 'outer' });

      expect(outerResult).toBeUndefined(); // 外层恢复成功
      const records = boundary.getRecords();
      expect(records).toHaveLength(2); // 内层 + 外层各一条
      expect(records[0].context.operation).toBe('inner');
      expect(records[1].context.operation).toBe('outer');

      boundary.dispose();
    });
  });

  describe('dispose 后行为', () => {
    it('should bypass capture and rethrow raw error (not CodedError) after dispose', () => {
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });
      boundary.dispose();

      expect(() => {
        boundary.guard(() => { throw new TypeError('post-dispose'); });
      }).toThrow(TypeError);

      try {
        boundary.guard(() => { throw new TypeError('post-dispose'); });
      } catch (error) {
        expect(error).toBeInstanceOf(TypeError);
        expect(error).not.toBeInstanceOf(CodedError); // 原始错误透传，非包装
      }

      expect(boundary.getRecords()).toHaveLength(0);
      boundary.dispose();
    });

    it('should ignore report() calls after dispose', () => {
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });
      boundary.dispose();

      boundary.report(new Error('ignored'));

      expect(boundary.getRecords()).toHaveLength(0);
      boundary.dispose();
    });

    it('should ignore guardAsync after dispose (passthrough)', async () => {
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });
      boundary.dispose();

      const result = await boundary.guardAsync(async () => 'passthrough');

      expect(result).toBe('passthrough');
      expect(boundary.getRecords()).toHaveLength(0);
      boundary.dispose();
    });
  });

  describe('recovery 返回值边界', () => {
    it('should treat truthy non-boolean (object) as recovered', () => {
      const boundary = createErrorBoundary({
        module: 'core',
        logOnError: false,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        recovery: (() => ({ recovered: true }) as any),
      });

      const result = boundary.guard(() => { throw new Error('truthy recovery'); });

      expect(result).toBeUndefined();
      expect(boundary.getRecords()[0].report.recovered).toBe(true);

      boundary.dispose();
    });

    it('should treat falsy non-boolean (0) as not recovered and rethrow', () => {
      const boundary = createErrorBoundary({
        module: 'core',
        logOnError: false,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        recovery: (() => 0 as any),
      });

      expect(() => {
        boundary.guard(() => { throw new Error('falsy recovery'); });
      }).toThrow(CodedError);

      expect(boundary.getRecords()[0].report.recovered).toBe(false);

      boundary.dispose();
    });

    it('should treat recovery throwing as not recovered and rethrow', () => {
      const boundary = createErrorBoundary({
        module: 'core',
        logOnError: false,
        recovery: () => { throw new Error('recovery itself fails'); },
      });

      expect(() => {
        boundary.guard(() => { throw new Error('original'); });
      }).toThrow(CodedError);

      const record = boundary.getRecords()[0];
      expect(record.report.recovered).toBe(false);
      expect(record.report.recoveryStrategy).toBeUndefined();

      boundary.dispose();
    });
  });

  describe('reporter 容错', () => {
    it('should not mask original rethrow when reporter throws synchronously', () => {
      const boundary = createErrorBoundary({
        module: 'core',
        logOnError: false,
        reporter: () => { throw new Error('reporter broken'); },
        // 无 recovery → 应重新抛出 CodedError
      });

      expect(() => {
        boundary.guard(() => { throw new Error('original'); });
      }).toThrow(CodedError);

      try {
        boundary.guard(() => { throw new Error('original'); });
      } catch (error) {
        const coded = error as CodedError & { cause?: unknown };
        expect(coded.cause).toBeInstanceOf(Error);
        expect((coded.cause as Error).message).toBe('original');
      }

      boundary.dispose();
    });

    it('should not crash when reporter returns rejected promise', async () => {
      const boundary = createErrorBoundary({
        module: 'core',
        logOnError: false,
        reporter: () => Promise.reject(new Error('async reporter broken')),
        recovery: () => true,
      });

      // reporter reject 被静默，guard 正常返回
      const result = boundary.guard(() => { throw new Error('test'); });
      expect(result).toBeUndefined();

      await new Promise((r) => setTimeout(r, 10));
      expect(boundary.getRecords()).toHaveLength(1);

      boundary.dispose();
    });
  });

  describe('错误码提取', () => {
    it('should fall back to error.name when no code field', () => {
      class PlainError extends Error {
        constructor(msg: string) { super(msg); this.name = 'PlainError'; }
      }
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });

      try {
        boundary.guard(() => { throw new PlainError('no code'); });
      } catch { /* expected */ }

      expect(boundary.getRecords()[0].report.code).toBe('PlainError');

      boundary.dispose();
    });

    it('should preserve module error code field', () => {
      class ModuleError extends Error {
        public code = 'CUSTOM_CODE';
        constructor(msg: string) { super(msg); this.name = 'ModuleError'; }
      }
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });

      try {
        boundary.guard(() => { throw new ModuleError('has code'); });
      } catch { /* expected */ }

      expect(boundary.getRecords()[0].report.code).toBe('CUSTOM_CODE');

      boundary.dispose();
    });

    it('should wrap non-Error throws as Error with string message', () => {
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });

      try {
        // eslint-disable-next-line no-throw-literal
        boundary.guard(() => { throw 'string failure'; });
      } catch { /* expected */ }

      const record = boundary.getRecords()[0];
      expect(record.report.message).toBe('string failure');
      expect(record.error).toBeInstanceOf(Error);

      boundary.dispose();
    });
  });

  describe('环形缓冲与查询', () => {
    it('should bound records by maxRecords (ring buffer)', () => {
      const boundary = createErrorBoundary({ module: 'core', logOnError: false, maxRecords: 3 });

      for (let i = 0; i < 6; i++) {
        try {
          boundary.guard(() => { throw new Error(`err ${i}`); });
        } catch { /* expected rethrow */ }
      }

      const records = boundary.getRecords();
      expect(records).toHaveLength(3);
      expect(records[0].report.message).toBe('err 3');
      expect(records[2].report.message).toBe('err 5');

      boundary.dispose();
    });

    it('should filter findRecords by operation substring', () => {
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });

      try { boundary.guard(() => { throw new Error('a'); }, { operation: 'op:a' }); } catch {}
      try { boundary.guard(() => { throw new Error('b'); }, { operation: 'op:b' }); } catch {}

      expect(boundary.findRecords({ operation: 'op:' })).toHaveLength(2);
      expect(boundary.findRecords({ operation: 'op:a' })).toHaveLength(1);
      expect(boundary.findRecords({ operation: 'nonexistent' })).toHaveLength(0);

      boundary.dispose();
    });

    it('should filter findRecords by code', () => {
      class CodedError2 extends Error {
        public code: string;
        constructor(msg: string, code: string) { super(msg); this.code = code; }
      }
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });

      try { boundary.guard(() => { throw new CodedError2('x', 'CODE_A'); }); } catch {}
      try { boundary.guard(() => { throw new CodedError2('y', 'CODE_B'); }); } catch {}
      try { boundary.guard(() => { throw new CodedError2('z', 'CODE_A'); }); } catch {}

      expect(boundary.findRecords({ code: 'CODE_A' })).toHaveLength(2);
      expect(boundary.findRecords({ code: 'CODE_B' })).toHaveLength(1);

      boundary.dispose();
    });

    it('should clear records on demand', () => {
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });

      try { boundary.guard(() => { throw new Error('x'); }); } catch {}
      expect(boundary.getRecords()).toHaveLength(1);

      boundary.clearRecords();
      expect(boundary.getRecords()).toHaveLength(0);

      boundary.dispose();
    });
  });

  describe('context 自动填充', () => {
    it('should auto-fill timestamp and default module', () => {
      const boundary = createErrorBoundary({ module: 'state', logOnError: false });

      try { boundary.guard(() => { throw new Error('ctx'); }); } catch {}

      const ctx = boundary.getRecords()[0].context;
      expect(ctx.module).toBe('state');
      expect(typeof ctx.timestamp).toBe('number');
      expect(ctx.timestamp).toBeGreaterThan(0);

      boundary.dispose();
    });

    it('should allow per-call module override', () => {
      const boundary = createErrorBoundary({ module: 'state', logOnError: false });

      try { boundary.guard(() => { throw new Error('override'); }, { module: 'app' }); } catch {}

      expect(boundary.getRecords()[0].context.module).toBe('app');
      expect(boundary.getRecords()[0].report.module).toBe('app');

      boundary.dispose();
    });
  });
});