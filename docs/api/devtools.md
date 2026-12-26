# oh-devtools API 参考

> 开发者工具模块完整 API 文档 — 状态可视化与运行时诊断

---

## 目录

- [DevTools](#devtools)
- [快照类型](#快照类型)
- [模块注册](#模块注册)（含 registerProfiler）
- [订阅机制](#订阅机制)
- [完整示例](#完整示例)
- [最佳实践](#最佳实践)

---

## DevTools

### 概述

`DevTools` 是全局单例注册表，聚合四模块（inject/state/bridge/persist）的运行时状态，供 DevTools 面板消费。

### 全局实例

```typescript
import { DevTools } from '@oh-arsenal/devtools';

// 全局单例，四模块共享
DevTools.registerStore('counter', counterStore);
const snap = DevTools.snapshot();
```

### 构造（高级用法）

```typescript
import { DevToolsImpl } from '@oh-arsenal/devtools';

// 测试/多实例场景：创建独立实例
const devtools = new DevToolsImpl({
  enabled: true,
  autoRefreshInterval: 1000,
  maxHistory: 20,
});
```

**配置参数**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | `boolean` | `true` | 是否启用（生产环境应设为 `false`） |
| `autoRefreshInterval` | `number` | `0` | 自动刷新间隔（毫秒，0 表示仅手动） |
| `maxHistory` | `number` | `20` | 最大快照历史数 |

---

## 模块注册

### registerStore()（oh-state）

```typescript
registerStore(name: string, store: StoreLike): void
unregisterStore(name: string): void
```

**参数**：

| 参数 | 类型 | 说明 |
|------|------|------|
| `name` | `string` | Store 名称（与 defineStore 的 name 一致） |
| `store` | `StoreLike` | StoreImpl 实例 |

**StoreLike 接口**（鸭子类型）：

```typescript
interface StoreLike {
  state: Record<string, unknown>;
  getActions?(): string[];
  getGetters?(): string[];
  getSubscriberCount?(): number;
  subscribe?(callback: () => void): () => void;
}
```

**示例**：

```typescript
import { defineStore } from '@oh-arsenal/state';
import { DevTools } from '@oh-arsenal/devtools';

const counterStore = defineStore('counter', {
  state: () => ({ count: 0 }),
  actions: { increment() { this.state.count++ } },
});

DevTools.registerStore('counter', counterStore);
```

### registerContainer()（oh-inject）

```typescript
registerContainer(name: string, container: ContainerLike): void
unregisterContainer(name: string): void
```

**ContainerLike 接口**：

```typescript
interface ContainerLike {
  getStats(): {
    providerCount: number;
    instanceCount: number;
    resolveCount: number;
    cacheHitRate: number;
  };
  getProviderNames?(): string[];
}
```

**示例**：

```typescript
import { Container } from '@oh-arsenal/inject';
import { DevTools } from '@oh-arsenal/devtools';

const container = new Container();
container.register('database', () => new Database(), 'singleton');

DevTools.registerContainer('main', container);
```

### registerEventBus()（oh-bridge）

```typescript
registerEventBus(name: string, eventBus: EventBusLike): void
unregisterEventBus(name: string): void
```

**EventBusLike 接口**：

```typescript
interface EventBusLike {
  getStats(): {
    channelCount: number;
    publishCount: number;
    subscribeCount: number;
    unsubscribeCount: number;
    avgDuration: number;
  };
  getChannelNames?(): string[];
  getChannel?(name: string): ChannelLike | undefined;
}
```

**示例**：

```typescript
import { createEventBus } from '@oh-arsenal/bridge';
import { DevTools } from '@oh-arsenal/devtools';

const eventBus = createEventBus();
DevTools.registerEventBus('global', eventBus);
```

### registerPersistor()（oh-persist）

```typescript
registerPersistor(name: string, persistor: PersistorLike): void
unregisterPersistor(name: string): void
```

**PersistorLike 接口**：

```typescript
interface PersistorLike {
  getStats(): {
    persistCount: number;
    loadCount: number;
    clearCount: number;
    avgPersistDuration: number;
    avgLoadDuration: number;
    storageSize: number;
  };
  getConfig?(): { key?: string; adapter?: string; strategy?: string };
}
```

**示例**：

```typescript
import { createPersistor } from '@oh-arsenal/persist';
import { DevTools } from '@oh-arsenal/devtools';

const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  strategy: 'lazy',
});

DevTools.registerPersistor('user', persistor);
```

### registerProfiler()（oh-core Profiler）

注册 Profiler 数据源到 DevTools。注入后 `snapshot()` 自动拉取性能分析数据（`modules.profiler`）。

```typescript
registerProfiler(profiler: ProfilerDataSource): void
unregisterProfiler(): void
```

**ProfilerDataSource 接口**（鸭子类型，避免循环依赖 oh-core）：

```typescript
interface ProfilerDataSource {
  isEnabled(): boolean;
  snapshot(): {
    stats: Array<{ operation, module, count, avgDuration, minDuration, maxDuration,
                  p95Duration, p99Duration, exceededCount, lastTimestamp }>;
    alerts: Array<{ operation, module, duration, threshold, excessRatio, timestamp, handled }>;
    totalRecords: number;
    enabled: boolean;
    timestamp: number;
  };
}
```

**示例**：

```typescript
import { Profiler } from '@oh-arsenal/core';
import { DevTools } from '@oh-arsenal/devtools';

// 注入全局 Profiler 单例
DevTools.registerProfiler(Profiler);

// snapshot() 自动包含性能数据
const snap = DevTools.snapshot();
console.log(snap.modules.profiler);
// {
//   stats: [{ operation: 'resolve:database', avgDuration: 1.2, p95Duration: 2.5, ... }],
//   alerts: [{ operation: 'slow:op', duration: 15, threshold: 5, excessRatio: 3, ... }],
//   totalRecords: 42,
//   enabled: true,
// }
```

**行为说明**：
- Profiler 未注册或 `isEnabled()=false` 时，`modules.profiler` 为 `undefined`
- `profiler.snapshot()` 抛错静默，不影响其他模块快照
- DevTools 禁用时 `registerProfiler` 不生效
- `dispose()` 清理 profiler 引用

---

## 快照类型

### snapshot()

生成当前聚合快照（所有已注册模块）。

```typescript
snapshot(): DevToolsSnapshot
```

**返回值**：`DevToolsSnapshot`

```typescript
interface DevToolsSnapshot {
  modules: {
    inject?: ContainerSnapshot;
    state?: StoreSnapshot[];
    bridge?: EventBusSnapshot;
    persist?: PersistorSnapshot[];
  };
  timestamp: number;              // 快照生成时间戳
  registeredModules: DevToolsModule[]; // 已注册模块列表
}
```

### StoreSnapshot

```typescript
interface StoreSnapshot {
  name: string;                    // Store 名称
  state: Record<string, unknown>; // 当前状态（深拷贝）
  actions: string[];               // 可用 actions
  getters: string[];               // 可用 getters
  subscriberCount: number;         // 订阅者数量
  timestamp: number;
}
```

### ContainerSnapshot

```typescript
interface ContainerSnapshot {
  providerCount: number;    // 已注册 Provider 数量
  instanceCount: number;    // 缓存实例数量
  resolveCount: number;     // 总解析次数
  cacheHitRate: number;     // 缓存命中率
  providerNames: string[];  // Provider 名称列表
  timestamp: number;
}
```

### EventBusSnapshot

```typescript
interface EventBusSnapshot {
  channelCount: number;     // Channel 数量
  publishCount: number;     // 总发布次数
  subscribeCount: number;   // 总订阅次数
  unsubscribeCount: number; // 总取消订阅次数
  avgDuration: number;     // 平均处理耗时（毫秒）
  channels: ChannelSnapshot[];
  timestamp: number;
}

interface ChannelSnapshot {
  name: string;                    // Channel 名称
  listenerCount: number;            // 监听器总数
  eventNames: string[];             // 事件名称列表
  listenersByEvent: Record<string, number>; // 每事件监听器数
  timestamp: number;
}
```

### PersistorSnapshot

```typescript
interface PersistorSnapshot {
  key: string;               // 存储键名
  adapter: string;            // 适配器类型
  strategy: string;          // 持久化策略
  persistCount: number;     // 总持久化次数
  loadCount: number;         // 总加载次数
  clearCount: number;        // 总清除次数
  avgPersistDuration: number; // 平均持久化耗时
  avgLoadDuration: number;   // 平均加载耗时
  storageSize: number;        // 存储大小（字节）
  timestamp: number;
}
```

### 历史管理

```typescript
getHistory(): ReadonlyArray<DevToolsSnapshot>  // 快照历史（最新在后）
clearHistory(): void                           // 清空历史
```

---

## 订阅机制

### subscribe()

订阅快照变化（注册/注销/手动刷新时触发）。

```typescript
subscribe(listener: SnapshotListener): () => void
```

**参数**：

| 参数 | 类型 | 说明 |
|------|------|------|
| `listener` | `(snapshot: DevToolsSnapshot) => void` | 快照回调 |

**返回值**：`() => void` — 取消订阅函数

**示例**：

```typescript
const unsubscribe = DevTools.subscribe((snap) => {
  console.log('快照更新:', snap.timestamp);
  console.log('已注册模块:', snap.registeredModules);
});

// 取消订阅
unsubscribe();
```

**行为说明**：
- `subscribe()` 立即触发一次（发送当前快照），带错误保护
- 注册/注销模块时自动触发所有监听器
- 监听器抛错静默，不中断其他监听器

### configure()

更新配置。

```typescript
configure(config: Partial<DevToolsConfig>): void
```

**示例**：

```typescript
// 启用自动刷新（1 秒间隔）
DevTools.configure({ autoRefreshInterval: 1000 });

// 停止自动刷新
DevTools.configure({ autoRefreshInterval: 0 });

// 调整历史上限
DevTools.configure({ maxHistory: 50 });
```

### dispose() / isEnabled()

```typescript
dispose(): void      // 注销所有注册、停止自动刷新、清空历史
isEnabled(): boolean // 是否已启用
```

**示例**：

```typescript
// 应用退出时销毁
DevTools.dispose();

// dispose 后 snapshot() 仍可调用（返回空快照），但不再记录历史
```

---

## 完整示例

### 四模块完整接入

```typescript
import { Container } from '@oh-arsenal/inject';
import { defineStore } from '@oh-arsenal/state';
import { createEventBus } from '@oh-arsenal/bridge';
import { createPersistor } from '@oh-arsenal/persist';
import { DevTools } from '@oh-arsenal/devtools';

// 1. 创建各模块实例
const container = new Container();
container.register('database', () => new Database(), 'singleton');

const counterStore = defineStore('counter', {
  state: () => ({ count: 0 }),
  actions: { increment() { this.state.count++ } },
});

const eventBus = createEventBus();
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'counter_store',
  strategy: 'lazy',
});

// 2. 注册到 DevTools
DevTools.registerContainer('main', container);
DevTools.registerStore('counter', counterStore);
DevTools.registerEventBus('global', eventBus);
DevTools.registerPersistor('counter', persistor);

// 3. 订阅快照变化（面板刷新）
DevTools.subscribe((snap) => {
  // DevToolsPanel 组件消费此快照
  updatePanel(snap);
});

// 4. 获取快照
const snap = DevTools.snapshot();
console.log(snap.registeredModules); // ['inject', 'state', 'bridge', 'persist']
console.log(snap.modules.state);     // StoreSnapshot[]
```

### DevTools 面板组件消费

```typescript
// samples/devtools-panel/DevToolsPanel.ets 核心逻辑
aboutToAppear(): void {
  this.refresh();
  DevTools.subscribe(() => this.refresh());
}

refresh(): void {
  this.snapshot = DevTools.snapshot();
  // 按 activeTab 渲染对应模块数据
}
```

### 测试环境多实例

```typescript
import { DevToolsImpl } from '@oh-arsenal/devtools';

// 每个测试用例独立实例，避免状态污染
describe('my feature', () => {
  let devtools: DevToolsImpl;

  beforeEach(() => {
    devtools = new DevToolsImpl({ enabled: true });
  });

  afterEach(() => {
    devtools.dispose();
  });

  it('should track store state', () => {
    devtools.registerStore('test', mockStore);
    const snap = devtools.snapshot();
    expect(snap.modules.state).toHaveLength(1);
  });
});
```

---

## 最佳实践

### 1. 生产环境禁用

```typescript
if (__DEV__) {
  DevTools.registerStore('counter', counterStore);
} else {
  DevTools.configure({ enabled: false });
}
```

### 2. 深拷贝保护

快照中的 `state` 已深拷贝，面板修改不影响源状态：

```typescript
const snap = DevTools.snapshot();
snap.modules.state[0].state.count = 999; // 安全：不影响 counterStore
```

### 3. 自动刷新按需开启

自动刷新有性能开销，建议仅在调试时开启：

```typescript
DevTools.configure({ autoRefreshInterval: 0 }); // 默认：仅手动刷新
```

### 4. 及时注销

模块销毁时注销，避免快照残留：

```typescript
aboutToDisappear(): void {
  DevTools.unregisterStore('counter');
}
```

### 5. 测试用独立实例

```typescript
// ✅ 好的做法：测试用 DevToolsImpl 独立实例
const devtools = new DevToolsImpl();

// ❌ 避免：测试污染全局单例
DevTools.registerStore('test', mockStore); // 影响其他测试
```

---

**文档版本**：v1.0  
**最后更新**：2026-12-26  
**维护者**：行者 <dickeryang@foxmail.com>