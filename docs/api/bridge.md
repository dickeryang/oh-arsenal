# oh-bridge API 参考

> 事件总线模块完整 API 文档

---

## 目录

- [createEventBus](#createeventbus)
- [EventBus](#eventbus)
- [Channel](#channel)
- [@Subscribe](#subscribe)
- [完整示例](#完整示例)

---

## createEventBus

### 概述

`createEventBus` 是创建事件总线实例的工厂函数。

### 函数签名

```typescript
function createEventBus(config?: ChannelConfig): EventBus
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `config.debug` | `boolean` | 否 | 是否启用调试模式，默认 `false` |
| `config.maxListeners` | `number` | 否 | 最大监听器数量，默认 `100` |
| `config.errorHandler` | `'throw' \| 'log' \| 'ignore'` | 否 | 错误处理策略，默认 `'log'` |

**返回值**：`EventBus` - 事件总线实例

**示例**：

```typescript
import { createEventBus } from '@oh-arsenal/bridge';

// 基础用法
const eventBus = createEventBus();

// 带配置
const eventBus = createEventBus({
  debug: true,
  maxListeners: 50,
  errorHandler: 'log'
});
```

---

## EventBus

### 概述

`EventBus` 是事件总线的核心类，负责管理多个 Channel。

### 方法

#### channel()

创建或获取 Channel。

```typescript
channel<TEvents extends Record<string, EventPayload>(
  name: string,
  config?: ChannelConfig
): Channel<TEvents>
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | `string` | 是 | Channel 名称 |
| `config` | `ChannelConfig` | 否 | Channel 配置 |

**返回值**：`Channel<TEvents>` - Channel 实例

**示例**：

```typescript
const eventBus = createEventBus();

// 创建 Channel
const authChannel = eventBus.channel('auth');
const cartChannel = eventBus.channel('cart');

// 带配置
const orderChannel = eventBus.channel('order', {
  maxListeners: 20,
  errorHandler: 'throw'
});
```

#### getChannel()

获取 Channel。

```typescript
getChannel(name: string): Channel<any> | undefined
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | `string` | 是 | Channel 名称 |

**返回值**：`Channel<any> | undefined` - Channel 实例，如果不存在则返回 `undefined`

**示例**：

```typescript
const authChannel = eventBus.channel('auth');
const retrieved = eventBus.getChannel('auth');
console.log(retrieved === authChannel); // true
```

#### hasChannel()

检查 Channel 是否存在。

```typescript
hasChannel(name: string): boolean
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | `string` | 是 | Channel 名称 |

**返回值**：`boolean` - 是否存在

**示例**：

```typescript
eventBus.channel('auth');
console.log(eventBus.hasChannel('auth'));  // true
console.log(eventBus.hasChannel('cart'));  // false
```

#### removeChannel()

删除 Channel。

```typescript
removeChannel(name: string): boolean
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | `string` | 是 | Channel 名称 |

**返回值**：`boolean` - 是否删除成功

**示例**：

```typescript
eventBus.channel('auth');
const removed = eventBus.removeChannel('auth');
console.log(removed); // true
```

#### getChannelNames()

获取所有 Channel 名称。

```typescript
getChannelNames(): string[]
```

**返回值**：`string[]` - Channel 名称列表

**示例**：

```typescript
eventBus.channel('auth');
eventBus.channel('cart');

const names = eventBus.getChannelNames();
console.log(names); // ['auth', 'cart']
```

#### clear()

清除所有 Channel。

```typescript
clear(): void
```

**示例**：

```typescript
eventBus.channel('auth');
eventBus.channel('cart');

eventBus.clear();
console.log(eventBus.getChannelNames()); // []
```

#### getStats()

获取统计信息。

```typescript
getStats(): EventBusStats
```

**返回值**：`EventBusStats` - 统计信息

**示例**：

```typescript
const authChannel = eventBus.channel('auth');
authChannel.subscribe('user:login', () => {});
authChannel.publish('user:login', { userId: '123' });

const stats = eventBus.getStats();
console.log(stats);
// {
//   channelCount: 1,
//   publishCount: 1,
//   subscribeCount: 1,
//   unsubscribeCount: 0,
//   avgDuration: 0.5
// }
```

---

## Channel

### 概述

`Channel` 是事件通道，提供类型安全的事件发布和订阅机制。

### 方法

#### publish()

发布事件。

```typescript
publish<K extends keyof TEvents & string>(
  event: K,
  payload: TEvents[K],
  options?: PublishOptions
): void
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `event` | `K` | 是 | 事件名称 |
| `payload` | `TEvents[K]` | 是 | 事件载荷 |
| `options.async` | `boolean` | 否 | 是否异步发布，默认 `false` |
| `options.immediate` | `boolean` | 否 | 是否立即执行，默认 `true` |

**示例**：

```typescript
// 定义事件类型
type UserLoggedInEvent = { userId: string; timestamp: number };
type CartUpdatedEvent = { itemCount: number };

const authChannel = eventBus.channel<{
  'user:login': UserLoggedInEvent;
  'cart:updated': CartUpdatedEvent;
}>('auth');

// 发布事件（类型安全）
authChannel.publish('user:login', {
  userId: '123',
  timestamp: Date.now()
});

// 异步发布
authChannel.publish('user:login', {
  userId: '123',
  timestamp: Date.now()
}, { async: true });
```

#### subscribe()

订阅事件。

```typescript
subscribe<K extends keyof TEvents & string>(
  event: K,
  handler: EventHandler<TEvents[K]>,
  options?: SubscribeOptions
): () => void
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `event` | `K` | 是 | 事件名称 |
| `handler` | `EventHandler<TEvents[K]>` | 是 | 事件处理器 |
| `options.once` | `boolean` | 否 | 是否只订阅一次，默认 `false` |
| `options.priority` | `number` | 否 | 优先级（数值越小优先级越高），默认 `0` |
| `options.filter` | `(payload) => boolean` | 否 | 过滤器函数 |

**返回值**：`() => void` - 取消订阅函数

**throws**：

- `BridgeError` - 当超过最大监听器数量时

**示例**：

```typescript
// 基础订阅
const unsubscribe = authChannel.subscribe('user:login', (payload) => {
  console.log('User logged in:', payload.userId);
});

// 只订阅一次
authChannel.subscribe('user:login', (payload) => {
  console.log('First login only');
}, { once: true });

// 带优先级
authChannel.subscribe('user:login', (payload) => {
  console.log('High priority handler');
}, { priority: 1 });

authChannel.subscribe('user:login', (payload) => {
  console.log('Normal priority handler');
}, { priority: 10 });

// 带过滤器
authChannel.subscribe('user:login', (payload) => {
  console.log('Only admin users');
}, {
  filter: (payload) => payload.userId === 'admin'
});

// 取消订阅
unsubscribe();
```

#### unsubscribe()

取消订阅。

```typescript
unsubscribe<K extends keyof TEvents & string>(
  event: K,
  handler?: EventHandler<TEvents[K]>
): void
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `event` | `K` | 是 | 事件名称 |
| `handler` | `EventHandler<TEvents[K]>` | 否 | 事件处理器（不传则取消所有） |

**示例**：

```typescript
const handler = (payload) => console.log(payload);

authChannel.subscribe('user:login', handler);

// 取消特定处理器
authChannel.unsubscribe('user:login', handler);

// 取消所有处理器
authChannel.unsubscribe('user:login');
```

#### hasListeners()

检查是否有监听器。

```typescript
hasListeners(event?: keyof TEvents & string): boolean
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `event` | `K` | 否 | 事件名称（不传则检查所有） |

**返回值**：`boolean` - 是否有监听器

**示例**：

```typescript
authChannel.subscribe('user:login', () => {});

console.log(authChannel.hasListeners('user:login'));  // true
console.log(authChannel.hasListeners('cart:updated')); // false
console.log(authChannel.hasListeners());               // true
```

#### listenerCount()

获取监听器数量。

```typescript
listenerCount(event?: keyof TEvents & string): number
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `event` | `K` | 否 | 事件名称（不传则返回总数） |

**返回值**：`number` - 监听器数量

**示例**：

```typescript
authChannel.subscribe('user:login', () => {});
authChannel.subscribe('user:login', () => {});
authChannel.subscribe('cart:updated', () => {});

console.log(authChannel.listenerCount('user:login'));   // 2
console.log(authChannel.listenerCount('cart:updated')); // 1
console.log(authChannel.listenerCount());                // 3
```

#### eventNames()

获取事件名称列表。

```typescript
eventNames(): string[]
```

**返回值**：`string[]` - 事件名称列表

**示例**：

```typescript
authChannel.subscribe('user:login', () => {});
authChannel.subscribe('cart:updated', () => {});

const names = authChannel.eventNames();
console.log(names); // ['user:login', 'cart:updated']
```

#### clear()

清除所有监听器。

```typescript
clear(): void
```

**示例**：

```typescript
authChannel.subscribe('user:login', () => {});
authChannel.subscribe('cart:updated', () => {});

authChannel.clear();
console.log(authChannel.listenerCount()); // 0
```

---

## 事件回放（replay）

### 概述

配置 `replay` 后 Channel 启用事件录制：publish 自动录制事件快照（深拷贝隔离），新订阅者可通过 `SubscribeOptions.replay` 回放历史事件。典型场景：聊天消息、实时行情——新成员接入时回放最近消息。

不配置 `replay` 时行为与 v0.2.x 完全一致（零开销）。

### 启用录制

```typescript
// 聊天频道：录制最近 50 条消息
const channel = bus.channel('chat', {
  replay: { enabled: true, maxSize: 50 },
});

channel.publish('message:new', { text: 'hello' });
channel.publish('message:new', { text: 'world' });
```

**ReplayConfig**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | `boolean` | `false` | 是否启用事件录制 |
| `maxSize` | `number` | `100` | 录制缓冲上限（环形丢弃最旧） |

### 新订阅者回放

```typescript
// 回放全部已录制事件（按录制顺序）
channel.subscribe('message:new', handler, { replay: true });

// 仅回放最近 10 条
channel.subscribe('message:new', handler, { replay: 10 });
```

**SubscribeOptions.replay**：

| 值 | 行为 |
|------|------|
| `true` | 回放全部已录制事件 |
| `number` | 仅回放最近 N 条 |
| 不配置 | 不回放（默认，与 v0.2.x 一致） |

### Channel 回放方法

#### getRecordedEvents()

获取已录制事件（只读副本，按录制顺序）。

```typescript
getRecordedEvents(limit?: number): RecordedEvent[]
```

**示例**：

```typescript
const recent = channel.getRecordedEvents(10); // 最近 10 条
const all = channel.getRecordedEvents();      // 全部
```

**RecordedEvent 类型**：

```typescript
interface RecordedEvent {
  event: string;        // 事件名称
  payload: EventPayload; // 事件载荷（深拷贝快照）
  timestamp: number;    // 录制时间戳（毫秒）
  sequence: number;     // 序列号（单调递增）
}
```

#### clearRecordedEvents()

清除录制缓冲。

```typescript
clearRecordedEvents(): void
```

#### isReplayEnabled()

是否已启用事件录制。

```typescript
isReplayEnabled(): boolean
```

### 行为说明

- **无监听器也录制**：录制在监听器检查之前执行，确保无监听器时发布的事件也能被后来的订阅者回放
- **filter/once 语义**：回放事件同样经过订阅时 filter 过滤；once 订阅者回放首条即自动取消
- **异步调度**：回放经微任务调度，不阻塞 subscribe 返回；取消订阅后回放自动跳过
- **深拷贝隔离**：录制载荷为深拷贝，外部修改原对象不影响录制快照
- **中间件转换**：配置中间件时录制转换后的载荷（与监听器收到的一致）；短路（stopped）事件不录制

---

## 事件中间件（middleware）

### 概述

中间件在 publish 管道中按优先级顺序执行，可拦截、转换、短路事件。典型场景：日志记录、载荷增强（附加时间戳）、黑名单拦截、权限校验。

不配置中间件时行为与 v0.2.x 完全一致（同步语义零开销）。

### 注册中间件

```typescript
// 日志中间件
channel.useMiddleware('logger', (ctx) => {
  console.log(`[event] ${ctx.event}`, ctx.payload);
});

// 转换中间件：统一附加时间戳
channel.useMiddleware('timestamp', (ctx) => {
  ctx.payload = { ...ctx.payload, _ts: Date.now() };
});

// 短路中间件：拦截黑名单用户
channel.useMiddleware('blacklist', (ctx) => {
  if (ctx.payload.userId === 'banned') ctx.stopped = true;
});
```

### MiddlewareContext

中间件通过读取/修改 context 实现拦截、转换与短路：

```typescript
interface MiddlewareContext<T> {
  event: string;       // 事件名称
  payload: T;         // 事件载荷（中间件可转换替换）
  stopped: boolean;    // 短路标志：true 时跳过后续中间件与监听器
  appliedMiddleware: string[]; // 已执行的中间件名称（诊断用）
}
```

### Channel 中间件方法

#### useMiddleware()

注册中间件（同名覆盖，保留原优先级）。

```typescript
useMiddleware(name: string, fn: Middleware, priority?: number): () => void
```

**参数**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `name` | `string` | 必填 | 中间件名称（唯一标识，重复注册覆盖） |
| `fn` | `Middleware` | 必填 | 中间件函数 |
| `priority` | `number` | `0` | 优先级（数值越小越先执行） |

**返回值**：注销函数

**示例**：

```typescript
const off = channel.useMiddleware('logger', (ctx) => { /* ... */ }, 1);
// 后续注销
off();
```

#### removeMiddleware() / getMiddleware() / clearMiddleware()

```typescript
removeMiddleware(name: string): boolean        // 注销中间件
getMiddleware(): Array<{ name, priority }>      // 已注册列表（按执行顺序）
clearMiddleware(): void                         // 清除所有中间件
```

### 构造时初始注册

```typescript
const channel = bus.channel('auth', {
  middleware: [
    { name: 'logger', fn: (ctx) => console.log(ctx.event), priority: 0 },
    { name: 'enrich', fn: (ctx) => { ctx.payload = { ...ctx.payload, ts: Date.now() }; }, priority: 1 },
  ],
});
```

### 行为说明

- **优先级排序**：中间件按 priority 升序执行（数值越小越先）；同优先级保持注册顺序
- **转换传播**：中间件替换 ctx.payload 后，后续中间件与监听器收到转换后的载荷
- **短路语义**：ctx.stopped = true 跳过剩余中间件与所有监听器（含录制）
- **异步暂停**：异步中间件（返回 Promise）暂停管道直至 resolve，保证顺序语义
- **错误处理**：中间件抛错走 handleError 策略并短路管道（防半转换状态扩散）
- **快照执行**：管道执行期间的注册/注销不影响本次（快照中间件列表）
- **同步快速路径**：无中间件时保持 v0.2.x 同步分发语义

---

## @Subscribe

### 概述

`@Subscribe` 装饰器用于自动管理事件订阅的生命周期，组件销毁时自动取消订阅。

### 用法

```typescript
@Subscribe(channel, event, options?)
methodName(...args): void
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `channel` | `Channel` | 是 | Channel 实例 |
| `event` | `string` | 是 | 事件名称 |
| `options` | `SubscribeOptions` | 否 | 订阅选项 |

**示例**：

```typescript
import { Subscribe } from '@oh-arsenal/bridge';

@Entry
@Component
struct UserProfile {
  @Subscribe(authChannel, 'user:login')
  onUserLoggedIn(event: UserLoggedInEvent) {
    console.log('User logged in:', event.userId);
    // 组件销毁时自动取消订阅
  }
  
  @Subscribe(cartChannel, 'cart:updated', { once: true })
  onCartUpdated(event: CartUpdatedEvent) {
    console.log('Cart updated:', event.itemCount);
    // 只触发一次
  }
  
  @Subscribe(authChannel, 'user:logout', { priority: 1 })
  onUserLogout(event: UserLoggedOutEvent) {
    console.log('User logged out');
    // 高优先级处理
  }
  
  build() {
    // ...
  }
}
```

### 订阅选项

```typescript
interface SubscribeOptions {
  once?: boolean;      // 是否只订阅一次
  priority?: number;   // 优先级（数值越小优先级越高）
  filter?: (payload: EventPayload) => boolean;  // 过滤器
}
```

**示例**：

```typescript
// 只订阅一次
@Subscribe(channel, 'event', { once: true })
onEvent(payload) {
  console.log('Only once');
}

// 高优先级
@Subscribe(channel, 'event', { priority: 1 })
onEvent(payload) {
  console.log('High priority');
}

// 带过滤器
@Subscribe(channel, 'event', {
  filter: (payload) => payload.userId === 'admin'
})
onEvent(payload) {
  console.log('Only admin users');
}
```

---

## 完整示例

### 基础示例

```typescript
import { createEventBus, Subscribe } from '@oh-arsenal/bridge';

// 定义事件类型
type UserLoggedInEvent = { userId: string; timestamp: number };
type UserLoggedOutEvent = { userId: string };
type CartUpdatedEvent = { itemCount: number };

// 创建事件总线
const eventBus = createEventBus();

// 创建 Channel
const authChannel = eventBus.channel<{
  'user:login': UserLoggedInEvent;
  'user:logout': UserLoggedOutEvent;
}>('auth');

const cartChannel = eventBus.channel<{
  'cart:updated': CartUpdatedEvent;
}>('cart');

// 发布事件
function login(userId: string) {
  authChannel.publish('user:login', {
    userId,
    timestamp: Date.now()
  });
}

function addToCart(itemCount: number) {
  cartChannel.publish('cart:updated', { itemCount });
}

// 手动订阅
const unsubscribe = authChannel.subscribe('user:login', (payload) => {
  console.log('User logged in:', payload.userId);
});

// 取消订阅
unsubscribe();

// 装饰器订阅（自动生命周期管理）
@Entry
@Component
struct MyApp {
  @Subscribe(authChannel, 'user:login')
  onUserLoggedIn(event: UserLoggedInEvent) {
    console.log('User logged in:', event.userId);
  }
  
  @Subscribe(cartChannel, 'cart:updated')
  onCartUpdated(event: CartUpdatedEvent) {
    console.log('Cart updated:', event.itemCount);
  }
  
  build() {
    Column {
      Button('Login')
        .onClick(() => {
          login('123');
        })
      
      Button('Add to Cart')
        .onClick(() => {
          addToCart(5);
        })
    }
  }
}
```

### 跨模块通信示例

```typescript
import { createEventBus, Subscribe } from '@oh-arsenal/bridge';

const eventBus = createEventBus();

// 认证模块
const authChannel = eventBus.channel('auth');

// 购物车模块
const cartChannel = eventBus.channel('cart');

// 订单模块
const orderChannel = eventBus.channel('order');

// 认证模块发布登录事件
authChannel.subscribe('user:login', (payload) => {
  console.log('Auth: User logged in');
  
  // 通知购物车模块
  cartChannel.publish('user:authenticated', { userId: payload.userId });
});

// 购物车模块监听登录事件并更新
cartChannel.subscribe('user:authenticated', (payload) => {
  console.log('Cart: User authenticated, loading cart');
  
  // 加载用户购物车
  loadUserCart(payload.userId).then(cart => {
    cartChannel.publish('cart:loaded', { cart });
  });
});

// 订单模块监听购物车加载完成
orderChannel.subscribe('cart:loaded', (payload) => {
  console.log('Order: Cart loaded, preparing checkout');
  
  // 准备结算
  prepareCheckout(payload.cart);
});
```

### 错误处理示例

```typescript
import { createEventBus, BridgeError, BridgeErrorCode } from '@oh-arsenal/bridge';

// 使用 throw 策略
const strictBus = createEventBus({
  errorHandler: 'throw'
});

const strictChannel = strictBus.channel('strict');

strictChannel.subscribe('event', () => {
  throw new Error('Handler error');
});

try {
  strictChannel.publish('event', {});
} catch (error) {
  if (error instanceof BridgeError) {
    console.error(error.code);    // 'HANDLER_ERROR'
    console.error(error.channel); // 'strict'
    console.error(error.event);   // 'event'
  }
}

// 使用 log 策略（默认）
const logBus = createEventBus({
  errorHandler: 'log'
});

const logChannel = logBus.channel('log');

logChannel.subscribe('event', () => {
  throw new Error('Handler error');
});

// 错误会被记录到控制台，不会抛出
logChannel.publish('event', {});

// 使用 ignore 策略
const ignoreBus = createEventBus({
  errorHandler: 'ignore'
});

const ignoreChannel = ignoreBus.channel('ignore');

ignoreChannel.subscribe('event', () => {
  throw new Error('Handler error');
});

// 错误被静默忽略
ignoreChannel.publish('event', {});
```

---

## 最佳实践

### 1. 使用 Channel 隔离模块

```typescript
// ✅ 好的做法：按模块划分 Channel
const authChannel = eventBus.channel('auth');
const cartChannel = eventBus.channel('cart');
const orderChannel = eventBus.channel('order');

// ❌ 避免：所有事件都放在一个 Channel
const globalChannel = eventBus.channel('global');
globalChannel.publish('user:login', {});
globalChannel.publish('cart:updated', {});
globalChannel.publish('order:created', {});
```

### 2. 定义明确的事件类型

```typescript
// ✅ 好的做法：使用 TypeScript 类型定义事件
type UserLoggedInEvent = { userId: string; timestamp: number };

const authChannel = eventBus.channel<{
  'user:login': UserLoggedInEvent;
}>('auth');

// 类型安全
authChannel.publish('user:login', {
  userId: '123',
  timestamp: Date.now()
});

// ❌ 避免：使用 any 类型
const authChannel = eventBus.channel('auth');
authChannel.publish('user:login', {
  userId: 123,  // 类型错误
  timestamp: 'now'  // 类型错误
});
```

### 3. 使用装饰器自动管理生命周期

```typescript
// ✅ 好的做法：使用 @Subscribe 装饰器
@Component
struct MyComponent {
  @Subscribe(channel, 'event')
  onEvent(payload) {
    // 组件销毁时自动取消订阅
  }
}

// ❌ 避免：手动订阅但不取消（内存泄漏）
@Component
struct MyComponent {
  aboutToAppear() {
    channel.subscribe('event', (payload) => {
      // 没有保存 unsubscribe 函数
    });
  }
}
```

### 4. 合理使用优先级和过滤器

```typescript
// ✅ 好的做法：使用优先级控制处理顺序
channel.subscribe('event', handler1, { priority: 1 });  // 先执行
channel.subscribe('event', handler2, { priority: 10 }); // 后执行

// ✅ 好的做法：使用过滤器减少不必要的处理
channel.subscribe('event', handler, {
  filter: (payload) => payload.userId === 'admin'
});

// ❌ 避免：所有处理器都监听所有事件
channel.subscribe('event', handler1);
channel.subscribe('event', handler2);
// 每个处理器都要自己过滤
```

---

**文档版本**：v1.0  
**最后更新**：2026-12-25  
**维护者**：行者 <dickeryang@foxmail.com>