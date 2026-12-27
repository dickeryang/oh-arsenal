# oh-state API 参考

> 状态管理模块完整 API 文档

---

## 目录

- [defineStore](#definestore)
- [Store](#store)
- [状态历史（undo/redo + 时间旅行）](#状态历史undoredotime-travel)
- [状态同步（跨标签页）](#状态同步跨标签页)
- [状态加密（encrypt + cipher 注入）](#状态加密encrypt--cipher-注入)
- [ReactiveState](#reactivestate)
- [@UseStore](#usestore)
- [完整示例](#完整示例)

---

## defineStore

### 概述

`defineStore` 是定义状态 Store 的核心函数。

### 函数签名

```typescript
function defineStore<S extends object>(
  name: string,
  definition: StoreDefinition<S>
): Store<S>
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | `string` | 是 | Store 的唯一标识符 |
| `definition` | `StoreDefinition<S>` | 是 | Store 定义 |

**返回值**：`Store<S>` - Store 实例

### StoreDefinition

```typescript
interface StoreDefinition<S extends object = object> {
  state: () => S;                                    // 状态定义函数
  actions?: Record<string, Function>;                 // Actions 方法
  getters?: Record<string, () => any>;                 // Getters 计算属性
  persist?: PersistConfig;                           // 持久化配置（含状态加密 encrypt/cipher）
  history?: HistoryConfigShape;                      // 状态历史配置（undo/redo + 时间旅行）
  sync?: SyncConfigShape;                            // 状态同步配置（跨标签页）
  profiler?: { time<T>(op: string, mod: string, fn: () => T): T }; // 性能计时源（鸭子类型）
  onError?: (error: Error, actionName: string) => void; // 错误上报（鸭子类型）
}
```

**字段说明**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `state` | `() => S` | 是 | 状态定义函数，返回初始状态 |
| `actions` | `Record<string, Function>` | 否 | Actions 方法（同步/异步） |
| `getters` | `Record<string, () => any>` | 否 | Getters 计算属性 |
| `persist` | `PersistConfig` | 否 | 持久化配置（含 `encrypt`/`encryptionKey`/`cipher` 状态加密） |
| `history` | `HistoryConfigShape` | 否 | 状态历史（undo/redo + travelTo 时间旅行） |
| `sync` | `SyncConfigShape` | 否 | 状态同步（跨标签页，manager/broadcastLocal/applyStrategy） |
| `profiler` | `{ time }` | 否 | 性能计时源（注入 oh-core Profiler） |
| `onError` | `(error, actionName) => void` | 否 | 错误上报（注入 oh-core ReporterCenter） |

**示例**：

```typescript
import { defineStore } from '@oh-arsenal/state';

const counterStore = defineStore('counter', {
  // 定义状态
  state: () => ({
    count: 0,
    loading: false
  }),
  
  // 定义 actions
  actions: {
    increment() {
      this.state.count++;
    },
    
    decrement() {
      this.state.count--;
    },
    
    async fetchCount() {
      this.state.loading = true;
      try {
        const newCount = await api.getCount();
        this.state.count = newCount;
      } finally {
        this.state.loading = false;
      }
    }
  },
  
  // 定义 getters
  getters: {
    doubleCount() {
      return this.state.count * 2;
    },
    isPositive() {
      return this.state.count > 0;
    }
  }
});
```

---

## Store

### 概述

`Store` 是状态管理的核心类，提供状态访问、actions 调用、getters 访问等功能。

### 属性

#### state

获取状态（只读）。

```typescript
readonly state: S
```

**示例**：

```typescript
const counterStore = defineStore('counter', {
  state: () => ({ count: 0 })
});

console.log(counterStore.state.count); // 0
```

#### name

Store 名称。

```typescript
readonly name: string
```

**示例**：

```typescript
console.log(counterStore.name); // 'counter'
```

### 方法

#### subscribe()

订阅状态变化。

```typescript
subscribe(
  callback: (state: S) => void,
  options?: SubscribeOptions
): () => void
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `callback` | `(state: S) => void` | 是 | 状态变化回调函数 |
| `options.immediate` | `boolean` | 否 | 是否立即触发一次，默认 `false` |
| `options.deep` | `boolean` | 否 | 是否深度订阅，默认 `false` |

**返回值**：`() => void` - 取消订阅函数

**示例**：

```typescript
// 基础订阅
const unsubscribe = counterStore.subscribe((state) => {
  console.log('Count changed:', state.count);
});

// 立即触发
counterStore.subscribe((state) => {
  console.log('Initial count:', state.count);
}, { immediate: true });

// 取消订阅
unsubscribe();
```

#### reset()

重置状态到初始值。

```typescript
reset(): void
```

**示例**：

```typescript
counterStore.state.count = 10;
counterStore.reset();
console.log(counterStore.state.count); // 0
```

#### callAction()

调用 action。

```typescript
callAction(name: string, ...args: any[]): any
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | `string` | 是 | Action 名称 |
| `...args` | `any[]` | 否 | Action 参数 |

**返回值**：`any` - Action 返回值

**throws**：

- `StateError` - 当 Action 未找到时

**示例**：

```typescript
// 调用无参数 action
counterStore.callAction('increment');

// 调用带参数 action
todoStore.callAction('addItem', 'Task 1');

// 调用异步 action
await counterStore.callAction('fetchCount');
```

#### getGetter()

访问 getter。

```typescript
getGetter(name: string): any
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | `string` | 是 | Getter 名称 |

**返回值**：`any` - Getter 返回值

**throws**：

- `StateError` - 当 Getter 未找到时

**示例**：

```typescript
const doubleCount = counterStore.getGetter('doubleCount');
console.log(doubleCount); // 0
```

#### getActions()

获取所有 actions 名称。

```typescript
getActions(): string[]
```

**返回值**：`string[]` - Actions 名称列表

**示例**：

```typescript
const actions = counterStore.getActions();
console.log(actions); // ['increment', 'decrement', 'fetchCount']
```

#### getGetters()

获取所有 getters 名称。

```typescript
getGetters(): string[]
```

**返回值**：`string[]` - Getters 名称列表

**示例**：

```typescript
const getters = counterStore.getGetters();
console.log(getters); // ['doubleCount', 'isPositive']
```

---

## 状态历史（undo/redo + 时间旅行）

### 概述

配置 `history` 后 Store 启用状态历史能力：每次状态变更自动推入历史快照（深拷贝隔离），支持 undo/redo 撤销重做与 travelTo 时间旅行。

不配置 `history` 时行为与 v0.2.x 完全一致（零开销）。

### 启用历史

```typescript
const store = defineStore('counter', {
  state: () => ({ count: 0 }),
  actions: {
    increment(this: any) { this.state.count++; },
  },
  history: { maxSize: 50 },  // 启用历史，栈深上限 50
});
```

**HistoryConfig**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | `boolean` | `true` | 是否启用历史记录 |
| `maxSize` | `number` | `50` | 栈深上限（past+present+future 总快照数，环形丢弃最旧） |

### Store 历史方法

#### undo()

撤销到上一个状态快照。

```typescript
undo(): S | null
```

**返回值**：撤销后的状态；无历史可撤销或未配置 history 时返回 `null`

**示例**：

```typescript
store.callAction('increment'); // count: 1
store.callAction('increment'); // count: 2

store.undo(); // 回到 count: 1
store.undo(); // 回到 count: 0（初始快照）
store.undo(); // null（无更多历史）
```

#### redo()

重做到下一个状态快照。

```typescript
redo(): S | null
```

**示例**：

```typescript
store.undo();  // count: 1
store.redo();  // 回到 count: 2
store.redo();  // null（无更多未来）
```

#### travelTo(index)

时间旅行：跳转到任意历史快照点。

```typescript
travelTo(index: number): S | null
```

**索引语义**：`0` = 最早历史快照，`past.length` = 当前快照，最大 `past.length + future.length`。

跳转后：目标点之前的快照留在 past，目标点之后的（含原 future）进入 future。

**示例**：

```typescript
// 历史：[0] count:0  [1] count:1  [2] count:2（当前）
store.travelTo(0); // 回到 count: 0
store.travelTo(2); // 回到 count: 2
store.travelTo(99); // null（越界）
```

#### canUndo() / canRedo() / historyCount()

```typescript
canUndo(): boolean    // 是否可撤销
canRedo(): boolean    // 是否可重做
historyCount(): number // 历史快照总数（含 past/present/future）
```

#### getHistory()

获取历史管理器实例（高级用法：订阅历史事件、读取全部快照）。

```typescript
getHistory(): HistoryManager<S> | undefined
```

**示例**：

```typescript
const history = store.getHistory()!;
history.onChange((event) => {
  console.log('历史变更:', event.type, event.state);
});
console.log(history.allSnapshots()); // 全部快照（时间顺序）
console.log(history.currentIndex()); // 当前索引
```

### HistoryManager 独立 API

不通过 Store 也可直接使用（独立历史管理）：

```typescript
import { HistoryManager } from '@oh-arsenal/state';

const history = new HistoryManager({ count: 0 }, { maxSize: 50 });
history.push({ count: 1 });   // 推入新快照
history.undo();                // → { count: 0 }
history.redo();                // → { count: 1 }
history.travelTo(0);           // → { count: 0 }
history.getCurrent();          // 当前状态（只读副本）
history.allSnapshots();        // 全部快照
history.reset();                // 重置（清空所有栈）
history.setEnabled(false);      // 禁用（清空 past/future）
```

**HistoryEvent 类型**：

```typescript
interface HistoryEvent<T> {
  type: 'push' | 'undo' | 'redo' | 'travel' | 'reset' | 'cleared';
  state: T;       // 事件发生后的状态（只读副本）
  index?: number; // 时间旅行目标索引（仅 travel 事件）
}
```

### 行为说明

- **深拷贝隔离**：快照为 JSON round-trip 深拷贝，外部修改原对象/返回副本不影响历史栈
- **分支丢弃**：undo 后推入新变更会清空 future（与 Redux DevTools 语义一致）
- **深比较去重**：与当前快照深比较相同则跳过推入（避免无变更入栈）
- **自动推入**：状态变更经微任务合并调度（同批属性变更只推入一次）；历史回退期间抑制推入（防死循环）；远端同步应用期间抑制推入（远端变更非本地操作，不污染 undo 历史）
- **订阅者通知**：undo/redo/travel 回退状态后自动通知订阅者（复用 notifySubscribers 调度）

---

## 状态同步（跨标签页）

### 概述

配置 `sync` 后 Store 启用跨标签页/跨窗口状态同步：本地变更广播到远端（其他标签页），远端变更自动应用（回环抑制 + 序列去重由 SyncManager 内建）。

通过可注入的 SyncBridge 抽象传输层（StorageEvent/BroadcastChannel/WebSocket 均可），不耦合具体通信机制。

不配置 `sync` 时行为与 v0.2.x 完全一致（零开销）。

### 启用同步

```typescript
import { defineStore, SyncManager, StorageEventBridge } from '@oh-arsenal/state';

// 1. 创建同步管理器（浏览器跨标签页：localStorage + storage 事件）
const syncManager = new SyncManager({
  bridge: new StorageEventBridge({
    storage: window.localStorage,  // 跨标签页持久存储
    eventTarget: window,             // 监听 storage 事件
  }),
});

// 2. Store 配置 sync
const store = defineStore('counter', {
  state: () => ({ count: 0 }),
  actions: {
    increment(this: any) { this.state.count++; },
  },
  sync: { manager: syncManager },
});

// 本地 increment → 广播到远端；远端变更 → 自动应用到本地
store.callAction('increment');
```

**SyncConfigShape**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `manager` | `SyncManagerLike` | 必填 | 同步管理器实例（决定传输机制） |
| `broadcastLocal` | `boolean` | `true` | 是否广播本地变更（false 时单向同步：仅接收远端） |
| `applyStrategy` | `'replace' \| 'merge'` | `'replace'` | 远端变更应用策略（replace 整体替换 / merge 浅合并） |

### SyncManager

#### 构造与配置

```typescript
import { SyncManager, createSyncManager } from '@oh-arsenal/state';

const manager = new SyncManager({
  bridge: myBridge,        // 必填：传输层实现
  enabled: true,            // 是否启用（默认 true；生产可禁用）
  dedupeWindow: 5000,      // 去重窗口（毫秒，默认 5000；0 不去重）
  maxSequenceHistory: 100, // 序列记录上限（默认 100，环形丢弃最旧）
});

// 或工厂函数
const manager = createSyncManager({ bridge: myBridge });
```

#### 核心方法

| 方法 | 说明 |
|------|------|
| `registerStore(store, handlers)` | 注册 Store 同步（getState/applyState 回调） |
| `unregisterStore(store)` | 注销 Store 同步 |
| `hasStore(store)` | 检查 Store 是否已注册 |
| `broadcastStateChange(store, state)` | 广播本地状态变更到远端 |
| `requestSync(store)` | 请求远端状态（远端自动响应 sync-response） |
| `respondToSyncRequest(store)` | 响应同步请求（发送当前状态） |
| `onSyncEvent(listener)` | 订阅同步事件（诊断/UI 提示） |
| `getSenderId()` | 获取发送者标识（诊断用） |
| `isEnabled()` | 是否已启用 |
| `setEnabled(enabled)` | 启用/禁用同步 |
| `dispose()` | 销毁（清理 bridge 订阅、注册表、序列记录） |

**StoreSyncHandlers**（registerStore 回调）：

```typescript
interface StoreSyncHandlers {
  getState: () => Record<string, unknown> | undefined;  // 读取当前状态（sync-response 用）
  applyState: (state: Record<string, unknown>) => void; // 应用远端状态到本地
}
```

#### 同步事件类型

| 事件 | 触发时机 |
|------|---------|
| `local-broadcast` | 本地状态变更广播后 |
| `remote-change` | 远端状态变更应用后 |
| `sync-request` | 收到远端同步请求 |
| `sync-response` | 发送同步响应后 |
| `error` | bridge 发布失败 / applyState 抛错 |

```typescript
manager.onSyncEvent((event) => {
  console.log(event.type, event.store, event.detail);
});
```

### SyncBridge（传输层抽象）

实现者负责消息的跨上下文传输；SyncManager 通过此接口广播与接收，不耦合具体通信机制。

```typescript
interface SyncBridge {
  publish(message: SyncMessage): void | Promise<void>;       // 发布消息到远端
  subscribe(callback: (msg: SyncMessage) => void): () => void; // 订阅消息接收
  dispose(): void | Promise<void>;                           // 清理传输资源
}
```

**SyncMessage 信封结构**：

```typescript
interface SyncMessage<S = any> {
  type: 'state-change' | 'sync-request' | 'sync-response' | 'ping';
  store: string;           // Store 名称
  senderId: string;        // 发送者标识（回环抑制用）
  state?: Partial<S>;     // 状态数据（深拷贝快照）
  timestamp: number;       // 时间戳（乱序检测）
  sequence: number;       // 序列号（单调递增，去重用）
}
```

### StorageEventBridge（内置浏览器桥）

基于 localStorage + storage 事件的跨标签页同步（浏览器环境内置实现）。

```typescript
import { StorageEventBridge, createStorageEventBridge } from '@oh-arsenal/state';

// 浏览器环境
const bridge = new StorageEventBridge({
  storage: window.localStorage,  // StorageLike（localStorage/sessionStorage/自定义）
  storageKey: 'oh-arsenal:sync', // 存储键名（默认，多应用共存时隔离）
  eventTarget: window,             // EventTargetLike（window / 自定义）
});

// 或工厂函数
const bridge = createStorageEventBridge({ storage: window.localStorage, eventTarget: window });
```

**回环抑制（双重保障）**：
1. 浏览器语义：storage 事件不触发于设置存储的当前标签页（天然避免本标签页回环）
2. SyncManager senderId 过滤：同进程多实例/测试环境兜底

**Node 测试辅助**（内存存储 + 自定义事件目标）：

```typescript
import { createMemoryStorage, createMemoryEventTarget, StorageEventBridge } from '@oh-arsenal/state';

const storage = createMemoryStorage();       // StorageLike 内存实现
const target = createMemoryEventTarget();    // EventTargetLike + triggerStorageEvent
const bridge = new StorageEventBridge({ storage, eventTarget: target });

// 测试：模拟其他标签页写入
target.triggerStorageEvent({ key: 'oh-arsenal:sync', newValue: JSON.stringify(msg) });
```

| 辅助函数 | 说明 |
|---------|------|
| `createMemoryStorage()` | StorageLike 内存实现（getItem/setItem/removeItem/clear/size） |
| `createMemoryEventTarget()` | EventTargetLike + triggerStorageEvent 手动触发 + listenerCount |

### 自定义 bridge（WebSocket/BroadcastChannel）

```typescript
// WebSocket 桥示例
const wsBridge: SyncBridge = {
  publish: (msg) => ws.send(JSON.stringify(msg)),
  subscribe: (cb) => {
    const handler = (e) => cb(JSON.parse(e.data));
    ws.addEventListener('message', handler);
    return () => ws.removeEventListener('message', handler);
  },
  dispose: () => ws.close(),
};

// BroadcastChannel 桥示例
const bc = new BroadcastChannel('oh-sync');
const bcBridge: SyncBridge = {
  publish: (msg) => bc.postMessage(msg),
  subscribe: (cb) => { bc.addEventListener('message', (e) => cb(e.data)); return () => {}; },
  dispose: () => bc.close(),
};
```

### 行为说明

- **回环抑制**：消息携带 senderId，远端收到自己发出的消息时忽略（防 A→B→A 回环）；Store 应用远端状态期间（applyingRemote）不广播本地变更（双重抑制）
- **序列去重**：同 sender+sequence 在 dedupeWindow 内去重（防广播风暴与重复应用）；环形缓冲限制历史数
- **微任务合并**：本地状态变更经微任务合并调度（同批属性变更只广播一次）
- **远端应用策略**：replace（整体替换，默认）/ merge（浅合并 Object.assign 语义）
- **远端变更不推入历史**：其他标签页的变更非本地用户操作，不污染 undo 历史（applyingRemote 期间 scheduleHistoryPush 跳过）
- **远端变更通知订阅者**：应用远端状态后触发 notifySubscribers（订阅者感知跨标签页同步）
- **sync-request/response**：新标签页可 requestSync 请求已有标签页的当前状态（自动响应）
- **bridge 容错**：publish/dispose 失败静默（传输层错误不中断业务）；applyState 抛错记录 error 事件不中断其他 Store
- **禁用透传**：setEnabled(false) 或 dispose 后广播透传（不发送）；重新启用恢复 bridge 订阅
- **消息完整性**：无 type/store 或 state-change 无 state 的消息忽略；ping 消息无操作（保活/诊断用）

---

## 状态加密（encrypt + cipher 注入）

### 概述

配置 `persist.encrypt` 后持久化数据经 cipher 加密存储（防明文落盘）；load 时自动解密还原。依赖 persistor 工厂注入真实存储 + 加密管道（内置简化路径仅日志，加密无意义）。

不配置时行为与 v0.2.x 完全一致（零开销）。

### 启用加密

```typescript
import { defineStore } from '@oh-arsenal/state';
import { createPersistor } from '@oh-arsenal/persist';

const store = defineStore('user', {
  state: () => ({ token: '', theme: 'light' }),
  persist: {
    adapter: 'preferences',
    key: 'user_store',
    encrypt: true,                    // 启用加密
    encryptionKey: 'my-secret-key',   // 加密密钥（必填）
    cipher: myAesCipher,              // 可选：注入真实 AES（默认 base64 混淆）
    persistor: (cfg) => createPersistor(cfg),  // 工厂透传 encrypt/cipher
  },
});

await store.persist();  // 加密存储
await store.load();     // 自动解密还原
```

**PersistConfig 加密字段**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `encrypt` | `boolean` | `false` | 是否加密持久化数据 |
| `encryptionKey` | `string` | — | 加密密钥（encrypt=true 时必填） |
| `cipher` | `StateCipherShape` | — | 加密 cipher（可选，默认 base64 混淆） |

### StateCipherShape（cipher 鸭子类型）

```typescript
interface StateCipherShape {
  encrypt: (data: string | Uint8Array, key: string) => string | Uint8Array | Promise<string | Uint8Array>;
  decrypt: (data: string | Uint8Array, key: string) => string | Uint8Array | Promise<string | Uint8Array>;
}
```

结构等价于 oh-persist 的 `PersistCipher`/`StateCipher`（可互换）；鸭子类型避免 oh-state 直接依赖 oh-persist。

**注入真实 AES 示例**：

```typescript
import type { StateCipherShape } from '@oh-arsenal/state';

const aesCipher: StateCipherShape = {
  encrypt: async (data, key) => myAesEncrypt(data, key),   // 真实 AES 加密
  decrypt: async (data, key) => myAesDecrypt(data, key),   // 真实 AES 解密
};

persist: { encrypt: true, encryptionKey: 'k', cipher: aesCipher, persistor: ... }
```

### 默认 base64 cipher

未注入 `cipher` 时用内置 `base64Cipher`（btoa/atob 编码）。

**注意**：base64 是编码非加密，仅防肉眼直接读取；生产环境请注入真实 cipher（AES/SM4 等）。

### cipher 优先级

Persistor 加密优先级（高→低）：
1. **encrypt 插件**（`findByCapability('encryptSerialized')`）——插件管道加密
2. **config.cipher**（注入的 cipher）——内置 encrypt 路径用注入 cipher
3. **内置 base64Cipher**——默认回退（防肉眼读取，非真加密）

同时配置插件与 config.cipher 时，插件优先（config.cipher 不被调用）。

### persistor 工厂透传

加密配置经 `persistor` 工厂透传到真实 Persistor：

```typescript
// 应用层组装模式（oh-state PersistConfig → oh-persist Persistor）
persist: {
  adapter: 'preferences',
  key: 'user_store',
  encrypt: true,
  encryptionKey: 'my-key',
  cipher: aesCipher,
  persistor: (cfg) => createPersistor({
    adapter: cfg.adapter,
    key: cfg.key,
    encrypt: cfg.encrypt,          // 透传
    encryptionKey: cfg.encryptionKey, // 透传
    cipher: cfg.cipher,             // 透传
    // ...其他字段
  }),
}
```

Store 的 `persist()` 调用 `persistor.persist(getPersistState())`——getPersistState 应用 pick/omit 过滤后，Persistor 序列化 + 加密 + 存储；`load()` 反向（读取 + 解密 + 反序列化 + 应用状态）。

### 行为说明

- **门控**：`config.encrypt && config.encryptionKey` 同时满足才加密（无 key 时不加密，明文存储）
- **对称解密**：persist 用 cipher.encrypt，load 用 cipher.decrypt（同一 cipher + key，互逆还原）
- **异步 cipher 支持**：encrypt/decrypt 可返回 Promise（异步 AES 等）；Persistor await 处理
- **pick 过滤 + 加密组合**：getPersistState 先按 pick/omit 过滤字段，再序列化加密（仅持久化字段被加密）
- **插件优先**：encrypt 插件存在时优先于 config.cipher（config.cipher 不被调用）
- **decrypt 失败容错**：存储数据损坏（非 cipher 格式）时 decrypt 抛错 → load 容错返回 null（状态保持初始，不应用损坏数据）
- **encrypt=false 向后兼容**：未配置或 false 时明文存储（cipher 不被调用，与 v0.2.x 一致）
- **依赖 persistor 工厂**：加密需真实存储 + 管道；内置简化路径（未注入 persistor）仅日志，加密无意义

---

## ReactiveState

### 概述

`ReactiveState` 是响应式状态系统，使用 Proxy 实现依赖追踪和自动更新通知。

### 创建

```typescript
function createReactiveState<T extends object>(initialState: T): T
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `initialState` | `T` | 是 | 初始状态对象 |

**返回值**：`T` - 响应式状态代理对象

**示例**：

```typescript
import { createReactiveState } from '@oh-arsenal/state';

const state = createReactiveState({
  count: 0,
  name: 'test'
});

// 访问属性（自动追踪依赖）
console.log(state.count); // 0

// 更新属性（自动通知订阅者）
state.count = 1;
console.log(state.count); // 1
```

### 方法

#### batchUpdate()

批量更新状态。

```typescript
batchUpdate(updates: Partial<T>): void
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `updates` | `Partial<T>` | 是 | 要更新的属性 |

**示例**：

```typescript
const state = createReactiveState({ count: 0, name: 'test' });

// 批量更新
state.batchUpdate({ count: 1, name: 'updated' });

console.log(state.count); // 1
console.log(state.name);  // 'updated'
```

---

## @UseStore

### 概述

`@UseStore` 装饰器用于在组件中注入 Store。

### 用法

```typescript
@UseStore storeName: string
property: Store<any>;
```

**示例**：

```typescript
import { UseStore } from '@oh-arsenal/state';

@Entry
@Component
struct CounterPage {
  @UseStore('counter')
  counterStore: Store<CounterState>;
  
  build() {
    Column {
      Text(`${this.counterStore.state.count}`)
      
      Button('+')
        .onClick(() => {
          this.counterStore.callAction('increment');
        })
      
      Text(`${this.counterStore.getGetter('doubleCount')}`)
    }
  }
}
```

---

## 完整示例

### 基础示例

```typescript
import { defineStore, UseStore } from '@oh-arsenal/state';

// 定义 Store
const counterStore = defineStore('counter', {
  state: () => ({
    count: 0,
    loading: false
  }),
  
  actions: {
    increment() {
      this.state.count++;
    },
    
    decrement() {
      this.state.count--;
    },
    
    async fetchCount() {
      this.state.loading = true;
      try {
        const newCount = await api.getCount();
        this.state.count = newCount;
      } finally {
        this.state.loading = false;
      }
    }
  },
  
  getters: {
    doubleCount() {
      return this.state.count * 2;
    },
    isPositive() {
      return this.state.count > 0;
    }
  }
});

// 在组件中使用
@Entry
@Component
struct CounterPage {
  @UseStore('counter')
  counterStore: Store<any>;
  
  build() {
    Column({ space: 20 }) {
      // 显示状态
      Text(`${this.counterStore.state.count}`)
        .fontSize(60)
      
      // 显示 loading 状态
      if (this.counterStore.state.loading) {
        LoadingProgress()
      }
      
      // 按钮控制
      Row({ space: 20 }) {
        Button('-')
          .onClick(() => {
            this.counterStore.callAction('decrement');
          })
        
        Button('+')
          .onClick(() => {
            this.counterStore.callAction('increment');
          })
      }
      
      // 使用 getter
      Text(`Double: ${this.counterStore.getGetter('doubleCount')}`)
      
      // 异步 action
      Button('Fetch')
        .onClick(async () => {
          await this.counterStore.callAction('fetchCount');
        })
    }
  }
}
```

### 订阅示例

```typescript
import { defineStore, UseStore } from '@oh-arsenal/state';

const todoStore = defineStore('todo', {
  state: () => ({
    items: [] as Todo[],
    filter: 'all' as 'all' | 'active' | 'completed'
  }),
  
  actions: {
    addItem(text: string) {
      this.state.items.push({
        id: Date.now().toString(),
        text,
        done: false
      });
    },
    
    toggleItem(id: string) {
      const item = this.state.items.find(t => t.id === id);
      if (item) {
        item.done = !item.done;
      }
    }
  },
  
  getters: {
    filteredItems() {
      switch (this.state.filter) {
        case 'active':
          return this.state.items.filter(i => !i.done);
        case 'completed':
          return this.state.items.filter(i => i.done);
        default:
          return this.state.items;
      }
    },
    activeCount() {
      return this.state.items.filter(i => !i.done).length;
    }
  }
});

@Entry
@Component
struct TodoList {
  @UseStore('todo')
  todoStore: Store<any>;
  
  aboutToAppear() {
    // 订阅状态变化
    this.todoStore.subscribe((state) => {
      console.log('Todo state changed:', state);
    });
    
    // 立即触发一次
    this.todoStore.subscribe((state) => {
      console.log('Initial state:', state);
    }, { immediate: true });
  }
  
  aboutToDisappear() {
    // 取消订阅（需要在 subscribe 时保存 unsubscribe 函数）
    // this.unsubscribe();
  }
  
  build() {
    Column {
      // 使用 getter
      ForEach(this.todoStore.getGetter('filteredItems'), (todo) => {
        TodoItem({ todo })
      })
      
      Text(`Remaining: ${this.todoStore.getGetter('activeCount')}`)
    }
  }
}
```

### 持久化示例

```typescript
import { defineStore, UseStore } from '@oh-arsenal/state';

const userStore = defineStore('user', {
  state: () => ({
    token: '',
    profile: null as UserProfile | null,
    settings: {
      theme: 'light',
      language: 'en'
    }
  }),
  
  actions: {
    setToken(token: string) {
      this.state.token = token;
    },
    
    updateSettings(settings: Partial<UserSettings>) {
      Object.assign(this.state.settings, settings);
    }
  },
  
  // 持久化配置
  persist: {
    adapter: 'preferences',
    key: 'user_store',
    strategy: 'lazy',
    pick: ['token', 'settings'],  // 只持久化部分字段
    version: 2,
    migrate: (state, fromVersion) => {
      if (fromVersion === 1) {
        state.settings.theme = 'light';
      }
      return state;
    }
  }
});

@Entry
@Component
struct SettingsPage {
  @UseStore('user')
  userStore: Store<any>;
  
  build() {
    Column {
      // 自动持久化（延迟 500ms）
      Toggle()
        .selected(this.userStore.state.settings.theme === 'dark')
        .onChange((isOn) => {
          this.userStore.callAction('updateSettings', {
            theme: isOn ? 'dark' : 'light'
          });
        })
      
      // 手动持久化
      Button('Save Now')
        .onClick(async () => {
          await this.userStore.persist();
        })
    }
  }
}
```

---

## 最佳实践

### 1. 合理划分 Store

```typescript
// ✅ 好的做法：按功能模块划分 Store
const userStore = defineStore('user', { ... });
const cartStore = defineStore('cart', { ... });
const orderStore = defineStore('order', { ... });

// ❌ 避免：一个巨大的 Store 包含所有状态
const appStore = defineStore('app', {
  state: () => ({
    user: {},
    cart: {},
    order: {},
    settings: {}
    // ... 太多状态
  })
});
```

### 2. 使用 getters 而非直接计算

```typescript
// ✅ 好的做法：使用 getter
const cartStore = defineStore('cart', {
  state: () => ({ items: [] }),
  getters: {
    totalPrice() {
      return this.state.items.reduce((sum, item) => sum + item.price, 0);
    }
  }
});

// ❌ 避免：在组件中直接计算
@Component
struct CartPage {
  build() {
    Text(`Total: ${this.cartStore.state.items.reduce(...)}`)
  }
}
```

### 3. 异步 action 使用 loading 状态

```typescript
// ✅ 好的做法：使用 loading 状态
const userStore = defineStore('user', {
  state: () => ({ loading: false }),
  actions: {
    async fetchUser() {
      this.state.loading = true;
      try {
        // ...
      } finally {
        this.state.loading = false;
      }
    }
  }
});

// ❌ 避免：没有 loading 状态
const userStore = defineStore('user', {
  actions: {
    async fetchUser() {
      // 没有 loading 状态，用户不知道正在加载
    }
  }
});
```

### 4. 及时取消订阅

```typescript
// ✅ 好的做法：保存 unsubscribe 函数并在销毁时调用
@Component
struct MyComponent {
  private unsubscribe: (() => void) | null = null;
  
  aboutToAppear() {
    this.unsubscribe = this.store.subscribe((state) => {
      // ...
    });
  }
  
  aboutToDisappear() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }
}

// ❌ 避免：不取消订阅（内存泄漏）
@Component
struct MyComponent {
  aboutToAppear() {
    this.store.subscribe((state) => {
      // ...
    });
    // 没有保存 unsubscribe 函数
  }
}
```

---

**文档版本**：v1.0  
**最后更新**：2026-12-25  
**维护者**：行者 <dickeryang@foxmail.com>