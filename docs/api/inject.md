# oh-inject API 参考

> 依赖注入模块完整 API 文档

---

## 目录

- [Container](#container)
- [懒加载（registerLazy + resolveAsync）](#懒加载registrlazy--resolveasync)
- [条件注入（registerConditional）](#条件注入registerconditional)
- [工厂模式增强（factoryArgs + cachePolicy + 组合）](#工厂模式增强factoryargs--cachepolicy--组合)
- [动态模块加载（registerDynamic + resolveDynamic）](#动态模块加载registerdynamic--resolvedynamic)
- [Provider](#provider)
- [Scope](#scope)
- [装饰器](#装饰器)
- [错误处理](#错误处理)
- [完整示例](#完整示例)

---

## Container

### 概述

`Container` 是依赖注入的核心容器，负责管理所有 Provider 的注册和解析。

### 构造函数

```typescript
new Container(config?: InjectionConfig)
```

**参数**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `config.enableCircularDependencyDetection` | `boolean` | `true` | 是否启用循环依赖检测 |
| `config.enableDebug` | `boolean` | `false` | 是否启用调试模式 |

**示例**：

```typescript
import { Container } from '@oh-arsenal/inject';

// 基础用法
const container = new Container();

// 带配置
const container = new Container({
  enableCircularDependencyDetection: true,
  enableDebug: true
});
```

### 方法

#### register()

注册一个 Provider。

```typescript
register<T>(
  key: string,
  factory: () => T,
  scope?: Scope,
  dependencies?: string[]
): void
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `key` | `string` | 是 | Provider 的唯一标识符 |
| `factory` | `() => T` | 是 | 工厂函数，用于创建实例 |
| `scope` | `Scope` | 否 | 作用域，默认 `'transient'` |
| `dependencies` | `string[]` | 否 | 依赖的其他 Provider 名称列表 |

** throws **：

- `InjectError` - 当 key 已存在时

**示例**：

```typescript
// 注册单例 Provider
container.register('database', () => new Database(), 'singleton');

// 注册临时 Provider
container.register('service', () => new Service(), 'transient');

// 带依赖注册
container.register('config', () => new Config());
container.register('database', 
  () => new Database(container.resolve('config')),
  'singleton',
  ['config']
);
```

#### resolve()

解析依赖。

```typescript
resolve<T>(key: string): T
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `key` | `string` | 是 | Provider 的唯一标识符 |

**返回值**：`T` - 解析出的实例

**throws**：

- `InjectError` - 当 Provider 未找到或存在循环依赖时

**示例**：

```typescript
// 注册 Provider
container.register('database', () => new Database(), 'singleton');

// 解析依赖
const db = container.resolve<Database>('database');

// 解析带类型的依赖
const userRepo = container.resolve<UserRepository>('userRepo');
```

#### resolveBatch()

批量解析依赖。

```typescript
resolveBatch<T>(keys: string[]): T[]
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `keys` | `string[]` | 是 | Provider 标识符列表 |

**返回值**：`T[]` - 解析出的实例列表

**示例**：

```typescript
container.register('config', () => new Config());
container.register('database', () => new Database());
container.register('service', () => new Service());

const [config, database, service] = container.resolveBatch([
  'config',
  'database',
  'service'
]);
```

#### has()

检查 Provider 是否已注册。

```typescript
has(key: string): boolean
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `key` | `string` | 是 | Provider 的唯一标识符 |

**返回值**：`boolean` - 是否已注册

**示例**：

```typescript
container.register('database', () => new Database());

if (container.has('database')) {
  console.log('Database provider registered');
}
```

#### unregister()

移除 Provider。

```typescript
unregister(key: string): boolean
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `key` | `string` | 是 | Provider 的唯一标识符 |

**返回值**：`boolean` - 是否移除成功

**示例**：

```typescript
container.register('database', () => new Database());

const removed = container.unregister('database');
console.log(removed); // true
```

#### clear()

清除容器。

```typescript
clear(): void
```

**说明**：清除所有 Provider 和实例。

**示例**：

```typescript
container.register('database', () => new Database());
container.register('service', () => new Service());

container.clear();
// 所有 Provider 和实例都被清除
```

#### getStats()

获取容器统计信息。

```typescript
getStats(): ContainerStats
```

**返回值**：`ContainerStats` - 统计信息

**示例**：

```typescript
container.register('database', () => new Database(), 'singleton');
container.resolve('database');
container.resolve('database');

const stats = container.getStats();
console.log(stats);
// {
//   providerCount: 1,
//   instanceCount: 1,
//   resolveCount: 2,
//   cacheHitRate: 0.5
// }
```

---

## 懒加载（registerLazy + resolveAsync）

### 概述

`registerLazy` 注册异步工厂 Provider（工厂返回 Promise），实例在首次 `resolveAsync` 时创建。典型场景：动态 import 重模块、远程加载、耗时初始化——按需加载降低启动成本。

singleton 作用域的异步 Provider 缓存 Promise：并发调用共享同一次创建，失败自动清除缓存允许重试。

### registerLazy()

注册异步懒加载 Provider。

```typescript
registerLazy<T>(
  key: string,
  asyncFactory: () => Promise<T>,
  scope?: Scope,
  dependencies?: string[]
): void
```

**参数**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `key` | `string` | 必填 | Provider 唯一标识符 |
| `asyncFactory` | `() => Promise<T>` | 必填 | 异步工厂函数（返回 Promise） |
| `scope` | `Scope` | `'transient'` | 作用域（singleton 缓存 Promise） |
| `dependencies` | `string[]` | `[]` | 依赖的其他 Provider 名称列表 |

**示例**：

```typescript
// 动态模块加载：首次使用时才加载重模块
container.registerLazy('heavyAnalytics', async () => {
  const mod = await import('./heavy-analytics');
  return new mod.Analytics();
}, 'singleton');
```

### resolveAsync()

异步解析依赖（支持异步懒加载 Provider）。

```typescript
resolveAsync<T>(key: string): Promise<T>
```

**返回值**：解析出的实例（Promise）

**行为说明**：
- 同步 Provider：直接解析（复用同步 resolve 的全部语义：缓存/循环检测/错误处理）
- 异步 singleton：缓存 Promise，并发调用共享同一次创建；失败自动清除缓存（下次重试）
- 异步 transient：不缓存，每次创建新实例

**示例**：

```typescript
// 异步 Provider
const analytics = await container.resolveAsync('heavyAnalytics');

// 同步 Provider 也可用 resolveAsync（透传）
const db = await container.resolveAsync('database');
```

### preload()

预加载异步 singleton Provider（提前触发创建，不等待结果）。

```typescript
preload(key: string): boolean
```

**返回值**：是否触发预加载（`false` 表示 Provider 不存在或非异步 singleton）

**示例**：

```typescript
// 启动时预热重模块
container.preload('heavyAnalytics');

// 用户点击时才真正等待（命中预热缓存）
const analytics = await container.resolveAsync('heavyAnalytics');
```

### 异步循环依赖检测

`resolveAsync` 内置双机制循环检测（`enableCircularDependencyDetection` 默认开启）：

| 机制 | 覆盖场景 | 原理 |
|------|---------|------|
| 工厂执行栈 | 工厂同步段内嵌套解析 | 解析中 key 在栈，嵌套解析 sees 父 key → 直检判环 |
| 依赖图可达性 | 异步工厂循环（await 后嵌套解析） | pending-based 依赖边 + BFS 可达性，时序无关 |

**示例**（循环被检测并抛出 InjectError）：

```typescript
container.registerLazy('a', async () => {
  await something();
  return container.resolveAsync('b'); // a 依赖 b
}, 'singleton');
container.registerLazy('b', async () => {
  await something();
  return container.resolveAsync('a'); // b 依赖 a → 循环！
}, 'singleton');

await container.resolveAsync('a'); // 抛出 InjectError: Circular dependency detected (async)
```

### 同步 resolve 防御

同步 `resolve` 遇异步 Provider 抛明确错误（引导改用 `resolveAsync`），避免静默返回 Promise 误用：

```typescript
container.registerLazy('async-only', async () => ({}), 'singleton');

container.resolve('async-only');
// 抛出 InjectError: Provider "async-only" is async: use resolveAsync() instead of resolve()
```

### 行为说明

- **并发共享创建**：singleton 异步 Provider 的并发 resolveAsync 共享同一次工厂调用（createCount=1），返回同一实例
- **失败重试**：工厂失败自动清除 Promise 缓存，下次 resolveAsync 重新创建
- **预加载静默**：preload 失败不抛错（后续 resolveAsync 重试时抛真实错误）
- ** profiler 集成**：注入 profiler 时 resolveAsync 自动计时（operation 格式 `resolveAsync:<key>`）
- **onError 集成**：异步工厂错误经 onError 上报（预期 InjectError 不上报）

---

## 条件注入（registerConditional）

### 概述

同一 key 可注册多个条件 Provider，resolve 时按 priority 顺序评估 `when` 谓词，首个返回 true 的被选用；无匹配时回退到默认 Provider（register 注册）。`when` 谓词接收容器引用，支持环境感知选择（按 env/tenant/platform 切换实现）。

不配置条件 Provider 时行为与 v0.2.x 完全一致（零开销）。

### registerConditional()

注册条件 Provider。

```typescript
registerConditional<T>(
  key: string,
  when: (container: InjectContainerRef) => boolean,
  factory: (...args: any[]) => T,
  scope?: Scope,
  dependencies?: string[],
  priority?: number,
  name?: string,
  factoryArgs?: Record<string, any>,
  cachePolicy?: 'cache' | 'no-cache' | 'lazy-cache'
): void
```

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `key` | `string` | 必填 | Provider 唯一标识符 |
| `when` | `(container) => boolean` | 必填 | 条件谓词（接收容器引用；抛错视为不匹配跳过） |
| `factory` | `(...args) => T` | 必填 | 工厂函数 |
| `scope` | `Scope` | `'transient'` | 作用域 |
| `dependencies` | `string[]` | `[]` | 依赖的其他 Provider |
| `priority` | `number` | `0` | 优先级（数值越小越先评估；同优先级保持注册顺序） |
| `name` | `string` | `'conditional-N'` | 名称（诊断用） |
| `factoryArgs` | `Record<string, any>` | — | 工厂参数（工厂模式增强） |
| `cachePolicy` | `'cache' \| 'no-cache' \| 'lazy-cache'` | — | 缓存策略（工厂模式增强） |

**示例**：

```typescript
// 按环境选择存储实现
container.register('env', () => 'production', 'singleton');

container.registerConditional('storage',
  (c) => c.resolve('env') === 'production',
  () => new ProdStorage(), 'singleton', [], 0);
container.registerConditional('storage',
  (c) => c.resolve('env') === 'development',
  () => new DevStorage(), 'singleton', [], 1);
container.register('storage', () => new MemoryStorage(), 'singleton'); // 默认回退

// resolve 按环境选择实现
const storage = container.resolve<Storage>('storage'); // ProdStorage（env=production）
```

### InjectContainerRef

条件谓词参数类型（最小结构类型，避免循环依赖）：

```typescript
interface InjectContainerRef {
  resolve<T>(key: string): T;
  resolveAsync<T>(key: string): Promise<T>;
  has(key: string): boolean;
  getStats(): ContainerStats;
}
```

Container 结构上满足此接口；谓词通过它查询环境/其他依赖以决定选用。

### Container 条件注入方法

#### getConditionalProviders()

获取某 key 的条件 Provider 列表（按评估顺序，只读副本）。

```typescript
getConditionalProviders(key: string): Array<{ name: string; priority: number; scope: Scope }>
```

#### clearConditionalProviders()

清除某 key 的全部条件 Provider（保留默认 Provider，同时清除条件 singleton 缓存）。

```typescript
clearConditionalProviders(key: string): boolean
```

#### has()

检查 Provider 是否已注册（含条件 Provider）。

```typescript
has(key: string): boolean  // 默认 Provider 或任一条件 Provider 存在即 true
```

### 行为说明

- **优先级排序**：条件 Provider 按 priority 升序评估（数值越小越先）；同优先级保持注册顺序
- **首个匹配即选用**：首个 `when=true` 被选用后短路（后续条件不评估）
- **默认回退**：无条件匹配时回退到默认 Provider（register 注册）；均无抛 PROVIDER_NOT_FOUND
- **when 抛错跳过**：谓词抛错视为不匹配（跳过继续评估下一个；日志记录）——安全侧，一个坏条件不阻断解析
- **环境感知**：`when` 接收容器引用，可 resolve 其他 Provider 查询环境（如 env/tenant）
- **singleton 身份校验**：缓存命中时比对 selectionId（条件源 `c:<name>` / 默认源 `d`）；条件变化/源切换时身份变化触发重建，避免返回过期实例
- **transient 每次评估**：transient 作用域每次 resolve 重新评估条件（无缓存）
- **统计计数**：条件 Provider 计入 `stats.providerCount`
- **异步默认回退**：条件为同步，默认 Provider 可为异步（registerLazy）；条件不匹配时 resolveAsync 走异步默认路径
- **unregister/clear 清理**：注销/清除容器时同步清理条件注册表与 selectionId 记录

---

## 工厂模式增强（factoryArgs + cachePolicy + 组合）

### 概述

三项增强：① 工厂参数注入（静态 `factoryArgs` + 动态 `resolveWithArgs`）；② 工厂缓存策略（`cache`/`no-cache`/`lazy-cache`）；③ 工厂组合（`decorateFactory` 装饰器 + 内置 memoize/validate/wrapErrors）。

不配置时行为与 v0.2.x 完全一致（零开销）。

### 工厂参数注入

#### 静态参数（factoryArgs）

register/registerConditional 的第 5/8 参数传入静态参数对象，工厂调用时作为首参传递：

```typescript
container.register('api',
  (config) => new Api(config.url),  // 工厂接收 config 参数
  'singleton', [], { url: '/v1' });  // factoryArgs

const api = container.resolve('api'); // 工厂收到 { url: '/v1' }
```

#### 动态参数（resolveWithArgs）

覆盖注册时的静态 factoryArgs，用动态参数调用工厂（始终创建新实例，绕过缓存）：

```typescript
resolveWithArgs<T>(key: string, args: Record<string, any>): T
```

```typescript
// 注册时带默认参数
container.register('api', (config) => new Api(config), 'singleton', [], { url: '/v1' });

// 动态覆盖参数创建多实例（多租户/多环境）
const apiV1 = container.resolveWithArgs('api', { url: '/v1' });
const apiV2 = container.resolveWithArgs('api', { url: '/v2' });
```

| 行为 | 说明 |
|------|------|
| 不缓存 | 动态参数意味着每次调用可能不同实例，始终创建新实例 |
| 异步防御 | 遇异步 Provider（registerLazy）抛明确错误引导 resolveAsync |
| 条件兼容 | 与条件注入语义一致（selectProvider 选择后传动态参数） |

### 工厂缓存策略（cachePolicy）

register/registerConditional 的缓存策略参数：

```typescript
container.register('svc', factory, 'singleton', [], undefined, 'no-cache');
```

| 策略 | 行为 |
|------|------|
| `cache`（默认） | singleton 缓存实例，transient 每次新建（与 v0.2.x 一致） |
| `no-cache` | 即使 singleton 也每次新建（工厂有副作用或需最新状态时） |
| `lazy-cache` | 首次 resolve 创建并缓存，后续命中（等同 singleton 但语义显式） |

不配置时沿用 scope 默认缓存语义（与 v0.2.x 一致）。

### 工厂组合（decorateFactory）

组合工厂装饰器：包装基础工厂添加横切行为（日志/缓存/校验/错误包装）。组合后的工厂可直接传给 register/registerConditional/registerLazy。

```typescript
import { decorateFactory, memoizeFactory } from '@oh-arsenal/inject';

const base = (config) => new Database(config);
const withLogging = (next) => (config) => { console.log('creating', config); return next(config); };

const loggedCreate = decorateFactory(base, withLogging);
container.register('database', loggedCreate, 'singleton', [], { url: '/db' });
```

#### decorateFactory()

```typescript
decorateFactory<T>(base: FactoryFn<T>, ...decorators: Array<FactoryDecorator<T>>): FactoryFn<T>
```

`decorateFactory(base, d1, d2, d3)` 等价于 `d1(d2(d3(base))`：d3 最先包裹 base（最内层），d1 最后包裹（最外层）。调用顺序自顶向下：d1 → d2 → d3 → base。

#### 内置装饰器

| 装饰器 | 功能 |
|--------|------|
| `memoizeFactory(next)` | 记忆化：同参数（JSON 键）返回缓存实例；参数不可序列化时退化为不缓存 |
| `validateFactory(next, validator)` | 参数校验：validator 返回 false 或抛错则拒绝（不调用基础工厂） |
| `wrapFactoryErrors(next, context)` | 错误包装：捕获工厂错误包装为带上下文消息的 Error，原错误保留为 cause |

```typescript
// 组合：错误包装（外）→ 记忆化（中）→ 校验（内）→ base
const composed = decorateFactory(
  base,
  (next) => wrapFactoryErrors(next, 'api'),
  memoizeFactory,
  (next) => validateFactory(next, (args) => !!args && typeof args.url === 'string')
);
```

### 行为说明

- **factoryArgs 首参传递**：配置时工厂接收参数对象作为首参；未配置时工厂无参调用（向后兼容）
- **resolveWithArgs 不缓存**：动态参数语义始终创建新实例；需缓存用 factoryArgs + resolve
- **no-cache 优先级**：cachePolicy='no-cache' 覆盖 singleton 默认缓存（每次新建）
- **装饰器组合顺序**：参数顺序从外到内（d1 最外层先执行）；reduceRight 实现
- **memoize 键**：JSON.stringify(args)；循环引用/不可序列化参数退化为不缓存
- **validate 拒绝**：validator 返回 false 抛 TypeError，基础工厂不调用
- **wrapErrors cause**：原错误保留为 cause 属性，便于错误链追溯
- **Container 集成**：组合工厂可直接注册；singleton 缓存与组合工厂的记忆化可叠加（双缓存，各自独立）

---

## 动态模块加载（registerDynamic + resolveDynamic）

### 概述

`registerDynamic` 注册动态模块 Provider——区别于 `registerLazy` 的静态异步工厂，动态模块的加载路径/版本/回退由 `ModuleLoader` 抽象决定（运行时可替换模块实现：热更新、远程模块、bundle 切换）。

实例在首次 `resolveDynamic` 时经 `ModuleLoader.load(moduleId)` 加载；singleton 作用域缓存 Promise（并发共享创建，失败自动清除允许重试）。

需 Container 构造时配置 `dynamicModule.loader`（未配置时 `resolveDynamic` 抛错提示）。

不配置时行为与 v0.2.x 完全一致（零开销）。

### 启用动态模块加载

```typescript
import { Container } from '@oh-arsenal/inject';

const container = new Container({
  dynamicModule: {
    loader: {
      load: async (moduleId, options) => {
        // 动态 import（bundler 环境）
        const mod = await import(moduleId);
        return mod.default ?? mod;
      },
    },
    retryCount: 2,  // 加载失败重试次数（默认 1）
    enabled: true,  // 是否启用（默认 true）
  },
});
```

**DynamicModuleConfig**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `loader` | `ModuleLoader` | 必填 | 模块加载器（决定加载机制） |
| `retryCount` | `number` | `1` | 加载失败重试次数（0 不重试；重试间无退避） |
| `enabled` | `boolean` | `true` | 是否启用动态模块加载 |

### ModuleLoader（加载器抽象）

实现者负责按 `moduleId` 加载模块；Container 通过此接口委托加载，不耦合具体 bundler/运行时。

```typescript
interface ModuleLoader {
  load(moduleId: string, options?: Record<string, any>): any | Promise<any>;
}
```

**实现示例**：

```typescript
// 动态 import 加载器（bundler 环境）
const importLoader: ModuleLoader = {
  load: async (moduleId) => {
    const mod = await import(moduleId);
    return mod.default ?? mod;
 },
};

// 远程 fetch 加载器（生产应沙箱化 eval）
const remoteLoader: ModuleLoader = {
  load: async (moduleId) => {
    const res = await fetch(moduleId);
    return eval(await res.text());
  },
};

// WebSocket 推送加载器（热更新场景）
const hotLoader: ModuleLoader = {
  load: async (moduleId) => {
    return hotModuleRegistry.get(moduleId); // 由 WS 推送更新的注册表
  },
};
```

### registerDynamic()

注册动态模块 Provider。

```typescript
registerDynamic<T>(
  key: string,
  moduleIdOrFactory: string | (() => Promise<T>),
  scope?: Scope,
  dependencies?: string[],
  options?: Record<string, any>
): void
```

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `key` | `string` | 必填 | Provider 唯一标识符 |
| `moduleIdOrFactory` | `string \| (() => Promise<T>)` | 必填 | 模块标识（经 ModuleLoader）或工厂函数（兼容 registerLazy） |
| `scope` | `Scope` | `'singleton'` | 作用域（动态模块通常单例——加载成本高） |
| `dependencies` | `string[]` | `[]` | 依赖的其他 Provider |
| `options` | `Record<string, any>` | — | 模块加载选项（版本/回退路径，传给 ModuleLoader.load） |

**示例**：

```typescript
// 字符串 moduleId（经 ModuleLoader 加载）
container.registerDynamic('analytics', '@oh-arsenal/analytics', 'singleton');
// → ModuleLoader.load('@oh-arsenal/analytics', undefined)

// 带模块选项（版本/回退路径）
container.registerDynamic('ui-kit', 'ui-kit@2.0', 'singleton', [], { fallback: 'ui-kit@1.0' });

// 工厂函数模式（兼容 registerLazy，不经 ModuleLoader）
container.registerDynamic('legacy', async () => (await import('./legacy')).default, 'singleton');
```

### resolveDynamic()

异步解析动态模块 Provider。

```typescript
resolveDynamic<T>(key: string): Promise<T>
```

**返回值**：加载的模块实例（Promise；含 default 导出时自动提取）

**示例**：

```typescript
const analytics = await container.resolveDynamic<Analytics>('analytics');
// 二次调用命中缓存（singleton Promise 缓存）
const analytics2 = await container.resolveDynamic<Analytics>('analytics'); // 同一实例
```

**防御行为**：
- 同步 Provider 用 `resolveDynamic`：抛错引导 `resolve()`
- 动态模块未配置 loader：抛错提示 `dynamicModule.loader`
- Provider 未找到：抛 PROVIDER_NOT_FOUND

### 行为说明

- **singleton Promise 缓存**：并发 resolveDynamic 共享同一次加载（createCount=1），返回同一实例
- **失败重试**：`retryCount` 控制重试次数（默认 1）；重试间无退避延迟（同步重试）；指数退避由调用方在 resolveDynamic 外层实现
- **失败清除缓存**：加载失败自动清除 Promise 缓存，下次 resolveDynamic 重试加载
- **default 提取**：ModuleLoader 返回模块命名空间（含 default）时自动提取 default；直接返回实例时透传；null/undefined 透传（调用方判空）
- **工厂模式兼容**：`moduleIdOrFactory` 为函数时不经 ModuleLoader，直接 await 工厂（兼容 registerLazy 语义，isDynamic=false）
- **onError 集成**：动态模块加载失败经 onError 上报（预期 InjectError 如 PROVIDER_NOT_FOUND 不上报）；ModuleLoader 原始错误由 wrapDynamicError 统一包装 + 上报
- **循环依赖检测**：复用异步机制（asyncPendingKeys）——动态模块加载期间重复解析同一 key 判环
- **统计计数**：动态 Provider 计入 `stats.providerCount`
- **条件注入组合**：动态模块可与条件注入组合（条件选择不同 moduleId 的工厂）

---

## Provider

### 概述

`Provider` 是依赖的提供者定义。

### 接口

```typescript
interface Provider {
  factory: () => any;      // 工厂函数
  scope: Scope;             // 作用域
  dependencies?: string[];  // 依赖列表
}
```

**字段说明**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `factory` | `() => any` | 创建实例的工厂函数 |
| `scope` | `Scope` | 作用域（singleton/transient/module） |
| `dependencies` | `string[]` | 依赖的其他 Provider 名称列表 |

---

## Scope

### 概述

`Scope` 定义 Provider 的作用域。

### 类型

```typescript
type Scope = 'singleton' | 'transient' | 'module';
```

**取值说明**：

| 值 | 说明 |
|------|------|
| `'singleton'` | 单例模式，容器中只创建一个实例 |
| `'transient'` | 临时模式，每次解析都创建新实例 |
| `'module'` | 模块模式，每个模块一个实例 |

**示例**：

```typescript
// Singleton - 全局唯一实例
container.register('database', () => new Database(), 'singleton');

// Transient - 每次创建新实例
container.register('request', () => new Request(), 'transient');

// Module - 每个模块一个实例
container.register('module-state', () => new ModuleState(), 'module');
```

---

## 装饰器

### @Provide

标记类为 Provider。

```typescript
@Provide(scope?: Scope)
class MyClass {
  // ...
}
```

**参数**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `scope` | `Scope` | `'transient'` | 作用域 |

**示例**：

```typescript
import { Provide } from '@oh-arsenal/inject';

@Provide('singleton')
class UserRepository {
  constructor(private db: Database) {}
  
  async findUser(id: string): Promise<User> {
    return this.db.query(`SELECT * FROM users WHERE id = ?`, [id]);
  }
}

@Provide()
class AuthService {
  constructor(private userRepo: UserRepository) {}
  
  async login(username: string, password: string): Promise<Token> {
    const user = await this.userRepo.findUser(username);
    // ...
  }
}
```

### @Inject

标记依赖注入点。

```typescript
@Inject key?: string
property: any;
```

**参数**：

| 参数 | 类型 | 说明 |
|------|------|------|
| `key` | `string` | Provider 标识符（可选，默认使用属性名） |

**示例**：

```typescript
import { Inject } from '@oh-arsenal/inject';

@Component
struct UserProfile {
  @Inject('userRepo')
  userRepo: UserRepository;
  
  @Inject
  authService: AuthService;  // 使用属性名作为 key
  
  build() {
    // ...
  }
}
```

---

## 错误处理

### InjectError

依赖注入错误类。

```typescript
class InjectError extends Error {
  constructor(
    message: string,
    code: InjectErrorCode,
    provider?: string
  )
}
```

**属性**：

| 属性 | 类型 | 说明 |
|------|------|------|
| `message` | `string` | 错误消息 |
| `code` | `InjectErrorCode` | 错误码 |
| `provider` | `string` | 相关的 Provider 名称 |

### InjectErrorCode

错误码枚举。

```typescript
enum InjectErrorCode {
  PROVIDER_NOT_FOUND = 'PROVIDER_NOT_FOUND',
  CIRCULAR_DEPENDENCY = 'CIRCULAR_DEPENDENCY',
  FACTORY_ERROR = 'FACTORY_ERROR',
  TYPE_ERROR = 'TYPE_ERROR',
}
```

**错误码说明**：

| 错误码 | 说明 |
|--------|------|
| `PROVIDER_NOT_FOUND` | Provider 未找到 |
| `CIRCULAR_DEPENDENCY` | 循环依赖 |
| `FACTORY_ERROR` | 工厂函数错误 |
| `TYPE_ERROR` | 类型错误 |

**示例**：

```typescript
import { InjectError, InjectErrorCode } from '@oh-arsenal/inject';

try {
  container.resolve('nonexistent');
} catch (error) {
  if (error instanceof InjectError) {
    console.error(error.code);    // 'PROVIDER_NOT_FOUND'
    console.error(error.provider); // 'nonexistent'
  }
}
```

---

## 完整示例

### 基础示例

```typescript
import { Container, Provide, Inject } from '@oh-arsenal/inject';

// 定义依赖
class Database {
  async query(sql: string, params: any[]): Promise<any[]> {
    // ...
    return [];
  }
}

class UserRepository {
  constructor(private db: Database) {}
  
  async findById(id: string): Promise<User | null> {
    const results = await this.db.query(
      'SELECT * FROM users WHERE id = ?',
      [id]
    );
    return results[0] || null;
  }
}

class AuthService {
  constructor(private userRepo: UserRepository) {}
  
  async login(username: string, password: string): Promise<Token> {
    const user = await this.userRepo.findById(username);
    if (!user) {
      throw new Error('User not found');
    }
    // ...
    return { token: 'abc123' };
  }
}

// 创建容器
const container = new Container();

// 注册依赖
container.register('database', () => new Database(), 'singleton');
container.register('userRepo', 
  () => new UserRepository(container.resolve('database')),
  'singleton',
  ['database']
);
container.register('authService',
  () => new AuthService(container.resolve('userRepo')),
  'singleton',
  ['userRepo']
);

// 使用依赖
const authService = container.resolve<AuthService>('authService');
const token = await authService.login('alice', 'password123');
```

### 装饰器示例

```typescript
import { Container, Provide, Inject } from '@oh-arsenal/inject';

// 使用装饰器定义依赖
@Provide('singleton')
class Database {
  async query(sql: string, params: any[]): Promise<any[]> {
    // ...
    return [];
  }
}

@Provide('singleton')
class UserRepository {
  @Inject('database')
  db: Database;
  
  async findById(id: string): Promise<User | null> {
    const results = await this.db.query(
      'SELECT * FROM users WHERE id = ?',
      [id]
    );
    return results[0] || null;
  }
}

@Provide('singleton')
class AuthService {
  @Inject('userRepo')
  userRepo: UserRepository;
  
  async login(username: string, password: string): Promise<Token> {
    const user = await this.userRepo.findById(username);
    if (!user) {
      throw new Error('User not found');
    }
    // ...
    return { token: 'abc123' };
  }
}

// 创建容器并注册
const container = new Container();
container.register(Database);
container.register(UserRepository);
container.register(AuthService);

// 在组件中使用
@Entry
@Component
struct LoginPage {
  @Inject('authService')
  authService: AuthService;
  
  build() {
    Column {
      Button('Login')
        .onClick(async () => {
          const token = await this.authService.login('alice', 'password123');
          console.log('Login successful:', token);
        })
    }
  }
}
```

### 错误处理示例

```typescript
import { Container, InjectError, InjectErrorCode } from '@oh-arsenal/inject';

const container = new Container();

// 注册依赖
container.register('database', () => new Database(), 'singleton');

// 处理错误
try {
  const db = container.resolve<Database>('database');
  console.log('Database resolved:', db);
} catch (error) {
  if (error instanceof InjectError) {
    switch (error.code) {
      case InjectErrorCode.PROVIDER_NOT_FOUND:
        console.error('Provider not found:', error.provider);
        break;
      case InjectErrorCode.CIRCULAR_DEPENDENCY:
        console.error('Circular dependency detected:', error.provider);
        break;
      case InjectErrorCode.FACTORY_ERROR:
        console.error('Factory error:', error.message);
        break;
      default:
        console.error('Unknown error:', error.message);
    }
  }
}

// 检测循环依赖
container.register('a', () => container.resolve('b'));
container.register('b', () => container.resolve('a'));

try {
  container.resolve('a');
} catch (error) {
  if (error instanceof InjectError && error.code === InjectErrorCode.CIRCULAR_DEPENDENCY) {
    console.error('Circular dependency detected between a and b');
  }
}
```

---

## 最佳实践

### 1. 合理使用作用域

```typescript
// ✅ 好的做法：数据库连接使用单例
container.register('database', () => new Database(), 'singleton');

// ✅ 好的做法：请求对象使用临时模式
container.register('request', () => new Request(), 'transient');

// ❌ 避免：所有依赖都用单例（浪费内存）
container.register('temp-data', () => new TempData(), 'singleton');
```

### 2. 明确依赖关系

```typescript
// ✅ 好的做法：明确声明依赖
container.register('userRepo',
  () => new UserRepository(container.resolve('database')),
  'singleton',
  ['database']  // 明确声明依赖
);

// ❌ 避免：隐式依赖（难以追踪）
container.register('userRepo',
  () => new UserRepository(container.resolve('database'))  // 未声明依赖
);
```

### 3. 避免循环依赖

```typescript
// ❌ 错误：循环依赖
container.register('a', () => container.resolve('b'));
container.register('b', () => container.resolve('a'));

// ✅ 正确：使用延迟解析或重构
class A {
  private _b: B | null = null;
  
  get b(): B {
    if (!this._b) {
      this._b = container.resolve('b');
    }
    return this._b;
  }
}
```

### 4. 使用类型安全

```typescript
// ✅ 好的做法：使用泛型确保类型安全
const db = container.resolve<Database>('database');

// ❌ 避免：使用 any 类型
const db = container.resolve('database') as any;
```

---

**文档版本**：v1.0  
**最后更新**：2026-12-25  
**维护者**：行者 <dickeryang@foxmail.com>