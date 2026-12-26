import type {
  ErrorBoundaryConfig,
  ErrorContext,
  ErrorReport,
  ErrorRecord,
  ErrorModule,
} from './types';
import { CoreErrorCode } from './types';

/**
 * 带错误码的错误基类（内部使用）
 */
class CodedError extends Error {
  constructor(
    message: string,
    public code: string,
    public module: ErrorModule
  ) {
    super(message);
    this.name = 'CodedError';
  }
}

/**
 * ErrorBoundary 错误边界
 *
 * 统一捕获、分类、恢复与上报各模块错误。
 * 各模块（inject/state/bridge/persist）可各自实例化一个边界，
 * 也可共享全局边界。
 *
 * @example
 * ```typescript
 * const boundary = new ErrorBoundary({
 *   module: 'state',
 *   recovery: (err, ctx) => {
 *     console.warn('attempting recovery for', ctx.operation);
 *     return true; // 已恢复
 *   },
 *   reporter: (report) => myAnalytics.track('oh_error', report),
 * });
 *
 * // 包裹可能失败的调用
 * const result = boundary.guard(() => store.callAction('risky'), {
 *   operation: 'callAction:risky',
 * });
 *
 * // 查看错误历史
 * console.log(boundary.getRecords());
 * ```
 */
export class ErrorBoundary {
  private config: Required<Pick<ErrorBoundaryConfig, 'module' | 'enabled' | 'maxRecords' | 'logOnError'>> &
    Pick<ErrorBoundaryConfig, 'recovery' | 'reporter'>;
  private records: ErrorRecord[] = [];
  private disposed = false;

  constructor(config: ErrorBoundaryConfig) {
    this.config = {
      module: config.module,
      enabled: config.enabled ?? true,
      maxRecords: config.maxRecords ?? 50,
      logOnError: config.logOnError ?? true,
      recovery: config.recovery,
      reporter: config.reporter,
    };
  }

  /**
   * 守卫执行：捕获错误并应用恢复策略
   *
   * @param fn - 可能抛错的同步/异步函数
   * @param context - 部分上下文（module 自动填充，timestamp 自动生成）
   * @returns fn 的返回值；若 fn 抛错且恢复成功返回 undefined，恢复失败则重新抛出
   *
   * @example
   * ```typescript
   * const user = boundary.guard(() => container.resolve<User>('user'), {
   *   operation: 'resolve:user',
   * });
   * ```
   */
  guard<T>(fn: () => T, context?: Partial<ErrorContext>): T | undefined {
    if (!this.config.enabled || this.disposed) {
      return fn();
    }

    try {
      return fn();
    } catch (error) {
      return this.handleError(error, context);
    }
  }

  /**
   * 异步守卫执行
   *
   * @param fn - 可能抛错的异步函数
   * @param context - 部分上下文
   * @returns fn 的返回值（Promise）；错误处理同 guard
   */
  async guardAsync<T>(fn: () => Promise<T>, context?: Partial<ErrorContext>): Promise<T | undefined> {
    if (!this.config.enabled || this.disposed) {
      return fn();
    }

    try {
      return await fn();
    } catch (error) {
      return this.handleError(error, context);
    }
  }

  /**
   * 手动上报错误（不经过 guard，用于已知错误点的显式上报）
   *
   * @param error - 错误对象
   * @param context - 上下文
   */
  report(error: Error, context?: Partial<ErrorContext>): void {
    if (this.disposed) return;
    const fullContext = this.buildContext(error, context);
    const report = this.buildReport(error, fullContext, false);
    this.pushRecord(error, fullContext, report);
    this.dispatchReport(report);
  }

  /**
   * 获取错误记录（环形缓冲，最新在后）
   */
  getRecords(): ReadonlyArray<ErrorRecord> {
    return [...this.records];
  }

  /**
   * 按模块/操作过滤错误记录
   *
   * @param filter - 过滤条件（operation 或 code 子串匹配）
   */
  findRecords(filter: { operation?: string; code?: string }): ErrorRecord[] {
    return this.records.filter((r) => {
      if (filter.operation && !String(r.context.operation ?? '').includes(filter.operation)) return false;
      if (filter.code && r.report.code !== filter.code) return false;
      return true;
    });
  }

  /**
   * 清空错误记录
   */
  clearRecords(): void {
    this.records = [];
  }

  /**
   * 销毁边界：后续 guard 直接透传，不再捕获
   */
  dispose(): void {
    this.disposed = true;
    this.records = [];
  }

  /**
   * 是否已销毁
   */
  isDisposed(): boolean {
    return this.disposed;
  }

  // ========== 内部实现 ==========

  /**
   * 错误处理核心：分类 → 记录 → 恢复 → 上报
   *
   * @returns 恢复成功返回 undefined（guard 透传），恢复失败抛出 CodedError
   */
  private handleError(error: unknown, context?: Partial<ErrorContext>): undefined {
    const err = error instanceof Error ? error : new Error(String(error));
    const fullContext = this.buildContext(err, context);
    let recovered = false;
    let recoveryStrategy: string | undefined;

    // 1. 应用恢复策略
    if (this.config.recovery) {
      try {
        const result = this.config.recovery(err, fullContext);
        recovered = result instanceof Promise ? true : Boolean(result);
        // Promise 型恢复策略：异步等待（fire-and-forget，不阻塞抛出决策）
        if (result instanceof Promise) {
          result
            .then((ok) => {
              if (!ok) this.dispatchReport(this.buildReport(err, fullContext, false, 'async-recovery'));
            })
            .catch(() => {
              /* 恢复策略自身失败：静默，已记录 */
            });
          recoveryStrategy = 'async';
        } else {
          recoveryStrategy = 'sync';
        }
      } catch {
        recovered = false;
        recoveryStrategy = undefined;
      }
    }

    // 2. 构建报告并记录
    const report = this.buildReport(err, fullContext, recovered, recoveryStrategy);
    this.pushRecord(err, fullContext, report);

    // 3. 日志输出（受 logOnError 控制）
    if (this.config.logOnError) {
      // eslint-disable-next-line no-console
      console.error(
        `[OH-Arsenal][${fullContext.module}] ErrorBoundary caught:`,
        err.message,
        fullContext.operation ? `(${fullContext.operation})` : ''
      );
    }

    // 4. 上报
    this.dispatchReport(report);

    // 5. 未恢复：包装为 CodedError 抛出（保留原始错误为 cause）
    if (!recovered) {
      const coded = new CodedError(err.message, this.extractCode(err), fullContext.module);
      (coded as Error & { cause?: unknown }).cause = err;
      throw coded;
    }

    return undefined;
  }

  /**
   * 构建完整上下文
   */
  private buildContext(error: Error, context?: Partial<ErrorContext>): ErrorContext {
    return {
      module: context?.module ?? this.config.module,
      operation: context?.operation,
      extra: context?.extra,
      timestamp: Date.now(),
    };
  }

  /**
   * 构建上报载荷
   */
  private buildReport(
    error: Error,
    context: ErrorContext,
    recovered: boolean,
    recoveryStrategy?: string
  ): ErrorReport {
    return {
      message: error.message,
      name: error.name,
      code: this.extractCode(error),
      module: context.module,
      operation: context.operation,
      extra: context.extra,
      timestamp: context.timestamp,
      stack: error.stack,
      recovered,
      recoveryStrategy,
    };
  }

  /**
   * 提取错误码：优先各模块错误类的 code 字段，否则用错误名
   */
  private extractCode(error: Error): string {
    const anyErr = error as Error & { code?: string };
    if (typeof anyErr.code === 'string' && anyErr.code) {
      return anyErr.code;
    }
    return error.name || CoreErrorCode.UNKNOWN;
  }

  /**
   * 推入环形缓冲（超限丢弃最旧）
   */
  private pushRecord(error: Error, context: ErrorContext, report: ErrorReport): void {
    this.records.push({ report, context, error });
    if (this.records.length > this.config.maxRecords) {
      this.records.shift();
    }
  }

  /**
   * 分发上报（异步容错：上报失败不影响主流程）
   */
  private dispatchReport(report: ErrorReport): void {
    if (!this.config.reporter) return;
    try {
      const result = this.config.reporter(report);
      if (result instanceof Promise) {
        result.catch(() => {
          /* 上报通道失败：静默，避免级联错误 */
        });
      }
    } catch {
      /* 上报函数同步抛错：静默 */
    }
  }
}

/**
 * 创建 ErrorBoundary 实例
 *
 * @param config - 边界配置
 * @returns ErrorBoundary 实例
 *
 * @example
 * ```typescript
 * const boundary = createErrorBoundary({ module: 'inject' });
 * boundary.guard(() => container.resolve('db'), { operation: 'resolve:db' });
 * ```
 */
export function createErrorBoundary(config: ErrorBoundaryConfig): ErrorBoundary {
  return new ErrorBoundary(config);
}

export { CodedError };