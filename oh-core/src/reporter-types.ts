/**
 * OH-Arsenal 错误上报注册中心类型定义
 *
 * 提供全局 reporter 注册、分发与过滤能力
 *
 * @packageDocumentation
 */

import type { ErrorReport } from './types';

/**
 * 错误上报处理函数
 *
 * 返回 Promise 时支持异步上报（超时由 dispatcher 控制）
 */
export type ErrorReportHandler = (report: ErrorReport) => void | Promise<void>;

/**
 * Reporter 注册配置
 */
export interface ReporterRegistration {
  /** 唯一标识（重复注册会覆盖） */
  name: string;
  /** 处理函数 */
  handler: ErrorReportHandler;
  /** 优先级（数值越小越先执行，默认 0） */
  priority?: number;
  /** 过滤条件（仅处理匹配的 report，不传则处理全部） */
  filter?: (report: ErrorReport) => boolean;
  /** 是否启用（默认 true） */
  enabled?: boolean;
  /** 单次上报超时（毫秒，仅对 Promise handler 生效，默认 5000） */
  timeout?: number;
}

/**
 * Reporter 注册信息（内部）
 */
export interface ReporterEntry {
  name: string;
  handler: ErrorReportHandler;
  priority: number;
  filter?: (report: ErrorReport) => boolean;
  enabled: boolean;
  timeout: number;
  /** 注册时间戳 */
  registeredAt: number;
  /** 累计处理次数 */
  handledCount: number;
  /** 累计失败次数 */
  failedCount: number;
  /** 最近一次处理时间戳 */
  lastHandledAt: number;
}

/**
 * 上报分发结果
 */
export interface DispatchResult {
  /** 分发的 report */
  report: ErrorReport;
  /** 各 reporter 的处理结果（按优先级顺序） */
  results: Array<{
    name: string;
    status: 'success' | 'failed' | 'skipped' | 'timeout';
    duration?: number;
    error?: string;
  }>;
  /** 总分发耗时（毫秒） */
  totalDuration: number;
  /** 分发时间戳 */
  timestamp: number;
}

/**
 * 上报注册中心配置
 */
export interface ReporterCenterConfig {
  /** 是否启用（默认 true） */
  enabled?: boolean;
  /** 最大保留的分发记录数（默认 50） */
  maxDispatchHistory?: number;
  /** 全局分发超时（毫秒，对所有 reporter 生效，默认 10000） */
  globalTimeout?: number;
  /** 分发完成回调（每次 dispatch 后触发） */
  onDispatch?: (result: DispatchResult) => void;
}