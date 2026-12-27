/**
 * OH-Arsenal 核心模块
 *
 * 提供跨模块统一的错误边界、分级日志与诊断能力
 *
 * @packageDocumentation
 *
 * @example
 * ```typescript
 * import { createErrorBoundary, Logger, LogLevel } from '@oh-arsenal/core';
 *
 * // 错误边界：捕获 + 恢复 + 上报
 * const boundary = createErrorBoundary({
 *   module: 'state',
 *   recovery: (err, ctx) => true,
 *   reporter: (report) => console.warn('error report:', report.code),
 * });
 * boundary.guard(() => store.callAction('risky'), { operation: 'callAction:risky' });
 *
 * // 分级日志
 * Logger.configure({ level: LogLevel.debug });
 * Logger.scope('state').debug('Store created');
 * ```
 */

// 导出错误边界
export { ErrorBoundary, createErrorBoundary, CodedError } from './error-boundary';

// 导出日志器
export { Logger, LoggerImpl } from './logger';

// 导出性能基准工具
export { Profiler, ProfilerImpl } from './profiler';

// 导出错误上报注册中心
export { ReporterCenter, ReporterCenterImpl } from './reporter-center';

// 导出配置中心
export { ConfigCenter, createConfigCenter } from './config-center';

// 导出功能开关
export { FeatureFlagCenter, createFeatureFlagCenter } from './feature-flag';

// 导出稳定性监控
export { StabilityMonitor, createStabilityMonitor } from './stability-monitor';

// 导出 A/B 测试
export { ABTestManager, createABTestManager } from './abtest';

// 导出远程配置
export { RemoteConfigProvider, createRemoteConfigProvider } from './remote-config';

// 导出安全审计
export { SecurityAuditor, createSecurityAuditor } from './security-auditor';

// 导出安全审计类型
export type {
  AuditActionType,
  AuditOutcome,
  AuditRecord,
  PermissionContext,
  PermissionCheckResult,
  PermissionPolicy,
  AuditEvent,
  ComplianceReport,
  SecurityAuditorConfig,
  SecurityAuditorStats,
} from './security-audit-types';

// 导出远程配置类型
export type {
  RemoteConfigStatus,
  RemoteConfigStatusEvent,
  RemoteConfigProviderConfig,
  RemoteConfigStats,
} from './remote-config-types';

// 导出 A/B 测试类型
export type {
  ExperimentStatus,
  ExperimentVariant,
  ExperimentDefinition,
  VariantAssignment,
  MetricObservation,
  VariantMetricStats,
  SignificanceResult,
  ExperimentReport,
  ABTestConfig,
  ABTestStats,
} from './abtest-types';

// 导出稳定性监控类型
export type {
  ErrorCaptureType,
  GlobalErrorSource,
  ReporterCenterLike,
  OperationRecord,
  StabilityReport,
  ErrorAggregation,
  StabilityStats,
  StabilityConfig,
} from './stability-types';

// 导出功能开关类型
export type {
  FlagContext,
  FlagCondition,
  FlagRule,
  FeatureFlagDefinition,
  FlagEvaluation,
  FeatureFlagConfig,
  FeatureFlagStats,
} from './feature-flag-types';

// 导出配置中心类型
export type {
  EnvironmentName,
  ConfigValue,
  ConfigObject,
  ConfigSource,
  ConfigCenterConfig,
  ConfigChangeEvent,
  ConfigCenterStats,
} from './config-types';

// 导出类型定义
export type {
  ErrorContext,
  ErrorReport,
  ErrorRecord,
  ErrorModule,
  RecoveryStrategy,
  ErrorReporter,
  ErrorBoundaryConfig,
  LoggerConfig,
  LogEntry,
} from './types';

// 导出 Profiler 类型
export type {
  ProfilerConfig,
  ProfilerRecord,
  ProfilerStat,
  ProfilerAlert,
  ProfilerSnapshot,
} from './profiler-types';

// 导出 ReporterCenter 类型
export type {
  ErrorReportHandler,
  ReporterRegistration,
  ReporterEntry,
  DispatchResult,
  ReporterCenterConfig,
} from './reporter-types';

// 导出枚举
export { CoreErrorCode, LogLevel } from './types';

// 导出版本信息
export const VERSION = '0.4.0';