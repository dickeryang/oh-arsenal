# oh-core API 参考

> 核心模块完整 API 文档 — 错误边界、分级日志、性能基准与错误上报

---

## 目录

- [ErrorBoundary](#errorboundary)
- [Logger](#logger)
- [Profiler](#profiler)
- [ReporterCenter](#reportercenter)
- [ConfigCenter（多环境配置）](#configcenter多环境配置)
- [FeatureFlagCenter（功能开关）](#featureflagcenter功能开关)
- [StabilityMonitor（稳定性监控）](#stabilitymonitor稳定性监控)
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

## Profiler

### 概述

`Profiler` 是性能基准工具（全局单例），提供操作计时、聚合统计（avg/min/max/P95/P99）与阈值告警。四模块共享同一实例；也可创建独立实例用于测试。

### 全局实例

```typescript
import { Profiler } from '@oh-arsenal/core';

// 包裹计时（推荐）
const db = Profiler.time('resolve:database', 'inject', () => {
  return container.resolve('database');
});

// 查看统计
console.log(Profiler.getStats());   // ProfilerStat[]（按平均耗时降序）
console.log(Profiler.getAlerts());  // ProfilerAlert[]
```

### 构造（高级用法）

```typescript
import { ProfilerImpl } from '@oh-arsenal/core';

// 测试/多实例场景：创建独立实例（可注入确定性时钟）
const profiler = new ProfilerImpl({
  enabled: true,
  defaultThreshold: 5,
  thresholds: { 'resolve:database': 10 },
  maxRecords: 200,
  timeSource: () => fakeNow, // 测试注入
});
```

**配置参数**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | `boolean` | `true` | 是否启用 |
| `defaultThreshold` | `number` | `0` | 全局默认阈值（毫秒，0 表示不告警） |
| `thresholds` | `Record<string, number>` | `{}` | 每操作独立阈值（覆盖默认） |
| `maxRecords` | `number` | `200` | 最大记录数（环形缓冲） |
| `maxAlerts` | `number` | `50` | 最大告警数（环形缓冲） |
| `onAlert` | `(alert) => void` | — | 告警回调 |
| `recordDetail` | `boolean` | `true` | 关闭后仅保留聚合统计 |
| `timeSource` | `() => number` | `performance.now` | 时间源（测试注入确定性时钟） |

### 计时 API

#### time()

包裹同步操作计时。

```typescript
time<T>(operation: string, module: string, fn: () => T): T
```

**示例**：

```typescript
// 返回值透传，计时在 finally 中记录（fn 抛错也记录）
const user = Profiler.time('resolve:user', 'inject', () => container.resolve<User>('user'));
```

#### timeAsync()

异步包裹计时（自动 await）。

```typescript
async timeAsync<T>(operation: string, module: string, fn: () => Promise<T>): Promise<T>
```

**示例**：

```typescript
await Profiler.timeAsync('fetchCount', 'state', () => api.fetchCount());
```

#### start() / stop()

手动计时（适用于无法包裹的场景）。

```typescript
start(operation: string, module: string): string  // 返回计时 token
stop(token: string): void                        // 结束计时并记录
```

**示例**：

```typescript
const token = Profiler.start('persist:userStore', 'persist');
await persistor.persist(state);
Profiler.stop(token);
```

### 查询 API

#### getStats() / getStat()

```typescript
getStats(filter?: { module?: string; operation?: string }): ProfilerStat[]
getStat(operation: string): ProfilerStat | undefined
```

**ProfilerStat 字段**：

| 字段 | 说明 |
|------|------|
| `count` | 采样次数 |
| `avgDuration` | 平均耗时（毫秒） |
| `minDuration` / `maxDuration` | 最小/最大耗时 |
| `p95Duration` / `p99Duration` | 95/99 分位耗时（线性插值法） |
| `exceededCount` | 超阈值次数 |
| `lastTimestamp` | 最近采样时间戳 |

**示例**：

```typescript
// 最慢的操作在前（便于定位瓶颈）
const slowest = Profiler.getStats()[0];

// 按模块过滤
const stateStats = Profiler.getStats({ module: 'state' });
```

#### getRecords() / getAlerts()

```typescript
getRecords(filter?: { operation?: string; exceeded?: boolean }): ProfilerRecord[]
getAlerts(unhandledOnly?: boolean): ProfilerAlert[]
markAlertHandled(operation: string): void
```

### 阈值告警

- 耗时超过阈值（`thresholds[operation] ?? defaultThreshold`）时触发 `onAlert` 回调
- **冷却防抖**：同一 operation 在 1 秒内不重复告警（但 `exceededCount` 仍累计每次）
- 回调抛错静默，不影响计时主流程
- `threshold=0` 表示禁用告警

### snapshot()

生成 Profiler 快照（供 DevTools 消费）。

```typescript
snapshot(): ProfilerSnapshot
```

### 配置与生命周期

```typescript
configure(config: Partial<ProfilerConfig>): void  // 部分字段更新
isEnabled(): boolean                              // 是否启用
reset(): void                                     // 重置数据（保留配置）
dispose(): void                                  // 重置数据并禁用
```

---

## ReporterCenter

### 概述

`ReporterCenter` 是错误上报注册中心（全局单例），提供多 reporter 注册、优先级排序、filter 过滤、超时控制与分发历史。各模块的 ErrorBoundary 可共享此中心。

### 全局实例

```typescript
import { ReporterCenter } from '@oh-arsenal/core';

// 注册 Sentry reporter（高优先级）
ReporterCenter.register({
  name: 'sentry',
  priority: 1,
  handler: (report) => sentry.captureException(report),
  filter: (r) => r.module !== 'app', // 排除应用层错误
});

// 注册控制台 reporter（低优先级，兜底）
ReporterCenter.register({
  name: 'console',
  priority: 99,
  handler: (report) => console.error('[OH-Arsenal]', report.code, report.message),
});

// 分发错误报告
const result = await ReporterCenter.dispatch(errorReport);
```

### register()

注册 reporter（同名覆盖，保留统计累计）。

```typescript
register(registration: ReporterRegistration): () => void  // 返回取消注册函数
```

**ReporterRegistration 字段**：

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `name` | `string` | 必填 | 唯一标识（重复注册覆盖） |
| `handler` | `(report) => void \| Promise<void>` | 必填 | 处理函数 |
| `priority` | `number` | `0` | 优先级（数值越小越先执行） |
| `filter` | `(report) => boolean` | — | 过滤条件（抛错视为不匹配） |
| `enabled` | `boolean` | `true` | 是否启用 |
| `timeout` | `number` | `5000` | 单 reporter 超时（毫秒） |

### dispatch()

分发错误报告到所有已注册 reporter。

```typescript
async dispatch(report: ErrorReport): Promise<DispatchResult>
```

**行为说明**：
- 按优先级顺序执行；每个 reporter 独立超时控制
- filter 不匹配或禁用的 reporter 标记为 `skipped`
- handler 抛错标记为 `failed`；超时标记为 `timeout`
- 单个 reporter 失败不阻断其他 reporter
- 中心禁用时返回空结果

**DispatchResult 结构**：

```typescript
interface DispatchResult {
  report: ErrorReport;
  results: Array<{
    name: string;
    status: 'success' | 'failed' | 'skipped' | 'timeout';
    duration?: number;
    error?: string;
  }>;
  totalDuration: number;
  timestamp: number;
}
```

### 管理 API

```typescript
unregister(name: string): boolean              // 注销 reporter
getReporters(): ReporterEntry[]                // 已注册列表（按优先级排序）
hasReporter(name: string): boolean                // 检查注册
setReporterEnabled(name: string, enabled: boolean): void  // 启用/禁用
getDispatchHistory(filter?): DispatchResult[]  // 分发历史
clearDispatchHistory(): void                   // 清空历史
configure(config: Partial<ReporterCenterConfig>): void
dispose(): void                               // 注销所有并清空历史
```

**历史过滤语义**：
- `reporterName`：仅匹配该 reporter **实际处理**（success/failed/timeout）的分发，skipped 不算
- `status`：仅匹配含该状态结果的分发

### 与 ErrorBoundary 集成

```typescript
import { createErrorBoundary, ReporterCenter } from '@oh-arsenal/core';

// ErrorBoundary 的 reporter 直接接入 ReporterCenter
const boundary = createErrorBoundary({
  module: 'inject',
  reporter: (report) => ReporterCenter.dispatch(report),
});

boundary.guard(() => container.resolve('db'), { operation: 'resolve:db' });
// 错误自动经 ReporterCenter 分发到所有注册的 reporter
```

---

## ConfigCenter（多环境配置）

### 概述

多环境配置管理：环境感知（dev/staging/prod）+ 分层合并 + 变更订阅 + 远程 Provider 抽象。配置源可注入（静态对象/远程 API/文件），不耦合具体配置后端。

### 构造与配置

```typescript
import { ConfigCenter, createConfigCenter } from '@oh-arsenal/core';

const config = new ConfigCenter({
  environment: 'production',       // 当前环境（默认 'development'）
  base: { apiTimeout: 5000 },      // 基础配置（最低优先级）
  layers: {
    default: { apiUrl: '/api', debug: false },
    development: { apiUrl: 'http://dev.api', debug: true },
    production: { apiUrl: 'https://api.example.com', apiTimeout: 10000 },
  },
  remote: myRemoteSource,          // 可选：远程配置源（最高优先级）
  enableWatch: true,                // 远程推送订阅（默认 true）
  validateEnvironment: (env) => ['development', 'staging', 'production'].includes(env),
});
```

**ConfigCenterConfig**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `environment` | `EnvironmentName` | `'development'` | 当前环境（决定合并优先层） |
| `base` | `ConfigObject` | `{}` | 基础配置（最低优先级） |
| `layers` | `Record<string, ConfigObject>` | `{}` | 分层配置（按环境组织） |
| `remote` | `ConfigSource` | — | 远程配置源（最高优先级） |
| `enableWatch` | `boolean` | `true` | 远程推送订阅开关 |
| `validateEnvironment` | `(env) => boolean` | — | 环境名称校验（false 抛错） |

### 合并优先级

低→高：`base` → `default 层` → **当前环境层**（仅合并当前环境相关层——其他环境层不参与，防泄漏）。`remote` 最高（覆盖 layers）。

嵌套对象深合并；数组与基本类型浅替换（高优先级覆盖）。

### 核心方法

| 方法 | 说明 |
|------|------|
| `get<T>(key, defaultValue?)` | 读取配置值（点路径支持嵌套键如 `'api.url'`） |
| `section(key?)` | 读取整段配置（深拷贝副本；不传返回完整配置） |
| `has(key)` | 检查键是否存在 |
| `getEnvironment()` | 获取当前环境名称 |
| `setEnvironment(env)` | 切换环境（重新合并 + 通知订阅者） |
| `setRemoteSource(source \| null)` | 设置/替换远程源（自动加载快照 + 订阅 watch） |
| `refresh()` | 手动刷新（重新合并 layers + remote 快照） |
| `onChange(listener)` | 订阅配置变更（返回取消函数） |
| `getStats()` | 统计信息（environment/keyCount/subscriberCount/remoteEnabled/changeCount） |
| `dispose()` | 销毁（清理远程订阅 + 订阅者） |

**示例**：

```typescript
config.get('apiUrl');              // 'https://api.example.com'（点路径顶层键）
config.get('api.timeout');         // 嵌套键（点路径）
config.get('missing', 42);         // 默认值
config.has('apiUrl');             // true
config.section('api');             // api 段深拷贝副本
config.setEnvironment('development'); // 环境切换
config.onChange((e) => console.log(e.key, e.newValue)); // 变更订阅
```

### ConfigSource（远程源抽象）

```typescript
interface ConfigSource {
  load(): ConfigObject | Promise<ConfigObject>;              // 加载配置快照
  watch?(callback: (config) => void): () => void;             // 订阅变更（可选）
  name?: string;                                             // 源名称（诊断）
}
```

**远程源示例**：

```typescript
// HTTP 拉取 + 轮询
const httpSource: ConfigSource = {
  load: async () => (await fetch('/config.json')).json(),
  watch: (cb) => {
    const timer = setInterval(async () => cb(await (await fetch('/config.json')).json()), 30000);
    return () => clearInterval(timer);
 },
  name: 'http-config',
};

await config.setRemoteSource(httpSource);
```

### 变更事件

```typescript
interface ConfigChangeEvent {
  key: string;                    // 变更键路径（点分隔；整体替换为 '*'）
  oldValue: ConfigValue | undefined;
  newValue: ConfigValue;
  source: 'layer' | 'remote' | 'manual' | 'init';
  timestamp: number;
}
```

### 行为说明

- **环境隔离**：仅合并当前环境层（其他环境层保留但不参与——development 的 debug:true 不泄漏到 production）
- **未识别环境回退**：environment 未定义层时回退 default 层
- **远程最高优先级**：remote 覆盖 layers/base（远程下发配置生效）
- **异步远程源**：构造时异步 load 后台合并（不阻塞）；`setRemoteSource` await 加载完成后合并
- **diff 通知**：变更事件携带 diff 键（点路径）与新旧值；无实际变更不通知
- **订阅者容错**：单个订阅者抛错不影响其他订阅者
- **dispose 幂等**：二次 dispose 静默；dispose 后操作透传

---

## FeatureFlagCenter（功能开关）

### 概述

功能开关（Feature Flag）管理：开关定义 + 规则评估 + 百分比灰度 + 条件组合。与 ConfigCenter 协同（开关值可远程下发），也可独立使用。

### 构造与配置

```typescript
import { FeatureFlagCenter, createFeatureFlagCenter } from '@oh-arsenal/core';

const flags = new FeatureFlagCenter({
  flags: [
    // 百分比灰度：20% 用户启用新仪表盘
    { key: 'new-dashboard', defaultValue: false, rules: [{ conditions: [{ type: 'percent', percentage: 20 }], value: true }] },
    // 环境隔离：仅 production 启用遥测
    { key: 'telemetry', defaultValue: false, rules: [{ conditions: [{ type: 'environment', values: ['production'] }], value: true }] },
    // 属性匹配：acme 租户启用高级功能
    { key: 'advanced', defaultValue: false, rules: [{ conditions: [{ type: 'attribute', key: 'tenant', operator: 'eq', value: 'acme' }], value: true }] },
  ],
  defaultContext: { environment: 'production' },  // 默认上下文
  enableCache: false,                              // 评估缓存（默认 false）
  hashFn: myConsistentHash,                        // 自定义哈希（跨实例灰度一致）
});
```

### 核心方法

| 方法 | 说明 |
|------|------|
| `defineFlag(definition)` | 注册/更新开关定义（同 key 覆盖 + 缓存清除） |
| `removeFlag(key)` | 移除开关定义 |
| `getFlag(key)` | 获取开关定义（只读副本） |
| `hasFlag(key)` / `listFlags()` / `listFlagsByTag(tag)` | 开关查询 |
| `isEnabled(key, context?)` | 评估开关状态（布尔快捷） |
| `evaluate(key, context?)` | 评估详情（matchedRule/duration/timestamp） |
| `evaluateBatch(keys, context?)` | 批量评估（容错跳过未注册） |
| `getStats()` | 统计（flagCount/evaluationCount/cacheHitCount/enabledFlagCount） |
| `clearCache()` | 清除评估缓存 |
| `dispose()` | 销毁 |

### FlagCondition（条件类型）

| 类型 | 说明 |
|------|------|
| `{ type: 'environment', values: string[] }` | 环境名称匹配（context.environment 在 values 中） |
| `{ type: 'attribute', key, operator, value }` | 属性匹配（eq/neq/in/gt/lt；context.attributes[key]） |
| `{ type: 'percent', percentage, hashKey? }` | 百分比灰度（userId 哈希取模 < percentage） |
| `{ type: 'custom', predicate }` | 自定义谓词（抛错视为不匹配） |

### FlagRule（规则与组合）

```typescript
interface FlagRule {
  conditions: FlagCondition[];           // 条件列表（空数组恒匹配）
  combinator?: 'all' | 'any' | 'none';   // 组合方式（默认 'all'）
  value?: boolean;                       // 匹配时生效值（不指定用 defaultValue）
  name?: string;                         // 规则名称（诊断）
}
```

**组合方式**：`all`（AND）/ `any`（OR）/ `none`（NAND——全部不匹配才启用）。

**评估顺序**：规则列表按注册顺序评估，首个匹配规则的 `value` 生效（短路）；无规则匹配用 `defaultValue`。

### 百分比灰度

```typescript
// 20% 用户启用（userId 哈希稳定分组）
{ key: 'rollout', defaultValue: false, rules: [{ conditions: [{ type: 'percent', percentage: 20 }], value: true }] }

flags.isEnabled('rollout', { userId: 'user-123' }); // 同 userId 多次评估结果一致（FNV-1a 哈希稳定）
```

- 哈希源：`hashKey` 指定时用 `${hashKey}:${userId}`，否则 userId；无 userId 用随机哈希（不稳定）
- `percentage: 0` 恒不匹配；`100` 恒匹配
- 自定义 `hashFn` 保证跨实例灰度分组一致（如 murmurhash）

### 评估上下文

```typescript
interface FlagContext {
  environment?: string;                    // 环境（environment 条件用）
  userId?: string;                        // 用户标识（percent 灰度哈希源）
  attributes?: Record<string, string | number | boolean>; // 属性（attribute 条件用）
  [key: string]: unknown;                 // 自定义扩展
}
```

### 行为说明

- **规则短路**：首个匹配规则生效（后续规则不评估）
- **禁用开关**：`enabled: false` 恒返回 defaultValue（跳过规则评估）
- **条件容错**：custom 谓词抛错视为不匹配（不阻断规则评估）
- **缓存**：`enableCache` 时同 context 同开关结果缓存（TTL）；defineFlag/removeFlag 自动清除对应缓存
- **defaultContext**：未传 context 时用 defaultContext；显式 context 覆盖
- **未注册抛错**：`evaluate` 未注册 key 抛错（明确引导 defineFlag）；`evaluateBatch` 容错跳过
- **哈希稳定**：FNV-1a 32 位纯函数（同输入同输出）；自定义 hashFn 可替换

---

## StabilityMonitor（稳定性监控）

### 概述

全局错误捕获（uncaughtException/unhandledRejection）+ 崩溃报告 + 错误监控聚合。经 ReporterCenter 分发崩溃报告（复用现有上报基础设施）；限流防崩溃风暴洪水。

通过可注入的 `GlobalErrorSource` 抽象平台错误源（Node process / 浏览器 window / 自定义），不耦合具体运行时。

### 构造与配置

```typescript
import { StabilityMonitor, createStabilityMonitor, ReporterCenter } from '@oh-arsenal/core';

const monitor = new StabilityMonitor({
  reporterCenter: ReporterCenter,        // 崩溃报告经 ReporterCenter 分发
  onCrash: (report) => console.error('CRASH:', report.error.message),
  onError: (report) => console.warn('ERROR:', report.error.message),
  recordOperations: true,                 // 记录最近操作供崩溃上下文
  rateLimit: { maxPerWindow: 10, windowMs: 60000 },
});

monitor.start();  // 开始全局错误捕获
```

**StabilityConfig**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | `boolean` | `true` | 是否启用（禁用时仅手动 captureError 可用） |
| `errorSource` | `GlobalErrorSource` | 自动检测 | 全局错误源（Node/Browser/自定义/测试 mock） |
| `captureUncaughtException` | `boolean` | `true` | 是否捕获 uncaughtException |
| `captureUnhandledRejection` | `boolean` | `true` | 是否捕获 unhandledRejection |
| `fatalUnhandledRejection` | `boolean` | `false` | unhandledRejection 是否视为致命（严格模式） |
| `rateLimit` | `{ maxPerWindow, windowMs }` | `{10, 60000}` | 滑动窗口限流（maxPerWindow: 0 不限流） |
| `maxRecentReports` | `number` | `20` | 最近报告环形缓冲上限 |
| `maxRecentOperations` | `number` | `10` | 最近操作记录上限 |
| `recordOperations` | `boolean` | `false` | 是否记录最近操作（崩溃上下文） |
| `reporterCenter` | `ReporterCenterLike` | — | ReporterCenter 实例（崩溃分发） |
| `onCrash` / `onError` | `(report) => void` | — | 崩溃/错误回调 |
| `logOnError` | `boolean` | `true` | 是否输出日志（受 Logger 级别控制） |
| `sanitizeStack` | `(stack) => string` | — | 堆栈裁剪（生产环境裁剪敏感行） |

### 核心方法

| 方法 | 说明 |
|------|------|
| `start()` | 启动监控（注册全局错误捕获；幂等） |
| `stop()` | 停止监控（取消捕获；保留历史与统计） |
| `dispose()` | 销毁（停止 + 清理历史/统计） |
| `isRunning()` | 是否运行中 |
| `captureError(error, context?)` | 手动捕获非致命错误（错误监控；不依赖全局源） |
| `recordOperation(name, module, duration?)` | 记录最近操作（崩溃上下文；recordOperations=true 时生效） |
| `getAggregation()` | 错误聚合统计（byModule/byCode/byType/rate/recentReports） |
| `getStats()` | 稳定性统计（running/uptime/totalCount/crashCount/droppedCount） |
| `getRecentReports(limit?)` | 最近报告（环形缓冲，深拷贝副本） |

**示例**：

```typescript
monitor.start();

// 记录操作上下文（崩溃时附入报告）
monitor.recordOperation('resolve:database', 'inject', 12);

// 手动捕获非致命错误（错误监控）
monitor.captureError(new Error('validation failed'), { module: 'app', operation: 'form:submit' });

// 查看聚合统计
const agg = monitor.getAggregation();
console.log(agg.byModule);      // { inject: 3, state: 1, ... }
console.log(agg.ratePerMinute); // 5.2
console.log(agg.recentReports); // 最近 20 条报告

monitor.dispose();
```

### GlobalErrorSource（平台错误源抽象）

实现者负责监听平台全局错误事件并回调；StabilityMonitor 通过此接口捕获，不耦合具体运行时。

```typescript
interface GlobalErrorSource {
  capture(onError: (error: unknown, type: ErrorCaptureType) => void): () => void;
  dispose?(): void;
}
```

**内置实现**（自动检测环境）：
- **Node**：`process.on('uncaughtException')` + `process.on('unhandledRejection')`
- **浏览器**：`window.addEventListener('error')` + `'unhandledrejection'`（globalThis.window 安全访问）
- **回退**：无操作源（测试/未知环境；手动 captureError 仍可用）

**测试 mock 示例**：

```typescript
const mockSource: GlobalErrorSource & { trigger: (e: unknown, t?: ErrorCaptureType) => void } = {
  capture: (onError) => { callback = onError; return () => { callback = undefined; }; },
  trigger: (error, type = 'manual') => callback?.(error, type),
};
```

### StabilityReport（崩溃/错误报告）

```typescript
interface StabilityReport {
  id: string;
  error: { message: string; name: string; stack?: string; code?: string };
  type: 'uncaughtException' | 'unhandledRejection' | 'manual';
  fatal: boolean;                    // uncaughtException 通常 true；unhandledRejection 可配置
  timestamp: number;
  module?: ErrorModule;
  operation?: string;
  recentOperations?: OperationRecord[];  // 崩溃上下文（recordOperations 启用时）
  extra?: Record<string, unknown>;
}
```

### ErrorAggregation（错误监控聚合）

```typescript
interface ErrorAggregation {
  totalCount: number;           // 总捕获数（crash + error）
  crashCount: number;            // 致命错误数
  errorCount: number;            // 非致命错误数
  byModule: Record<string, number>;   // 按模块聚合
  byCode: Record<string, number>;     // 按错误码聚合
  byType: Record<string, number>;     // 按捕获类型聚合
  recentReports: StabilityReport[];   // 最近报告（环形缓冲）
  ratePerMinute: number;             // 每分钟错误速率
  rateLimited: boolean;             // 是否触发限流
}
```

### ReporterCenter 集成

注入 `reporterCenter` 后，崩溃/错误报告转换为 `ErrorReport` 格式经其 `dispatch` 分发到所有注册的 reporter（Sentry/控制台/自定义）：

```typescript
const monitor = new StabilityMonitor({ reporterCenter: ReporterCenter });
// 崩溃 → ReporterCenter.dispatch(ErrorReport) → 所有 reporter
```

转换规则：`StabilityReport.error` → `ErrorReport.message/name/code`；`module` 透传；`recovered=false`（全局捕获未恢复）；`extra` 附 stabilityType/fatal/reportId/recentOperations。

### 行为说明

- **致命性判定**：uncaughtException 恒致命；unhandledRejection 默认非致命（`fatalUnhandledRejection=true` 时致命）；manual 恒非致命
- **限流**：滑动窗口（windowMs 内 maxPerWindow 次）；超出丢弃计入 droppedCount（防崩溃风暴洪水）；maxPerWindow=0 不限流
- **环形缓冲**：最近报告（maxRecentReports）与最近操作（maxRecentOperations）超限丢弃最旧
- **崩溃上下文**：recordOperations=true 时崩溃报告附 recentOperations（「崩溃前正在执行什么操作」）
- **回调容错**：onCrash/onError 抛错不中断捕获与聚合（日志记录）
- **ReporterCenter 容错**：dispatch 同步抛错/异步 reject 静默（本地聚合已完成）
- **堆栈裁剪**：sanitizeStack 自定义裁剪；裁剪抛错保留原始堆栈
- **非 Error 值转换**：captureError 接收任意值，内部 toError 转换（String(value) 构造）
- **深拷贝隔离**：getRecentReports 返回深拷贝副本（含嵌套 error/recentOperations/extra）
- **禁用模式**：enabled=false 时不注册全局源，手动 captureError 仍可用（错误监控不依赖全局源）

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