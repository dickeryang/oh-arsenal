import type { LoggerConfig, LogEntry, LogLevel as LogLevelType } from './types';
import { LogLevel, type ErrorModule } from './types';

/**
 * 分级日志器（单例）
 *
 * 统一四模块的调试输出：可开关、分级、带前缀、保留历史。
 * 各模块现有 console.log/error 调用可逐步迁移到 Logger，
 * 也可通过 setLevel 全局静默。
 *
 * @example
 * ```typescript
 * import { Logger } from '@oh-arsenal/core';
 *
 * // 全局配置
 * Logger.configure({ level: LogLevel.debug, prefix: '[OH-Arsenal]' });
 *
 * // 分模块输出
 * Logger.debug('state', 'Store created', ['counter']);
 * Logger.info('bridge', 'Event published', ['user:login']);
 * Logger.warn('persist', 'Lazy persist pending', ['user_store']);
 * Logger.error('inject', 'Resolve failed', ['database']);
 *
 * // 查看历史（DevTools 面板消费）
 * console.log(Logger.getHistory());
 * ```
 */
class LoggerImpl {
  private level: LogLevelType;
  private prefix: string;
  private useConsole: boolean;
  private history: LogEntry[] = [];
  private maxHistory: number;

  constructor(config: LoggerConfig = {}) {
    this.level = config.level ?? LogLevel.info;
    this.prefix = config.prefix ?? '[OH-Arsenal]';
    this.useConsole = config.console ?? true;
    this.maxHistory = config.maxHistory ?? 100;
  }

  /**
   * 全局配置
   *
   * @param config - 日志配置（level/prefix/console/maxHistory）
   */
  configure(config: LoggerConfig): void {
    if (config.level !== undefined) this.level = config.level;
    if (config.prefix !== undefined) this.prefix = config.prefix;
    if (config.console !== undefined) this.useConsole = config.console;
    if (config.maxHistory !== undefined) this.maxHistory = config.maxHistory;
  }

  /**
   * 设置日志级别（快捷方法）
   *
   * @param level - 目标级别
   */
  setLevel(level: LogLevelType): void {
    this.level = level;
  }

  /**
   * 获取当前级别
   */
  getLevel(): LogLevelType {
    return this.level;
  }

  /**
   * 调试级日志（最详细，仅 level >= debug 输出）
   *
   * @param module - 来源模块
   * @param message - 消息
   * @param data - 附加数据
   */
  debug(module: ErrorModule, message: string, ...data: unknown[]): void {
    this.emit(LogLevel.debug, module, message, data);
  }

  /**
   * 信息级日志
   */
  info(module: ErrorModule, message: string, ...data: unknown[]): void {
    this.emit(LogLevel.info, module, message, data);
  }

  /**
   * 警告级日志
   */
  warn(module: ErrorModule, message: string, ...data: unknown[]): void {
    this.emit(LogLevel.warn, module, message, data);
  }

  /**
   * 错误级日志（始终记录历史，输出受级别控制）
   */
  error(module: ErrorModule, message: string, ...data: unknown[]): void {
    this.emit(LogLevel.error, module, message, data);
  }

  /**
   * 获取日志历史（DevTools 面板消费，最新在后）
   *
   * @param filter - 可选过滤（module 或级别下限）
   */
  getHistory(filter?: { module?: ErrorModule; minLevel?: LogLevelType }): LogEntry[] {
    let entries = this.history;
    if (filter?.module) {
      entries = entries.filter((e) => e.module === filter.module);
    }
    if (filter?.minLevel !== undefined) {
      entries = entries.filter((e) => e.level >= filter.minLevel!);
    }
    return [...entries];
  }

  /**
   * 清空日志历史
   */
  clearHistory(): void {
    this.history = [];
  }

  /**
   * 创建模块作用域日志器（绑定 module，简化调用）
   *
   * @param module - 模块标识
   * @returns 绑定 module 的日志方法集
   *
   * @example
   * ```typescript
   * const log = Logger.scope('state');
   * log.debug('Store created');  // 无需每次传 module
   * ```
   */
  scope(module: ErrorModule): {
    debug: (message: string, ...data: unknown[]) => void;
    info: (message: string, ...data: unknown[]) => void;
    warn: (message: string, ...data: unknown[]) => void;
    error: (message: string, ...data: unknown[]) => void;
  } {
    return {
      debug: (message, ...data) => this.debug(module, message, ...data),
      info: (message, ...data) => this.info(module, message, ...data),
      warn: (message, ...data) => this.warn(module, message, ...data),
      error: (message, ...data) => this.error(module, message, ...data),
    };
  }

  /**
   * 核心输出：级别过滤 → 历史记录 → console 输出
   */
  private emit(level: LogLevelType, module: ErrorModule, message: string, data: unknown[]): void {
    // 1. 始终记录历史（error 级别即使输出被级别抑制也保留，供事后诊断）
    const entry: LogEntry = {
      level: level as Exclude<LogLevelType, LogLevel.silent>,
      module,
      message,
      data: data.length > 0 ? data : undefined,
      timestamp: Date.now(),
    };
    this.history.push(entry);
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }

    // 2. 级别过滤输出
    if (level > this.level) return;
    if (!this.useConsole) return;

    const tag = `${this.prefix}[${module}]`;
    switch (level) {
      case LogLevel.debug:
        // eslint-disable-next-line no-console
        console.debug(`${tag} ${message}`, ...data);
        break;
      case LogLevel.info:
        // eslint-disable-next-line no-console
        console.info(`${tag} ${message}`, ...data);
        break;
      case LogLevel.warn:
        // eslint-disable-next-line no-console
        console.warn(`${tag} ${message}`, ...data);
        break;
      case LogLevel.error:
        // eslint-disable-next-line no-console
        console.error(`${tag} ${message}`, ...data);
        break;
      default:
        break;
    }
  }
}

/**
 * 全局 Logger 单例
 *
 * 四模块共享同一实例，保证级别/前缀配置全局一致。
 */
export const Logger = new LoggerImpl();

export { LoggerImpl };