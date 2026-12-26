/**
 * OH-Arsenal 核心模块类型定义
 *
 * 提供跨模块统一的错误边界、日志与诊断能力
 *
 * @packageDocumentation
 */

/**
 * 统一错误码（跨模块聚合）
 *
 * 各模块保留自有错误码枚举，ErrorBoundary 通过 module 字段区分来源
 */
export enum CoreErrorCode {
  /** 未知错误（无法归类） */
  UNKNOWN = 'UNKNOWN',
  /** 回调/处理器执行失败 */
  CALLBACK_FAILED = 'CALLBACK_FAILED',
  /** 恢复策略执行失败 */
  RECOVERY_FAILED = 'RECOVERY_FAILED',
  /** 上报通道失败 */
  REPORT_FAILED = 'REPORT_FAILED',
  /** 边界已销毁后仍被使用 */
  BOUNDARY_DISPOSED = 'BOUNDARY_DISPOSED',
}

/**
 * 错误来源模块标识
 */
export type ErrorModule = 'inject' | 'state' | 'bridge' | 'persist' | 'core' | 'app';

/**
 * 错误上下文（捕获时附加的诊断信息）
 */
export interface ErrorContext {
  /** 来源模块 */
  module: ErrorModule;
  /** 操作标识（如 provider 名、store 名、channel 名、key） */
  operation?: string;
  /** 额外诊断数据（键值对，避免敏感信息） */
  extra?: Record<string, unknown>;
  /** 捕获时间戳（毫秒） */
  timestamp: number;
}

/**
 * 错误报告（上报载荷）
 */
export interface ErrorReport {
  /** 错误消息 */
  message: string;
  /** 错误名（如 InjectError / TypeError） */
  name: string;
  /** 原始错误码（各模块枚举值或 CoreErrorCode） */
  code: string;
  /** 来源模块 */
  module: ErrorModule;
  /** 操作标识 */
  operation?: string;
  /** 额外诊断数据 */
  extra?: Record<string, unknown>;
  /** 捕获时间戳 */
  timestamp: number;
  /** 堆栈（可选，生产环境可裁剪） */
  stack?: string;
  /** 恢复结果 */
  recovered: boolean;
  /** 恢复策略名称（若已应用） */
  recoveryStrategy?: string;
}

/**
 * 错误处理策略函数
 *
 * 返回 true 表示已恢复（调用方可继续使用），返回 false 表示无法恢复
 */
export type RecoveryStrategy = (error: Error, context: ErrorContext) => boolean | Promise<boolean>;

/**
 * 错误上报函数
 */
export type ErrorReporter = (report: ErrorReport) => void | Promise<void>;

/**
 * ErrorBoundary 配置
 */
export interface ErrorBoundaryConfig {
  /** 来源模块标识 */
  module: ErrorModule;
  /** 是否启用（默认 true） */
  enabled?: boolean;
  /** 默认恢复策略（可选） */
  recovery?: RecoveryStrategy;
  /** 错误上报函数（可选，不传则仅本地记录） */
  reporter?: ErrorReporter;
  /** 最大保留的错误记录数（默认 50，环形缓冲） */
  maxRecords?: number;
  /** 是否在捕获时输出日志（默认 true，受 Logger 级别控制） */
  logOnError?: boolean;
}

/**
 * 错误记录（内部环形缓冲条目）
 */
export interface ErrorRecord {
  report: ErrorReport;
  context: ErrorContext;
  error: Error;
}

/**
 * 日志级别
 */
export enum LogLevel {
  /** 不输出 */
  silent = 0,
  /** 仅错误 */
  error = 1,
  /** 警告 + 错误 */
  warn = 2,
  /** 信息 + 警告 + 错误 */
  info = 3,
  /** 调试（最详细） */
  debug = 4,
}

/**
 * Logger 配置
 */
export interface LoggerConfig {
  /** 日志级别（默认 info） */
  level?: LogLevel;
  /** 日志前缀（默认 '[OH-Arsenal]'） */
  prefix?: string;
  /** 是否输出到 console（默认 true） */
  console?: boolean;
  /** 日志历史记录上限（默认 100） */
  maxHistory?: number;
}

/**
 * 日志条目
 */
export interface LogEntry {
  level: Exclude<LogLevel, LogLevel.silent>;
  module: ErrorModule;
  message: string;
  data?: unknown[];
  timestamp: number;
}