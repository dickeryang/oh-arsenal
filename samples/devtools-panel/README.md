# DevTools 状态可视化面板示例

> 使用 OH-Arsenal DevTools 注册表构建的运行时状态监控面板

---

## 功能特性

- ✅ 四模块页签切换（状态/注入/事件/持久化）
- ✅ Store 状态实时展示（键值对 + actions/getters 标签）
- ✅ Container 统计（Provider 数/缓存命中率/解析次数）
- ✅ EventBus 统计（Channel 列表/监听器分布/发布计数）
- ✅ Persistor 统计（持久化次数/存储大小/策略）
- ✅ 手动刷新 + 自动刷新开关（1 秒间隔）
- ✅ 空状态引导（未注册模块时提示接入方式）

---

## 技术栈

- **状态可视化**：oh-devtools（快照注册表）
- **UI 框架**：ArkUI（ArkTS）
- **数据来源**：DevTools.snapshot() 聚合快照

---

## 接入步骤

### 1. 注册各模块到 DevTools

在应用入口（如 `EntryAbility.onCreate`）注册需要监控的模块：

```typescript
import { DevTools } from '@oh-arsenal/devtools';
import { Container } from '@oh-arsenal/inject';
import { defineStore } from '@oh-arsenal/state';
import { createEventBus } from '@oh-arsenal/bridge';
import { createPersistor } from '@oh-arsenal/persist';

// 注册 Container（oh-inject）
const container = new Container();
container.register('database', () => new Database(), 'singleton');
DevTools.registerContainer('main', container);

// 注册 Store（oh-state）
const counterStore = defineStore('counter', {
  state: () => ({ count: 0 }),
  actions: { increment() { this.state.count++ } }
});
DevTools.registerStore('counter', counterStore);

// 注册 EventBus（oh-bridge）
const eventBus = createEventBus();
DevTools.registerEventBus('global', eventBus);

// 注册 Persistor（oh-persist）
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'counter_store',
  strategy: 'lazy'
});
DevTools.registerPersistor('counter', persistor);
```

### 2. 引入面板组件

在调试页面引入 `DevToolsPanel`：

```typescript
import { DevToolsPanel } from './DevToolsPanel';

@Entry
@Component
struct DebugPage {
  build() {
    Column {
      DevToolsPanel()
    }
  }
}
```

### 3. 运行验证

1. 在 DevEco Studio 中编译运行
2. 进入调试页面查看面板
3. 操作应用触发状态变化，观察面板实时刷新
4. 打开「自动」开关验证 1 秒自动刷新

---

## 核心概念

### 快照注册表

DevTools 是全局单例注册表，各模块通过 `register*` 方法接入：

| 方法 | 模块 | 快照类型 |
|------|------|---------|
| `registerStore(name, store)` | oh-state | `StoreSnapshot[]` |
| `registerContainer(name, container)` | oh-inject | `ContainerSnapshot` |
| `registerEventBus(name, eventBus)` | oh-bridge | `EventBusSnapshot` |
| `registerPersistor(name, persistor)` | oh-persist | `PersistorSnapshot[]` |

### 聚合快照

`DevTools.snapshot()` 返回所有已注册模块的当前状态：

```typescript
const snap = DevTools.snapshot();
// snap.modules.state     → StoreSnapshot[]
// snap.modules.inject    → ContainerSnapshot
// snap.modules.bridge    → EventBusSnapshot
// snap.modules.persist   → PersistorSnapshot[]
// snap.registeredModules → ['inject', 'state', 'bridge', 'persist']
```

### 订阅机制

```typescript
const unsubscribe = DevTools.subscribe((snap) => {
  console.log('快照更新:', snap.timestamp);
});
// 注册/注销/自动刷新时触发；unsubscribe() 取消
```

---

## 最佳实践

### 1. 生产环境禁用 DevTools

```typescript
if (__DEV__) {
  DevTools.registerStore('counter', counterStore);
} else {
  DevTools.configure({ enabled: false });
}
```

### 2. 深拷贝保护

快照中的 `state` 已深拷贝，面板修改不会影响源状态：

```typescript
const snap = DevTools.snapshot();
snap.modules.state[0].state.count = 999; // 安全：不影响 counterStore
```

### 3. 自动刷新按需开启

自动刷新有性能开销，建议仅在调试时开启：

```typescript
DevTools.configure({ autoRefreshInterval: 0 }); // 默认：仅手动刷新
```

---

## 扩展方向

- 添加状态历史时间轴（undo/redo 可视化）
- 添加依赖图可视化（oh-inject 容器关系图）
- 添加事件流量热力图（oh-bridge 发布频率）
- 添加持久化大小趋势图（oh-persist 存储增长）
- 支持 Chrome DevTools 扩展协议（Remote Debugging）

---

**示例版本**：v1.0  
**最后更新**：2026-12-26  
**作者**：行者 <dickeryang@foxmail.com>