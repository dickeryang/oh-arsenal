import { createErrorBoundary, CodedError } from '../src/error-boundary';
import { CoreErrorCode, LogLevel } from '../src/types';

/**
 * OH-Arsenal ErrorBoundary 单元测试
 */
describe('ErrorBoundary', () => {
  describe('guard() - 基础捕获', () => {
    it('should pass through when no error occurs', () => {
      const boundary = createErrorBoundary({ module: 'core' });

      const result = boundary.guard(() => 42);

      expect(result).toBe(42);
      expect(boundary.getRecords()).toHaveLength(0);
    });

    it('should rethrow wrapped CodedError when recovery not configured', () => {
      const boundary = createErrorBoundary({ module: 'inject', logOnError: false });

      expect(() => {
        boundary.guard(() => {
          throw new Error('factory failed');
        });
      }).toThrow(CodedError);

      try {
        boundary.guard(() => {
          throw new Error('factory failed');
        });
      } catch (error) {
        const coded = error as CodedError;
        expect(coded.message).toBe('factory failed');
        expect(coded.module).toBe('inject');
        expect((coded as Error & { cause?: unknown }).cause).toBeInstanceOf(Error);
      }
    });

    it('should return undefined and record when recovery succeeds', () => {
      const recovery = jest.fn().mockReturnValue(true);
      const boundary = createErrorBoundary({
        module: 'state',
        recovery,
        logOnError: false,
      });

      const result = boundary.guard(
        () => {
          throw new Error('action failed');
        },
        { operation: 'callAction:risky' }
      );

      expect(result).toBeUndefined();
      expect(recovery).toHaveBeenCalledTimes(1);

      const records = boundary.getRecords();
      expect(records).toHaveLength(1);
      expect(records[0].report.recovered).toBe(true);
      expect(records[0].report.recoveryStrategy).toBe('sync');
      expect(records[0].context.operation).toBe('callAction:risky');
      expect(records[0].context.module).toBe('state');
    });

    it('should rethrow when recovery returns false', () => {
      const boundary = createErrorBoundary({
        module: 'bridge',
        recovery: () => false,
        logOnError: false,
      });

      expect(() => {
        boundary.guard(() => {
          throw new Error('handler failed');
        });
      }).toThrow(CodedError);

      const records = boundary.getRecords();
      expect(records).toHaveLength(1);
      expect(records[0].report.recovered).toBe(false);
    });

    it('should rethrow original error when recovery strategy itself throws', () => {
      const boundary = createErrorBoundary({
        module: 'persist',
        recovery: () => {
          throw new Error('recovery broken');
        },
        logOnError: false,
      });

      expect(() => {
        boundary.guard(() => {
          throw new Error('original error');
        });
      }).toThrow(CodedError);

      const records = boundary.getRecords();
      expect(records[0].report.recovered).toBe(false);
    });
  });

  describe('guard() - 错误码提取', () => {
    it('should extract code from module error classes', () => {
      class MockModuleError extends Error {
        public code = 'PROVIDER_NOT_FOUND';
        constructor(msg: string) {
          super(msg);
          this.name = 'MockModuleError';
        }
      }
      const boundary = createErrorBoundary({ module: 'inject', logOnError: false });

      try {
        boundary.guard(() => {
          throw new MockModuleError('not found');
        });
      } catch (error) {
        expect((error as CodedError).message).toBe('not found');
      }

      const records = boundary.getRecords();
      expect(records[0].report.code).toBe('PROVIDER_NOT_FOUND');
      expect(records[0].report.name).toBe('MockModuleError');
    });

    it('should fall back to error name for plain errors', () => {
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });

      try {
        boundary.guard(() => {
          throw new TypeError('bad type');
        });
      } catch {
        /* expected */
      }

      expect(boundary.getRecords()[0].report.code).toBe('TypeError');
    });

    it('should wrap non-Error throws as Error', () => {
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });

      try {
        boundary.guard(() => {
          // eslint-disable-next-line no-throw-literal
          throw 'string failure';
        });
      } catch {
        /* expected */
      }

      const records = boundary.getRecords();
      expect(records[0].report.message).toBe('string failure');
      expect(records[0].error).toBeInstanceOf(Error);
    });
  });

  describe('guardAsync()', () => {
    it('should await and pass through successful promise', async () => {
      const boundary = createErrorBoundary({ module: 'persist' });

      const result = await boundary.guardAsync(async () => 'loaded');

      expect(result).toBe('loaded');
    });

    it('should catch async rejection and apply recovery', async () => {
      const recovery = jest.fn().mockReturnValue(true);
      const boundary = createErrorBoundary({
        module: 'persist',
        recovery,
        logOnError: false,
      });

      const result = await boundary.guardAsync(async () => {
        await Promise.resolve();
        throw new Error('load failed');
      });

      expect(result).toBeUndefined();
      expect(recovery).toHaveBeenCalledTimes(1);
      expect(boundary.getRecords()[0].report.recovered).toBe(true);
    });

    it('should reject with CodedError when async recovery fails', async () => {
      const boundary = createErrorBoundary({
        module: 'persist',
        recovery: () => false,
        logOnError: false,
      });

      await expect(
        boundary.guardAsync(async () => {
          throw new Error('async failed');
        })
      ).rejects.toThrow(CodedError);
    });
  });

  describe('report() - 手动上报', () => {
    it('should record and dispatch without throwing', () => {
      const reporter = jest.fn();
      const boundary = createErrorBoundary({ module: 'state', reporter, logOnError: false });

      const error = new Error('manual report');
      boundary.report(error, { operation: 'manualCheck', extra: { attempt: 3 } });

      expect(reporter).toHaveBeenCalledTimes(1);
      const report = reporter.mock.calls[0][0];
      expect(report.message).toBe('manual report');
      expect(report.module).toBe('state');
      expect(report.operation).toBe('manualCheck');
      expect(report.extra).toEqual({ attempt: 3 });
      expect(report.recovered).toBe(false);
      expect(boundary.getRecords()).toHaveLength(1);
    });

    it('should not throw when reporter itself throws', () => {
      const boundary = createErrorBoundary({
        module: 'core',
        reporter: () => {
          throw new Error('reporter broken');
        },
        logOnError: false,
      });

      expect(() => {
        boundary.report(new Error('test'));
      }).not.toThrow();
      expect(boundary.getRecords()).toHaveLength(1);
    });

    it('should not throw when reporter promise rejects', async () => {
      const boundary = createErrorBoundary({
        module: 'core',
        reporter: () => Promise.reject(new Error('async reporter broken')),
        logOnError: false,
      });

      expect(() => {
        boundary.report(new Error('test'));
      }).not.toThrow();

      await Promise.resolve(); // 让 rejection 结算
      expect(boundary.getRecords()).toHaveLength(1);
    });
  });

  describe('环形缓冲', () => {
    it('should drop oldest records beyond maxRecords', () => {
      const boundary = createErrorBoundary({ module: 'core', maxRecords: 3, logOnError: false });

      for (let i = 0; i < 5; i++) {
        try {
          boundary.guard(() => {
            throw new Error(`error ${i}`);
          });
        } catch {
          /* 未配置恢复策略时按设计重新抛出，此处仅收集记录 */
        }
      }

      const records = boundary.getRecords();
      expect(records).toHaveLength(3);
      expect(records[0].report.message).toBe('error 2');
      expect(records[2].report.message).toBe('error 4');
    });

    it('should support findRecords filtering by operation and code', () => {
      class CodedError2 extends Error {
        public code: string;
        constructor(msg: string, code: string) {
          super(msg);
          this.code = code;
        }
      }
      const boundary = createErrorBoundary({ module: 'bridge', logOnError: false });

      const throwAndCatch = (msg: string, code: string, operation: string) => {
        try {
          boundary.guard(() => { throw new CodedError2(msg, code); }, { operation });
        } catch {
          /* 未配置恢复策略时按设计重新抛出 */
        }
      };

      throwAndCatch('a', 'HANDLER_ERROR', 'publish:user');
      throwAndCatch('b', 'SUBSCRIBE_FAILED', 'subscribe:cart');
      throwAndCatch('c', 'HANDLER_ERROR', 'publish:order');

      expect(boundary.findRecords({ code: 'HANDLER_ERROR' })).toHaveLength(2);
      expect(boundary.findRecords({ operation: 'publish' })).toHaveLength(2);
      expect(boundary.findRecords({ operation: 'subscribe', code: 'SUBSCRIBE_FAILED' })).toHaveLength(1);
      expect(boundary.findRecords({ operation: 'nonexistent' })).toHaveLength(0);
    });
  });

  describe('enabled / dispose', () => {
    it('should bypass capture when disabled', () => {
      const boundary = createErrorBoundary({ module: 'core', enabled: false, logOnError: false });

      expect(() => {
        boundary.guard(() => {
          throw new Error('should propagate raw');
        });
      }).toThrow('should propagate raw');

      expect(boundary.getRecords()).toHaveLength(0);
    });

    it('should bypass capture after dispose', () => {
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });
      boundary.dispose();

      expect(boundary.isDisposed()).toBe(true);
      expect(boundary.getRecords()).toHaveLength(0);

      expect(() => {
        boundary.guard(() => {
          throw new Error('post-dispose');
        });
      }).toThrow('post-dispose');

      boundary.report(new Error('ignored'));
      expect(boundary.getRecords()).toHaveLength(0);
    });

    it('should clear records on demand', () => {
      const boundary = createErrorBoundary({ module: 'core', logOnError: false });
      try {
        boundary.guard(() => { throw new Error('x'); });
      } catch {
        /* 未配置恢复策略时按设计重新抛出 */
      }
      expect(boundary.getRecords()).toHaveLength(1);

      boundary.clearRecords();
      expect(boundary.getRecords()).toHaveLength(0);
    });
  });

  describe('context 自动填充', () => {
    it('should auto-fill timestamp and default module', () => {
      const boundary = createErrorBoundary({ module: 'state', logOnError: false });

      try {
        boundary.guard(() => { throw new Error('ctx test'); });
      } catch { /* expected */ }

      const ctx = boundary.getRecords()[0].context;
      expect(ctx.module).toBe('state');
      expect(typeof ctx.timestamp).toBe('number');
      expect(ctx.timestamp).toBeGreaterThan(0);
    });

    it('should allow per-call module override', () => {
      const boundary = createErrorBoundary({ module: 'state', logOnError: false });

      try {
        boundary.guard(() => { throw new Error('override'); }, { module: 'app' });
      } catch { /* expected */ }

      expect(boundary.getRecords()[0].context.module).toBe('app');
      expect(boundary.getRecords()[0].report.module).toBe('app');
    });
  });

  describe('CoreErrorCode', () => {
    it('should expose all documented codes', () => {
      expect(CoreErrorCode.UNKNOWN).toBe('UNKNOWN');
      expect(CoreErrorCode.CALLBACK_FAILED).toBe('CALLBACK_FAILED');
      expect(CoreErrorCode.RECOVERY_FAILED).toBe('RECOVERY_FAILED');
      expect(CoreErrorCode.REPORT_FAILED).toBe('REPORT_FAILED');
      expect(CoreErrorCode.BOUNDARY_DISPOSED).toBe('BOUNDARY_DISPOSED');
    });

    it('LogLevel should have ordered values', () => {
      expect(LogLevel.silent).toBeLessThan(LogLevel.error);
      expect(LogLevel.error).toBeLessThan(LogLevel.warn);
      expect(LogLevel.warn).toBeLessThan(LogLevel.info);
      expect(LogLevel.info).toBeLessThan(LogLevel.debug);
    });
  });
});