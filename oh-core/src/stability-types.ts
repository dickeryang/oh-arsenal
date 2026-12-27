/**
 * OH-Arsenal 稳定性监控类型定义
 *
 * 全局错误捕获（uncaughtException/unhandledRejection）+ 崩溃报告 + 错误监控聚合。
 * 通过可注入的 GlobalErrorSource 抽象平台错误源（Node process / 浏览器 window / 自定义），
 * 不耦合具体运行时；经 ReporterCenter 分发崩溃报告（复用现有上报基础设施）。
 *
 * @packageDocumentation
 */

import type { ErrorReport, ErrorModule } from './types';

/**
 * 错误捕获类型
 *
 * - `uncaughtException`：同步未捕获错误（通常致命，应用可能处于未定义状态）
 * - `unhandledRejection`：异步未处理的 Promise rejection（可配置是否视为致命）
 * - `manual`：手动 captureError 调用（非致命，错误监控）
 */
export type ErrorCaptureType = 'uncaughtException' | 'unhandledRejection' | 'manual';

/**
 * 全局错误源接口（平台抽象）
 *
 * 实现者负责监听平台全局错误事件并回调；StabilityMonitor 通过此接口捕获，
 * 不耦合具体运行时（Node/Browser/ArkTS/测试 mock）。
 *
 * 实现要求：
 * - capture 注册错误监听，返回取消订阅函数
 * - 捕获到错误时调用 onError（error 为原始错误对象，type 为捕获类型）
 * - dispose 清理解析资源（可选；取消订阅已足够）
 *
 * @example
 * ```typescript
 * // Node 环境错误源
 * const nodeSource: GlobalErrorSource = {
 *   capture: (onError) => {
 *     const uncaught = (err: Error) => onError(err, 'uncaughtException');
 *     const rejection = (reason: unknown) => onError(reason, 'unhandledRejection');
 *     process.on('uncaughtException', uncaught);
 *     process.on('unhandledRejection', rejection);
 *     return () => {
 *       process.off('uncaughtException', uncaught);
 *       process.off('unhandledRejection', rejection);
 *     };
 *   },
 * };
 * ```
 */
export interface GlobalErrorSource {
  /**
   * 注册全局错误捕获
   *
   * @param onError - 错误回调（原始错误 + 捕获类型）
   * @returns 取消订阅函数
   */
  capture(onError: (error: unknown, type: ErrorCaptureType) => void): () => void;

  /**
   * 清理资源（可选；取消订阅已足够，此为额外清理钩子）
   */
  dispose?(): void;
}

/**
 * ReporterCenter 形状（结构类型，避免 stability-monitor 紧耦合具体 ReporterCenter 类）
 *
 * oh-core ReporterCenter 满足此结构；StabilityMonitor 通过鸭子类型分发崩溃报告。
 */
export interface ReporterCenterLike {
  /**
   * 分发错误报告到所有注册的 reporter
   *
   * @param report - ErrorReport 格式报告
   */
  dispatch(report: ErrorReport): Promise<unknown> | unknown;
}

/**
 * 操作记录（崩溃上下文用：最近 N 个操作环形缓冲）
 *
 * 启用 recordOperations 后，StabilityMonitor 记录最近操作；崩溃时附入报告供诊断
 * （「崩溃前正在执行什么操作」是崩溃排查的关键上下文）。
 */
export interface OperationRecord {
  /** 操作名称（如 'resolve:database' / 'callAction:increment'） */
  name: string;
  /** 来源模块 */
  module: ErrorModule;
  /** 操作时间戳 */
  timestamp: number;
  /** 操作耗时（毫秒，可选） */
  duration?: number;
}

/**
 * 崩溃/错误报告（StabilityMonitor 产出）
 *
 * 与 ErrorReport（ReporterCenter 格式）互补：CrashReport 携带稳定性专属上下文
 * （捕获类型/致命性/最近操作），ErrorReport 是 ReporterCenter 分发格式。
 * StabilityMonitor 内部将 CrashReport 转换为 ErrorReport 经 ReporterCenter 分发。
 */
export interface StabilityReport {
  /** 报告唯一标识 */
  id: string;
  /** 错误信息 */
  error: {
    /** 错误消息 */
    message: string;
    /** 错误名（TypeError/ReferenceError/InjectError 等） */
    name: string;
    /** 堆栈（生产环境可裁剪） */
    stack?: string;
    /** 原始错误码（各模块枚举值，可选） */
    code?: string;
  };
  /** 捕获类型 */
  type: ErrorCaptureType;
  /** 是否致命（uncaughtException 通常 true；unhandledRejection 可配置） */
  fatal: boolean;
  /** 捕获时间戳 */
  timestamp: number;
  /** 来源模块（uncaught 通常 'core'/'app'；manual 可指定） */
  module?: ErrorModule;
  /** 操作标识（manual 捕获可指定） */
  operation?: string;
  /** 最近操作上下文（recordOperations 启用时附入） */
  recentOperations?: OperationRecord[];
  /** 额外诊断数据 */
  extra?: Record<string, unknown>;
}

/**
 * 错误聚合统计（错误监控能力）
 *
 * 按模块/错误码/捕获类型聚合计数 + 最近错误环形缓冲 + 速率计算。
 * 供仪表盘/告警/诊断消费（「哪些模块错误最多」「错误速率是否异常」）。
 */
export interface ErrorAggregation {
  /** 总捕获数（crash + error） */
  totalCount: number;
  /** 致命错误数（crash） */
  crashCount: number;
  /** 非致命错误数（error） */
  errorCount: number;
  /** 按模块聚合计数（{ inject: 3, state: 1, ... }） */
  byModule: Record<string, number>;
  /** 按错误码聚合计数（{ TYPE_ERROR: 2, ... }；无 code 计入 'unknown'） */
  byCode: Record<string, number>;
  /** 按捕获类型聚合计数（{ uncaughtException: 1, manual: 5, ... }） */
  byType: Record<string, number>;
  /** 最近错误报告（环形缓冲，最新在后；上限 maxCrashHistory） */
  recentReports: StabilityReport[];
  /** 每分钟错误速率（最近 rateLimit.windowMs 窗口内 totalCount / 窗口分钟数） */
  ratePerMinute: number;
  /** 是否触发限流（最近窗口内捕获数 ≥ maxPerWindow） */
  rateLimited: boolean;
}

/**
 * 稳定性监控统计信息
 */
export interface StabilityStats {
  /** 是否运行中（已 start 未 stop/dispose） */
  running: boolean;
  /** 运行时长（毫秒，自 start 起；未 start 为 0） */
  uptime: number;
  /** 总捕获数 */
  totalCount: number;
  /** 致命错误数（crash） */
  crashCount: number;
  /** 非致命错误数 */
  errorCount: number;
  /** 限流丢弃数（超出 rateLimit 被丢弃的捕获） */
  droppedCount: number;
  /** 最近操作记录数（recordOperations 启用时） */
  operationCount: number;
}

/**
 * 稳定性监控配置
 */
export interface StabilityConfig {
  /**
   * 是否启用（默认 true；禁用时 start 不注册错误源）
   */
  enabled?: boolean;

  /**
   * 全局错误源（可选；不传时自动检测环境：Node process / 浏览器 window / 无操作回退）
   *
   * 测试环境注入 mock 源（手动 trigger）；生产环境通常用默认自动检测。
   */
  errorSource?: GlobalErrorSource;

  /**
   * 是否捕获 uncaughtException（默认 true）
   */
  captureUncaughtException?: boolean;

  /**
   * 是否捕获 unhandledRejection（默认 true）
 */
  captureUnhandledRejection?: boolean;

  /**
   * unhandledRejection 是否视为致命（默认 false；true 时进入 crash 通道）
   *
   * 严格模式可设 true（任何未处理 rejection 都视为崩溃）；默认宽松（仅监控）。
   */
  fatalUnhandledRejection?: boolean;

  /**
   * 限流配置（默认 { maxPerWindow: 10, windowMs: 60000 }）
   *
   * 滑动窗口限流：最近 windowMs 内捕获数 ≥ maxPerWindow 时丢弃后续捕获（计入 droppedCount）。
   * 防崩溃风暴洪水（如循环依赖导致的连续错误淹没 ReporterCenter）。
   * maxPerWindow: 0 表示不限流（不推荐）。
   */
  rateLimit?: { maxPerWindow: number; windowMs: number };

  /**
   * 最近报告环形缓冲上限（默认 20）
   */
  maxRecentReports?: number;

  /**
   * 最近操作记录上限（默认 10；仅 recordOperations=true 生效）
   */
  maxRecentOperations?: number;

  /**
   * 是否记录最近操作（默认 false）
   *
   * 启用后 recordOperation 记录最近 N 个操作；崩溃时附入报告 recentOperations 供诊断。
   */
  recordOperations?: boolean;

  /**
   * ReporterCenter 实例（可选；注入后崩溃/错误报告经其 dispatch 分发到所有 reporter）
   *
   * 不注入时仅本地聚合 + onCrash/onError 回调（无远程上报）。
   */
  reporterCenter?: ReporterCenterLike;

  /**
   * 崩溃回调（致命错误时触发；诊断/UI 提示用）
   */
  onCrash?: (report: StabilityReport) => void;

  /**
   * 错误回调（非致命错误时触发；错误监控用）
   */
  onError?: (report: StabilityReport) => void;

  /**
   * 是否输出日志（默认 true；受 Logger 级别控制）
   */
  logOnError?: boolean;

  /**
   * 堆栈裁剪函数（可选；生产环境裁剪敏感堆栈行）
   *
   * 不传时保留完整堆栈；传入 (stack) => string 自定义裁剪。
   */
  sanitizeStack?: (stack: string) => string;
}