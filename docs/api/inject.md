# oh-inject API 参考

> 依赖注入模块完整 API 文档

---

## 目录

- [Container](#container)
- [懒加载（registerLazy + resolveAsync）](#懒加载registrlazy--resolveasync)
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