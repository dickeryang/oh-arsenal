# oh-state API 参考

> 状态管理模块完整 API 文档

---

## 目录

- [defineStore](#definestore)
- [Store](#store)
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
  persist?: PersistConfig;                           // 持久化配置
}
```

**字段说明**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `state` | `() => S` | 是 | 状态定义函数，返回初始状态 |
| `actions` | `Record<string, Function>` | 否 | Actions 方法（同步/异步） |
| `getters` | `Record<string, () => any>` | 否 | Getters 计算属性 |
| `persist` | `PersistConfig` | 否 | 持久化配置 |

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