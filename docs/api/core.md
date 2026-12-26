# oh-core API 参考

> 核心模块完整 API 文档 — 错误边界与分级日志

---

## 目录

- [ErrorBoundary](#errorboundary)
- [Logger](#logger)
- [类型定义](#类型定义)
- [错误处理](#错误处理)
- [完整示例](#完整示例)
- [最佳实践](#最佳实践)

---

## ErrorBoundary

### 概述

`ErrorBoundary` 是统一错误边界，负责捕获、分类、恢复与上报各模块错误。各模块（inject/state/bridge/persist）可各自实例化一个边界，也可共享全局边界。

### 工厂函数

```typescript
function createErrorBoundary(config: ErrorBoundaryConfig): ErrorBoundary
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `config.module` | `ErrorModule` | 是 | 来源模块标识 |
| `config.enabled` | `boolean` | 否 | 是否启用，默认 `true` |
| `config.recovery` | `RecoveryStrategy` | 否 | 默认恢复策略 |
| `config.reporter` | `ErrorReporter` | 否 | 错误上报函数 |
| `config.maxRecords` | `number` | 否 | 最大错误记录数，默认 `50` |
| `config.logOnError` | `boolean` | 否 | 捕获时是否输出日志，默认 `true` |

**示例**：

```typescript
import { createErrorBoundary } from '@oh-arsenal/core';

const boundary = createErrorBoundary({
  module: 'state',
  recovery: (err, ctx) => {
    console.warn('attempting recovery for', ctx.operation);
    return true; // 已恢复
  },
  reporter: (report) => myAnalytics.track('oh_error', report),
});
```

### 方法

#### guard()

守卫执行：捕获错误并应用恢复策略。

```typescript
guard<T>(fn: () => T, context?: Partial<ErrorContext>): T | undefined
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `fn` | `() => T` | 是 | 可能抛错的同步函数 |
| `context.operation` | `string` | 否 | 操作标识（如 provider 名） |
| `context.extra` | `Record<string, unknown>` | 否 | 额外诊断数据 |

**返回值**：`T | undefined` — fn 的返回值；若 fn 抛错且恢复成功返回 `undefined`，恢复失败则重新抛出 `CodedError`

**示例**：

```typescript
// 正常路径
const user = boundary.guard(() => container.resolve<User>('user'), {
  operation: 'resolve:user',
});

// 错误路径：恢复成功返回 undefined
const safe = boundary.guard(() => riskyOperation(), { operation: 'risky' });

// 错误路径：恢复失败抛出 CodedError（保留原始错误为 cause）
try {
  boundary.guard(() => { throw new Error('failed'); });
} catch (error) {
  console.error(error.cause); // 原始错误
}
```

#### guardAsync()

异步守卫执行。

```typescript
async guardAsync<T>(fn: () => Promise<T>, context?: Partial<ErrorContext>): Promise<T | undefined>
```

**示例**：

```typescript
const data = await boundary.guardAsync(async () => {
  return await api.fetchData();
}, { operation: 'fetchData' });
```

#### report()

手动上报错误（不经过 guard，用于已知错误点的显式上报）。

```typescript
report(error: Error, context?: Partial<ErrorContext>): void
```

**示例**：

```typescript
try {
  await persistor.persist(state);
} catch (error) {
  boundary.report(error, { operation: 'persist:userStore', extra: { key: 'user_store' } });
}
```

#### getRecords() / findRecords() / clearRecords()

错误记录管理（环形缓冲，最新在后）。

```typescript
getRecords(): ReadonlyArray<ErrorRecord>
findRecords(filter: { operation?: string; code?: string }): ErrorRecord[]
clearRecords(): void
```

**示例**：

```typescript
// 查看全部记录
const all = boundary.getRecords();

// 按操作/错误码过滤
const handlerErrors = boundary.findRecords({ code: 'HANDLER_ERROR' });
const publishErrors = boundary.findRecords({ operation: 'publish' });

// 清空
boundary.clearRecords();
```

#### dispose() / isDisposed()

销毁边界：后续 guard 直接透传，不再捕获。

```typescript
dispose(): void
isDisposed(): boolean
```

**示例**：

```typescript
boundary.dispose();
expect(boundary.isDisposed()).toBe(true);
// 后续 guard 直接透传原始错误，不记录
```

---

## Logger

### 概述

`Logger` 是分级日志器（全局单例），统一四模块的调试输出：可开关、分级、带前缀、保留历史。

### 配置

#### configure()

```typescript
configure(config: LoggerConfig): void
```

**参数**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `config.level` | `LogLevel` | `info` | 日志级别 |
| `config.prefix` | `string` | `'[OH-Arsenal]'` | 日志前缀 |
| `config.console` | `boolean` | `true` | 是否输出到 console |
| `config.maxHistory` | `number` | `100` | 日志历史记录上限 |

**示例**：

```typescript
import { Logger, LogLevel } from '@oh-arsenal/core';

Logger.configure({
  level: LogLevel.debug,
  prefix: '[MyApp]',
  console: true,
  maxHistory: 200,
});
```

#### setLevel() / getLevel()

```typescript
setLevel(level: LogLevel): void
getLevel(): LogLevel
```

### LogLevel 枚举

| 级别 | 值 | 说明 |
|------|-----|------|
| `silent` | 0 | 不输出（仍记录历史） |
| `error` | 1 | 仅错误 |
| `warn` | 2 | 警告 + 错误 |
| `info` | 3 | 信息 + 警告 + 错误 |
| `debug` | 4 | 调试（最详细） |

### 日志方法

```typescript
debug(module: ErrorModule, message: string, ...data: unknown[]): void
info(module: ErrorModule, message: string, ...data: unknown[]): void
warn(module: ErrorModule, message: string, ...data: unknown[]): void
error(module: ErrorModule, message: string, ...data: unknown[]): void
```

**示例**：

```typescript
Logger.debug('state', 'Store created', ['counter']);
Logger.info('bridge', 'Event published', ['user:login']);
Logger.warn('persist', 'Lazy persist pending', ['user_store']);
Logger.error('inject', 'Resolve failed', ['database']);
```

### scope()

创建模块作用域日志器（绑定 module，简化调用）。

```typescript
scope(module: ErrorModule): {
  debug: (message: string, ...data: unknown[]) => void;
  info: (message: string, ...data: unknown[]) => void;
  warn: (message: string, ...data: unknown[]) => void;
  error: (message: string, ...data: unknown[]) => void;
}
```

**示例**：

```typescript
const log = Logger.scope('state');
log.debug('Store created');  // 无需每次传 module
log.error('Subscriber error', err);
```

### getHistory() / clearHistory()

```typescript
getHistory(filter?: { module?: ErrorModule; minLevel?: LogLevel }): LogEntry[]
clearHistory(): void
```

**示例**：

```typescript
// 查看全部历史
const all = Logger.getHistory();

// 按模块过滤
const stateLogs = Logger.getHistory({ module: 'state' });

// 按级别下限过滤（数值 ≥ minLevel 的条目）
const warnAndAbove = Logger.getHistory({ minLevel: LogLevel.warn });

// 清空
Logger.clearHistory();
```

---

## 类型定义

### ErrorContext

```typescript
interface ErrorContext {
  module: ErrorModule;           // 来源模块
  operation?: string;             // 操作标识
  extra?: Record<string, unknown>; // 额外诊断数据
  timestamp: number;             // 捕获时间戳
}
```

### ErrorReport

```typescript
interface ErrorReport {
  message: string;         // 错误消息
  name: string;             // 错误名（如 InjectError / TypeError）
  code: string;             // 错误码（各模块枚举值或 CoreErrorCode）
  module: ErrorModule;     // 来源模块
  operation?: string;      // 操作标识
  extra?: Record<string, unknown>;
  timestamp: number;
  stack?: string;          // 堆栈（生产环境可裁剪）
  recovered: boolean;      // 恢复结果
  recoveryStrategy?: string; // 恢复策略名称
}
```

### ErrorModule

```typescript
type ErrorModule = 'inject' | 'state' | 'bridge' | 'persist' | 'core' | 'app';
```

### CoreErrorCode

```typescript
enum CoreErrorCode {
  UNKNOWN = 'UNKNOWN',
  CALLBACK_FAILED = 'CALLBACK_FAILED',
  RECOVERY_FAILED = 'RECOVERY_FAILED',
  REPORT_FAILED = 'REPORT_FAILED',
  BOUNDARY_DISPOSED = 'BOUNDARY_DISPOSED',
}
```

### RecoveryStrategy / ErrorReporter

```typescript
type RecoveryStrategy = (error: Error, context: ErrorContext) => boolean | Promise<boolean>;
type ErrorReporter = (report: ErrorReport) => void | Promise<void>;
```

---

## 错误处理

### 错误码提取规则

ErrorBoundary 按以下优先级提取错误码：

1. 各模块错误类的 `code` 字段（如 `InjectError.code`）
2. 错误名（如 `TypeError`、`RangeError`）
3. 回退到 `CoreErrorCode.UNKNOWN`

### 恢复策略语义

| 返回值 | 含义 | guard 行为 |
|--------|------|------------|
| `true` | 已恢复 | 返回 `undefined`，记录 `recovered: true` |
| `false` | 无法恢复 | 抛出 `CodedError`（cause 为原始错误） |
| `Promise<boolean>` | 异步恢复 | 立即返回 `undefined`，异步结果决定是否补报 |
| 抛错 | 恢复策略自身失败 | 视为恢复失败，抛出 `CodedError` |

### 上报容错

- reporter 同步抛错：静默，不影响主流程
- reporter Promise reject：静默捕获，避免级联错误
- 监听器抛错：静默，不中断其他监听器

---

## 完整示例

### 基础示例

```typescript
import { createErrorBoundary, Logger, LogLevel } from '@oh-arsenal/core';

// 1. 配置日志
Logger.configure({ level: LogLevel.debug, prefix: '[MyApp]' });

// 2. 创建错误边界（带恢复与上报）
const boundary = createErrorBoundary({
  module: 'app',
  recovery: (err, ctx) => {
    Logger.warn('core', `Recovering from ${err.message} (${ctx.operation})`);
    return true;
  },
  reporter: (report) => {
    Logger.error('core', 'Error report:', report.code, report.message);
  },
});

// 3. 守卫执行
const result = boundary.guard(() => {
  throw new Error('something went wrong');
}, { operation: 'riskyOperation' });

// result === undefined（恢复成功）
console.log(boundary.getRecords()); // 1 条记录，recovered: true
```

### 与 oh-state 集成

```typescript
import { defineStore } from '@oh-arsenal/state';
import { createErrorBoundary } from '@oh-arsenal/core';

const stateBoundary = createErrorBoundary({ module: 'state' });

const store = defineStore('counter', {
  state: () => ({ count: 0 }),
  actions: {
    async fetchCount() {
      // 用 guardAsync 包裹异步 action
      await stateBoundary.guardAsync(async () => {
        const data = await api.getCount();
        this.state.count = data;
      }, { operation: 'fetchCount' });
    }
  }
});
```

### 生产环境配置

```typescript
// 生产：仅错误级别，静默输出，上报到监控平台
Logger.configure({
  level: LogLevel.error,
  console: false, // 不输出到 console
  maxHistory: 50,
});

const prodBoundary = createErrorBoundary({
  module: 'app',
  reporter: (report) => {
    // 上报到 Sentry / 自建监控
    sentry.captureException(report, { extra: { code: report.code } });
  },
});
```

---

## 最佳实践

### 1. 每模块独立边界

```typescript
// ✅ 好的做法：各模块独立边界，module 标识清晰
const injectBoundary = createErrorBoundary({ module: 'inject' });
const stateBoundary = createErrorBoundary({ module: 'state' });
const bridgeBoundary = createErrorBoundary({ module: 'bridge' });

// ❌ 避免：共享一个边界，module 标识混乱
const sharedBoundary = createErrorBoundary({ module: 'core' });
```

### 2. 恢复策略要有意义

```typescript
// ✅ 好的做法：恢复策略执行实际恢复动作
recovery: (err, ctx) => {
  if (ctx.operation === 'persist:userStore') {
    // 尝试用默认值恢复
    fallbackToDefaultState();
    return true;
  }
  return false; // 其他操作无法恢复
}

// ❌ 避免：恢复策略总返回 true（掩盖问题）
recovery: () => true
```

### 3. 生产环境裁剪堆栈

```typescript
reporter: (report) => {
  const sanitized = {
    ...report,
    stack: __DEV__ ? report.stack : undefined, // 生产不传堆栈
  };
  monitoring.track(sanitized);
}
```

### 4. 日志级别按环境切换

```typescript
Logger.configure({
  level: __DEV__ ? LogLevel.debug : LogLevel.error,
});
```

---

**文档版本**：v1.0  
**最后更新**：2026-12-26  
**维护者**：行者 <dickeryang@foxmail.com>