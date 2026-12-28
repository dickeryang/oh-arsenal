# 计数器示例

> 使用 OH-Arsenal 状态管理和持久化构建的计数器应用

**难度**: ⭐ 入门 | **预计时间**: 10 分钟 | **涉及模块**: `oh-state` `oh-persist`

> 📚 示例系列：[计数器](/samples/counter)（本篇） → [待办清单](/samples/todo-list) → [电商首页](/samples/e-commerce)

---

## 效果预览

| 交互 | 响应 |
|------|------|
| 点击 `+` / `-` | 计数即时更新，颜色随正负变化（蓝/红/黑） |
| 点击 `0` | 重置为 0 |
| 重启应用 | 自动恢复上次计数（持久化生效） |

---

## 功能特性

- ✅ 计数器增加/减少/重置
- ✅ 状态持久化（延迟策略）
- ✅ 实时显示计数
- ✅ 响应式更新

---

## 技术栈

- **状态管理**：oh-state
- **持久化**：oh-persist
- **UI 框架**：ArkUI（ArkTS）

---

## 代码实现

### 1. 定义 Store

完整实现见 [`store.ts`](./store.ts) 与 [`index.ets`](./index.ets)。

```typescript
import { defineStore } from '../../oh-state/src';
import { createPersistor } from '../../oh-persist/src';
import { DevTools } from '../../oh-devtools/src';

export interface CounterState extends Record<string, unknown> {
  count: number;
}

export const counterPersistor = createPersistor({
  adapter: 'preferences',
  key: 'counter_store',
  strategy: 'lazy',
  delay: 500,
  version: 1,
});

export const counterStore = defineStore<CounterState>('counter', {
  state: () => ({ count: 0 }),
  actions: {
    increment() { this.state.count++; },
    decrement() { this.state.count--; },
    reset() { this.state.count = 0; },
    async loadPersisted() { await this.load(); },
  },
  getters: {
    isPositive() { return this.state.count > 0; },
    isNegative() { return this.state.count < 0; },
    double() { return this.state.count * 2; },
  },
  persist: {
    adapter: 'preferences',
    key: 'counter_store',
    strategy: 'lazy',
    delay: 500,
    version: 1,
    persistor: () => counterPersistor,
  },
  history: { maxSize: 50 },
});

DevTools.registerStore('counter', counterStore);
DevTools.registerPersistor('counter', counterPersistor);
```

> `PersistConfig.persistor` 是注入真实持久化器的关键；未注入时 `store.persist()` 仅输出日志。
> `strategy: 'lazy'` 会在状态变更后自动合并并延迟持久化，无需在每个 action 中手动调用 `this.persist()`。
> actions/getters 中通过 `this.state` 访问状态；当前源码没有导出 `@UseStore` 装饰器。

### 2. 创建组件

通过 `store.subscribe(..., { immediate: true })` 将状态同步到 `@State`，并在组件销毁时取消订阅：

```typescript
import { counterStore } from './store';
import { DevToolsPanel } from '../devtools-panel/DevToolsPanel';

@Entry
@Component
struct CounterPage {
  @State count: number = 0;
  @State showDevTools: boolean = false;
  private unsubscribe: (() => void) | null = null;

  aboutToAppear(): void {
    this.unsubscribe = counterStore.subscribe((state) => {
      this.count = state.count;
    }, { immediate: true });
    void counterStore.callAction('loadPersisted');
  }

  aboutToDisappear(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  build() {
    // 按钮分别调用 counterStore.callAction('increment' / 'decrement' / 'reset')
    // 撤销/重做调用 counterStore.undo() / counterStore.redo()
    // 调试面板通过 this.showDevTools 条件渲染 DevToolsPanel()
  }
}
```

---

## 运行示例

### 在 DevEco Studio 中运行

1. 打开 DevEco Studio
2. 导入项目
3. 连接设备或启动模拟器
4. 点击 Run 按钮

### 命令行运行

```bash
# 编译
hvigorw assembleHap

# 安装到设备
hdc install build/default/outputs/default/entry-default.hap

# 启动应用
hdc shell aa start -a EntryAbility -b com.example.counter
```

### Node 环境验证示例逻辑

无需 DevEco Studio / 模拟器即可运行三个示例的完整逻辑验证：

```bash
node node_modules/typescript/bin/tsc -p samples/tsconfig.json
node .demo-dist/samples/verify-demos.js
```

---

## 核心概念

### 状态管理

- **state**：定义计数器状态（count）
- **actions**：定义修改状态的方法（increment/decrement/reset）
- **持久化**：自动保存状态到 preferences

### 持久化策略

- **lazy 策略**：延迟 500ms 持久化，合并多次更新
- **preferences 适配器**：使用系统 preferences 存储

### 响应式更新

- **Proxy 代理**：自动追踪状态变化
- **批量更新**：合并多次更新，减少重渲染

---

## 最佳实践

### 1. 及时加载持久化状态并释放订阅

```typescript
aboutToAppear(): void {
  this.unsubscribe = counterStore.subscribe((state) => {
    this.count = state.count;
  }, { immediate: true });
  void counterStore.callAction('loadPersisted');
}

aboutToDisappear(): void {
  this.unsubscribe?.();
}
```

### 2. 使用延迟持久化并注入 persistor

```typescript
persist: {
  adapter: 'preferences',
  key: 'counter_store',
  strategy: 'lazy',
  delay: 500,
  version: 1,
  persistor: (cfg) => createPersistor(cfg),
}
```

### 3. 响应式 UI

```typescript
Text(`${this.count}`)
  .fontColor(this.count > 0 ? '#007DFF' : '#182431')
```

---

## 扩展方向

- 添加历史记录功能
- 支持多个计数器
- 添加动画效果
- 支持主题切换

---

**示例版本**：v1.0  
**最后更新**：2026-12-25  
**作者**：行者 <dickeryang@foxmail.com>