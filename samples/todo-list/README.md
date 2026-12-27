# 待办清单示例

> 使用 OH-Arsenal 状态管理、事件总线和持久化构建的待办清单应用

**难度**: ⭐⭐ 进阶 | **预计时间**: 20 分钟 | **涉及模块**: `oh-state` `oh-bridge` `oh-persist`

> 📚 示例系列：[计数器](/samples/counter) → [待办清单](/samples/todo-list)（本篇） → [电商首页](/samples/e-commerce)

**本示例新增知识点**：`@Subscribe` 装饰器跨组件事件通信、getters 筛选派生状态、`once` 订阅模式

---

## 效果预览

| 交互 | 响应 |
|------|------|
| 输入文本点「添加」 | 新待办插入列表顶部，事件总线广播 `todo:added` |
| 勾选复选框 | 完成态切换，删除线样式即时生效 |
| 点「全部/活跃/完成」 | getter 筛选派生列表，计数徽标同步更新 |
| 重启应用 | 列表与筛选状态自动恢复 |

---

## 功能特性

- ✅ 添加待办事项
- ✅ 标记完成/未完成
- ✅ 删除待办事项
- ✅ 筛选（全部/活跃/已完成）
- ✅ 状态持久化
- ✅ 跨组件事件通信

---

## 技术栈

- **状态管理**：oh-state
- **事件总线**：oh-bridge
- **持久化**：oh-persist
- **UI 框架**：ArkUI（ArkTS）

---

## 代码实现

### 1. 定义 Store

完整实现见 [`store.ts`](./store.ts) 与 [`index.ets`](./index.ets)。

### 1. 定义事件总线与 Store

类型化 Channel 由 `eventBus.channel<TEvents>('todo')` 创建；Store 的 actions 直接调用 `todoChannel.publish(...)` 发布事件，不需要 `this.publishEvent` / `this.eventBus` 等非真实 API。

```typescript
import { defineStore } from '../../oh-state/src';
import { createEventBus } from '../../oh-bridge/src';
import { createPersistor } from '../../oh-persist/src';
import { DevTools } from '../../oh-devtools/src';

export interface Todo {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;
}

export type TodoFilter = 'all' | 'active' | 'completed';

export interface TodoState extends Record<string, unknown> {
  items: Todo[];
  filter: TodoFilter;
  loading: boolean;
}

export interface TodoEvents extends Record<string, Record<string, any>> {
  'todo:added': { todo: Todo };
  'todo:toggled': { todo: Todo };
  'todo:removed': { id: string };
}

export const eventBus = createEventBus();
export const todoChannel = eventBus.channel<TodoEvents>('todo');

export const todoPersistor = createPersistor({
  adapter: 'preferences',
  key: 'todo_store',
  strategy: 'lazy',
  delay: 500,
  version: 1,
});

export const todoStore = defineStore<TodoState>('todo', {
  state: () => ({ items: [], filter: 'all' as TodoFilter, loading: false }),
  actions: {
    addItem(text: string) {
      const trimmed = text.trim();
      if (!trimmed) { return; }
      const todo: Todo = { id: `todo_${Date.now()}`, text: trimmed, done: false, createdAt: Date.now() };
      this.state.items.unshift(todo);
      todoChannel.publish('todo:added', { todo });
      void this.persist();
    },
    toggleItem(id: string) {
      const todo = this.state.items.find((item) => item.id === id);
      if (!todo) { return; }
      todo.done = !todo.done;
      todoChannel.publish('todo:toggled', { todo });
      void this.persist();
    },
    removeItem(id: string) {
      const index = this.state.items.findIndex((item) => item.id === id);
      if (index === -1) { return; }
      this.state.items.splice(index, 1);
      todoChannel.publish('todo:removed', { id });
      void this.persist();
    },
    setFilter(filter: TodoFilter) {
      this.state.filter = filter;
      void this.persist();
    },
    clearCompleted() {
      const remaining = this.state.items.filter((item) => !item.done);
      this.state.items.forEach((item) => {
        if (item.done) { todoChannel.publish('todo:removed', { id: item.id }); }
      });
      this.state.items = remaining;
      void this.persist();
    },
    async loadPersisted() {
      this.state.loading = true;
      try { await this.load(); } finally { this.state.loading = false; }
    },
  },
  getters: {
    filteredItems(): Todo[] {
      switch (this.state.filter) {
        case 'active': return this.state.items.filter((item) => !item.done);
        case 'completed': return this.state.items.filter((item) => item.done);
        default: return this.state.items.slice();
      }
    },
    activeCount(): number { return this.state.items.filter((item) => !item.done).length; },
    completedCount(): number { return this.state.items.filter((item) => item.done).length; },
    totalCount(): number { return this.state.items.length; },
  },
  persist: {
    adapter: 'preferences',
    key: 'todo_store',
    strategy: 'lazy',
    delay: 500,
    version: 1,
    persistor: (cfg) => createPersistor(cfg),
  },
  history: { maxSize: 50 },
});

DevTools.registerStore('todo', todoStore);
DevTools.registerEventBus('todo', eventBus);
DevTools.registerPersistor('todo', todoPersistor);
```

### 2. 创建组件

页面通过 `todoStore.subscribe` 同步 `@State`，通过 `@Subscribe(todoChannel, 'todo:added')` 等装饰器响应事件：

```typescript
import { Subscribe } from '../../oh-bridge/src';
import { todoStore, todoChannel, type Todo } from './store';

@Entry
@Component
struct TodoListPage {
  @State items: Todo[] = [];
  @State filter: string = 'all';
  @State lastEvent: string = '';
  private unsubscribe: (() => void) | null = null;

  aboutToAppear(): void {
    this.unsubscribe = todoStore.subscribe((state) => {
      this.items = todoStore.getGetter('filteredItems') as Todo[];
      this.filter = state.filter;
    }, { immediate: true });
    void todoStore.callAction('loadPersisted');
  }

  aboutToDisappear(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  @Subscribe(todoChannel, 'todo:added')
  onTodoAdded(event: { todo: Todo }) {
    this.lastEvent = `已添加: ${event.todo.text}`;
  }

  build() {
    // TextInput + Button('添加') 调用 todoStore.callAction('addItem', ...)
    // 筛选按钮调用 todoStore.callAction('setFilter', 'all' | 'active' | 'completed')
    // 列表项调用 toggleItem / removeItem，底部按钮调用 clearCompleted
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
hdc shell aa start -a EntryAbility -b com.example.todolist
```

### Node 环境验证示例逻辑

```bash
node node_modules/typescript/bin/tsc -p samples/tsconfig.json
node .demo-dist/samples/verify-demos.js
```

---

## 核心概念

### 状态管理

- **state**：定义待办清单状态（items、filter、loading）
- **actions**：定义修改状态的方法（addItem/toggleItem/removeItem）
- **getters**：定义计算属性（filteredItems、activeCount）

### 事件总线

- **Channel 隔离**：使用 todo channel 隔离事件
- **事件发布**：添加/切换/删除时发布事件
- **事件订阅**：使用 @Subscribe 装饰器自动管理生命周期

### 持久化策略

- **lazy 策略**：延迟 500ms 持久化，合并多次更新
- **preferences 适配器**：使用系统 preferences 存储

---

## 最佳实践

### 1. 使用 getter 计算派生状态

```typescript
getters: {
  filteredItems() {
    switch (this.state.filter) {
      case 'active':
        return this.state.items.filter(i => !i.done);
      // ...
    }
  }
}
```

### 2. 使用事件总线跨组件通信

```typescript
@Subscribe(todoChannel, 'todo:added')
onTodoAdded(event: { todo: Todo }) {
  console.log('Todo added:', event.todo.text);
}
```

### 3. 及时持久化状态

```typescript
actions: {
  addItem(text: string) {
    // ...
    void this.persist();
  }
}
```

> 更新持久化状态后若要重新加载，应通过 `todoStore.callAction('loadPersisted')`；
> `Store` 的 actions 中只能调用 Store 自带方法，自定义方法不会被绑定到 `this`。

---

## 扩展方向

- 添加优先级功能
- 添加截止日期
- 添加分类标签
- 支持拖拽排序
- 添加搜索功能

---

**示例版本**：v1.0  
**最后更新**：2026-12-25  
**作者**：行者 <dickeryang@foxmail.com>