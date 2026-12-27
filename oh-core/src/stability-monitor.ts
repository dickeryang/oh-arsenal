import type { ErrorReport, ErrorModule } from './types';
import type {
  GlobalErrorSource,
  ReporterCenterLike,
  OperationRecord,
  StabilityReport,
  ErrorAggregation,
  StabilityStats,
  StabilityConfig,
  ErrorCaptureType,
} from './stability-types';
import { Logger } from './logger';

/**
 * Node 环境全局错误源（process.on）
 *
 * 监听 uncaughtException + unhandledRejection；测试环境手动 emit 可触发（不实际崩溃）。
 */
function createNodeErrorSource(options: { captureUncaught: boolean; captureRejection: boolean }): GlobalErrorSource {
  return {
    capture: (onError) => {
      const uncaughtHandler = (error: Error) => onError(error, 'uncaughtException');
      const rejectionHandler = (reason: unknown) => onError(reason, 'unhandledRejection');
      const unsubscribes: Array<() => void> = [];

      if (options.captureUncaught && typeof process !== 'undefined' && process.on) {
        process.on('uncaughtException', uncaughtHandler);
        unsubscribes.push(() => process.off('uncaughtException', uncaughtHandler));
      }
      if (options.captureRejection && typeof process !== 'undefined' && process.on) {
        process.on('unhandledRejection', rejectionHandler);
        unsubscribes.push(() => process.off('unhandledRejection', rejectionHandler));
      }

      return () => {
        unsubscribes.forEach((fn) => {
          try { fn(); } catch { /* 静默 */ }
        });
      };
    },
  };
}

/**
 * 浏览器环境全局错误源（window.addEventListener）
 *
 * 用 globalThis 安全访问浏览器全局（避免 tsconfig 无 DOM lib 时 window 未声明）；
 * 事件对象用 any 类型（ErrorEvent/PromiseRejectionEvent 属 DOM lib，此处结构化访问）。
 */
function createBrowserErrorSource(options: { captureUncaught: boolean; captureRejection: boolean }): GlobalErrorSource {
  return {
    capture: (onError) => {
      const unsubscribes: Array<() => void> = [];
      // globalThis 上的 window（浏览器存在，Node 为 undefined）
      const win = (globalThis as Record<string, any>).window;
      if (win && typeof win.addEventListener === 'function') {
        if (options.captureUncaught) {
          const errorHandler = (event: any) => onError(event?.error ?? new Error(String(event?.message)), 'uncaughtException');
          win.addEventListener('error', errorHandler);
          unsubscribes.push(() => {
            try { win.removeEventListener('error', errorHandler); } catch { /* 静默 */ }
          });
        }
        if (options.captureRejection) {
          const rejectionHandler = (event: any) => onError(event?.reason, 'unhandledRejection');
          win.addEventListener('unhandledrejection', rejectionHandler);
          unsubscribes.push(() => {
            try { win.removeEventListener('unhandledrejection', rejectionHandler); } catch { /* 静默 */ }
          });
        }
      }
      return () => {
        unsubscribes.forEach((fn) => {
          try { fn(); } catch { /* 静默 */ }
        });
      };
    },
  };
}

/**
 * 无操作错误源（测试/未知环境回退；capture 返回空取消函数）
 */
function createNoopErrorSource(): GlobalErrorSource {
  return {
    capture: () => () => { /* 无操作 */ },
  };
}

/**
 * 自动检测环境错误源
 *
 * Node（process 存在）→ NodeErrorSource；浏览器（window 存在）→ BrowserErrorSource；
 * 其他 → NoopErrorSource（测试/未知环境，手动 captureError 仍可用）。
 */
function createDefaultErrorSource(options: { captureUncaught: boolean; captureRejection: boolean }): GlobalErrorSource {
  if (typeof process !== 'undefined' && typeof process.on === 'function') {
    return createNodeErrorSource(options);
  }
  const win = (globalThis as Record<string, any>).window;
  if (win && typeof win.addEventListener === 'function') {
    return createBrowserErrorSource(options);
  }
  return createNoopErrorSource();
}

/**
 * 生成报告唯一标识
 */
function generateReportId(): string {
  return `stability-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 从未知错误提取 Error 对象
 */
function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  const error = new Error(String(value));
  // 非 Error 值：挂原始值供诊断
  (error as Error & { originalValue?: unknown }).originalValue = value;
  return error;
}

/**
 * 稳定性监控器
 *
 * 全局错误捕获（uncaughtException/unhandledRejection）+ 崩溃报告 + 错误监控聚合。
 * 经 ReporterCenter 分发崩溃报告（复用现有上报基础设施）；限流防崩溃风暴洪水。
 *
 * @example
 * ```typescript
 * import { StabilityMonitor, ReporterCenter } from '@oh-arsenal/core';
 *
 * const monitor = new StabilityMonitor({
 *   reporterCenter: ReporterCenter,  // 崩溃报告经 ReporterCenter 分发
 *   onCrash: (report) => console.error('CRASH:', report.error.message),
 *   recordOperations: true,          // 记录最近操作供崩溃上下文
 * });
 *
 * monitor.start();  // 开始全局错误捕获
 *
 * // 记录操作上下文（崩溃时附入报告）
 * monitor.recordOperation('resolve:database', 'inject', 12);
 *
 * // 手动捕获非致命错误（错误监控）
 * monitor.captureError(new Error('non-fatal'), { module: 'app', operation: 'custom' });
 *
 * // 查看聚合统计
 * console.log(monitor.getAggregation());
 *
 * monitor.dispose();
 * ```
 */
export class StabilityMonitor {
  private config: Required<Omit<StabilityConfig, 'errorSource' | 'reporterCenter' | 'onCrash' | 'onError' | 'sanitizeStack'>> &
    Pick<StabilityConfig, 'errorSource' | 'reporterCenter' | 'onCrash' | 'onError' | 'sanitizeStack'>;
  private errorSource: GlobalErrorSource;
  private unsubscribe?: () => void;
  private running: boolean = false;
  private startTime: number = 0;
  /** 报告环形缓冲（最新在后） */
  private recentReports: StabilityReport[] = [];
  /** 操作环形缓冲（最新在后；recordOperations 启用时） */
  private recentOperations: OperationRecord[] = [];
  /** 限流时间戳窗口（滑动窗口：最近 N 次捕获的时间戳） */
  private captureTimestamps: number[] = [];
  /** 聚合计数 */
  private counters: {
    totalCount: number;
    crashCount: number;
    errorCount: number;
    droppedCount: number;
    byModule: Record<string, number>;
    byCode: Record<string, number>;
    byType: Record<string, number>;
  } = {
    totalCount: 0,
    crashCount: 0,
    errorCount: 0,
    droppedCount: 0,
    byModule: {},
    byCode: {},
    byType: {},
  };
  private disposed: boolean = false;

  constructor(config: StabilityConfig = {}) {
    this.config = {
      enabled: config.enabled ?? true,
      errorSource: config.errorSource ?? createDefaultErrorSource({
        captureUncaught: config.captureUncaughtException ?? true,
        captureRejection: config.captureUnhandledRejection ?? true,
      }),
      captureUncaughtException: config.captureUncaughtException ?? true,
      captureUnhandledRejection: config.captureUnhandledRejection ?? true,
      fatalUnhandledRejection: config.fatalUnhandledRejection ?? false,
      rateLimit: config.rateLimit ?? { maxPerWindow: 10, windowMs: 60000 },
      maxRecentReports: config.maxRecentReports ?? 20,
      maxRecentOperations: config.maxRecentOperations ?? 10,
      recordOperations: config.recordOperations ?? false,
      reporterCenter: config.reporterCenter,
      onCrash: config.onCrash,
      onError: config.onError,
      logOnError: config.logOnError ?? true,
      sanitizeStack: config.sanitizeStack,
    };
    this.errorSource = this.config.errorSource ?? createDefaultErrorSource({
      captureUncaught: this.config.captureUncaughtException,
      captureRejection: this.config.captureUnhandledRejection,
    });
  }

  // ========== 生命周期 ==========

  /**
   * 启动监控（注册全局错误捕获；幂等）
   *
   * enabled=false 时不注册错误源（仅手动 captureError 可用）。
   */
  start(): void {
    if (this.disposed || this.running) return;
    this.running = true;
    this.startTime = Date.now();

    if (!this.config.enabled) return; // 禁用：不注册全局源

    // 注册全局错误源捕获
    this.unsubscribe = this.errorSource.capture((error, type) => {
      this.handleError(error, type);
    });

    if (this.config.logOnError) {
      Logger.info('core', `StabilityMonitor started (uncaught=${this.config.captureUncaughtException}, rejection=${this.config.captureUnhandledRejection})`);
    }
  }

  /**
   * 停止监控（取消全局错误捕获；保留历史与统计）
   *
   * 停止后手动 captureError 仍可用（错误监控不依赖全局源）。
   */
  stop(): void {
    if (!this.running) return;
    this.running = false;

    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = undefined;
    }

    if (this.config.logOnError) {
      Logger.info('core', 'StabilityMonitor stopped');
    }
 }

  /**
   * 销毁监控（停止 + 清理历史/统计/操作记录）
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();

    // 清理错误源资源
    if (this.errorSource.dispose) {
      try { this.errorSource.dispose(); } catch { /* 静默 */ }
    }

    // 清空状态
    this.recentReports = [];
    this.recentOperations = [];
    this.captureTimestamps = [];
    this.counters = {
      totalCount: 0,
      crashCount: 0,
      errorCount: 0,
      droppedCount: 0,
      byModule: {},
      byCode: {},
      byType: {},
    };
    this.startTime = 0;
  }

  /**
   * 是否运行中
   */
  isRunning(): boolean {
    return this.running && !this.disposed;
  }

  // ========== 错误捕获 ==========

  /**
   * 手动捕获非致命错误（错误监控）
   *
   * 不依赖全局源——停止/禁用状态下仍可用。
   *
   * @param error - 错误对象（或任意值，内部转 Error）
   * @param context - 上下文（module/operation/extra）
   *
   * @example
   * ```typescript
   * monitor.captureError(new Error('validation failed'), { module: 'app', operation: 'form:submit' });
   * ```
   */
  captureError(error: unknown, context?: { module?: ErrorModule; operation?: string; extra?: Record<string, unknown> }): void {
    if (this.disposed) return;
    this.handleError(error, 'manual', context);
  }

  /**
   * 记录最近操作（崩溃上下文用；recordOperations=true 时生效）
   *
   * @param name - 操作名称（如 'resolve:database'）
   * @param module - 来源模块
   * @param duration - 操作耗时（毫秒，可选）
   *
   * @example
   * ```typescript
   * monitor.recordOperation('resolve:database', 'inject', 12);
   * // 后续崩溃时报告附带 recentOperations（含此操作）
   * ```
   */
  recordOperation(name: string, module: ErrorModule, duration?: number): void {
    if (this.disposed || !this.config.recordOperations) return;

    this.recentOperations.push({
      name,
      module,
      timestamp: Date.now(),
      duration,
    });

    // 环形缓冲：超限丢弃最旧
    while (this.recentOperations.length > this.config.maxRecentOperations) {
      this.recentOperations.shift();
    }
  }

  // ========== 查询 ==========

  /**
   * 获取错误聚合统计
   *
   * 按模块/错误码/捕获类型聚合 + 最近报告 + 速率。
   *
   * @example
   * ```typescript
   * const agg = monitor.getAggregation();
   * console.log(agg.byModule);      // { inject: 3, state: 1, ... }
   * console.log(agg.ratePerMinute); // 5.2
   * console.log(agg.recentReports); // 最近 20 条报告
   * ```
   */
  getAggregation(): ErrorAggregation {
    const now = Date.now();
    const windowMs = this.config.rateLimit.windowMs;
    const windowMinutes = Math.max(windowMs / 60000, 0.001); // 避免除零

    // 速率：最近窗口内捕获数 / 窗口分钟数
    const recentCaptures = this.captureTimestamps.filter((t) => now - t < windowMs).length;
    const ratePerMinute = recentCaptures / windowMinutes;

    return {
      totalCount: this.counters.totalCount,
      crashCount: this.counters.crashCount,
      errorCount: this.counters.errorCount,
      byModule: { ...this.counters.byModule },
      byCode: { ...this.counters.byCode },
      byType: { ...this.counters.byType },
      recentReports: [...this.recentReports], // 副本
      ratePerMinute,
      rateLimited: recentCaptures >= this.config.rateLimit.maxPerWindow && this.config.rateLimit.maxPerWindow > 0,
    };
  }

  /**
   * 获取稳定性统计信息
   */
  getStats(): StabilityStats {
    return {
      running: this.isRunning(),
      uptime: this.running && this.startTime > 0 ? Date.now() - this.startTime : 0,
      totalCount: this.counters.totalCount,
      crashCount: this.counters.crashCount,
      errorCount: this.counters.errorCount,
      droppedCount: this.counters.droppedCount,
      operationCount: this.recentOperations.length,
    };
  }

  /**
   * 获取最近报告（环形缓冲，最新在后）
   *
   * @param limit - 仅返回最近 N 条（不传返回全部）
   */
  getRecentReports(limit?: number): StabilityReport[] {
    const source = this.recentReports;
    const slice = limit !== undefined && limit >= 0 ? source.slice(-limit) : source;
    // 深拷贝副本（含嵌套 error/recentOperations，防外部修改内部状态）
    return slice.map((r) => ({
      ...r,
      error: { ...r.error },
      recentOperations: r.recentOperations ? r.recentOperations.map((op) => ({ ...op })) : undefined,
      extra: r.extra ? { ...r.extra } : undefined,
    }));
  }

  // ========== 内部实现 ==========

  /**
   * 处理捕获的错误（核心：限流 → 构建报告 → 聚合 → 分发）
   *
   * @param error - 原始错误（unknown，内部转 Error）
   * @param type - 捕获类型
   * @param context - 手动捕获上下文（manual 类型用）
   */
  private handleError(error: unknown, type: ErrorCaptureType, context?: { module?: ErrorModule; operation?: string; extra?: Record<string, unknown> }): void {
    if (this.disposed) return;

    const now = Date.now();

    // 限流检查（滑动窗口）
    if (this.config.rateLimit.maxPerWindow > 0) {
      // 清理过期时间戳
      this.captureTimestamps = this.captureTimestamps.filter((t) => now - t < this.config.rateLimit.windowMs);
      // 超出限流：丢弃（计入 droppedCount，不分发）
      if (this.captureTimestamps.length >= this.config.rateLimit.maxPerWindow) {
        this.counters.droppedCount++;
        if (this.config.logOnError) {
          Logger.warn('core', `StabilityMonitor rate limit reached (${this.config.rateLimit.maxPerWindow}/${this.config.rateLimit.windowMs}ms), dropping capture`);
        }
        return;
      }
      this.captureTimestamps.push(now);
    }

    // 构建稳定性报告
    const errorObj = toError(error);
    const fatal = type === 'uncaughtException' || (type === 'unhandledRejection' && this.config.fatalUnhandledRejection);
    const module = context?.module ?? (type === 'manual' ? 'app' : 'core');
    const report = this.buildReport(errorObj, type, fatal, module, context?.operation, context?.extra);

    // 聚合计数
    this.counters.totalCount++;
    if (fatal) {
      this.counters.crashCount++;
    } else {
      this.counters.errorCount++;
    }
    this.counters.byModule[module] = (this.counters.byModule[module] ?? 0) + 1;
    const code = errorObj.name || 'unknown';
    this.counters.byCode[code] = (this.counters.byCode[code] ?? 0) + 1;
    this.counters.byType[type] = (this.counters.byType[type] ?? 0) + 1;

    // 环形缓冲：最近报告
    this.recentReports.push(report);
    while (this.recentReports.length > this.config.maxRecentReports) {
      this.recentReports.shift();
    }

    // 日志（直接方法调用保持 this 绑定；不可解构引用 Logger.warn/error 否则 this 丢失）
    if (this.config.logOnError) {
      const message = `StabilityMonitor captured [${type}${fatal ? '/FATAL' : ''}]: ${report.error.message}`;
      if (fatal) {
        Logger.error('core', message);
      } else {
        Logger.warn('core', message);
      }
    }

    // 分发到 ReporterCenter（复用现有上报基础设施）
    if (this.config.reporterCenter) {
      this.dispatchToReporterCenter(report);
    }

    // 回调通知（onCrash/onError）
    if (fatal && this.config.onCrash) {
      this.safeInvoke(() => this.config.onCrash!(report), 'onCrash');
    } else if (!fatal && this.config.onError) {
      this.safeInvoke(() => this.config.onError!(report), 'onError');
    }
  }

  /**
   * 构建稳定性报告
   */
  private buildReport(
    error: Error,
    type: ErrorCaptureType,
    fatal: boolean,
    module: ErrorModule,
    operation?: string,
    extra?: Record<string, unknown>
  ): StabilityReport {
    // 堆栈（可选裁剪）
    let stack = error.stack;
    if (stack && this.config.sanitizeStack) {
      try {
        stack = this.config.sanitizeStack(stack);
      } catch {
        // 裁剪抛错：保留原始堆栈
      }
    }

    // 错误码（各模块枚举值或 name）
    const code = (error as Error & { code?: string }).code ?? error.name;

    // 最近操作上下文（recordOperations 启用时）
    const recentOperations = this.config.recordOperations
      ? this.recentOperations.map((op) => ({ ...op }))
      : undefined;

    return {
      id: generateReportId(),
      error: {
        message: error.message,
        name: error.name,
        stack,
        code,
      },
      type,
      fatal,
      timestamp: Date.now(),
      module,
      operation,
      recentOperations,
      extra,
    };
  }

  /**
   * 分发报告到 ReporterCenter（转换为 ErrorReport 格式）
   *
   * ReporterCenter.dispatch 接收 ErrorReport；StabilityReport 转换为 ErrorReport：
   * - message/name/code → ErrorReport 对应字段
   * - module → ErrorReport.module
   * - recovered=false（全局捕获的错误未恢复）
   * - stack/extra/timestamp 透传
   */
  private dispatchToReporterCenter(report: StabilityReport): void {
    if (!this.config.reporterCenter) return;

    const errorReport: ErrorReport = {
      message: report.error.message,
      name: report.error.name,
      code: report.error.code ?? 'STABILITY_CAPTURE',
      module: report.module ?? 'core',
      operation: report.operation,
      extra: {
        ...report.extra,
        stabilityType: report.type,
        fatal: report.fatal,
        reportId: report.id,
        recentOperations: report.recentOperations,
      },
      timestamp: report.timestamp,
      stack: report.error.stack,
      recovered: false, // 全局捕获的错误未恢复
    };

    try {
      const result = this.config.reporterCenter.dispatch(errorReport);
      // 异步分发：容错（reject 不影响主流程）
      if (result instanceof Promise) {
        result.catch(() => {
          // ReporterCenter dispatch 失败：静默（本地聚合已完成）
        });
      }
    } catch {
      // dispatch 同步抛错：静默
    }
  }

  /**
   * 安全调用回调（容错：回调抛错不中断主流程）
   */
  private safeInvoke(fn: () => void, callbackName: string): void {
    try {
      fn();
    } catch (error) {
      if (this.config.logOnError) {
        Logger.error('core', `StabilityMonitor ${callbackName} callback threw:`, error);
      }
    }
  }
}

/**
 * 创建稳定性监控器
 *
 * @param config - 监控配置
 * @returns StabilityMonitor 实例
 *
 * @example
 * ```typescript
 * const monitor = createStabilityMonitor({ reporterCenter: ReporterCenter });
 * monitor.start();
 * ```
 */
export function createStabilityMonitor(config: StabilityConfig = {}): StabilityMonitor {
  return new StabilityMonitor(config);
}