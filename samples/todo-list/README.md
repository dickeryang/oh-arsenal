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

```typescript
import { defineStore } from '../../oh-state/src';
import { createPersistor } from '../../oh-persist/src';

// 定义待办事项类型
export interface Todo {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;
}

// 创建持久化器
const todoPersistor = createPersistor({
  adapter: 'preferences',
  key: 'todo_store',
  strategy: 'lazy',
  delay: 500,
  version: 1
});

// 定义待办清单 Store
export const todoStore = defineStore('todo', {
  state: () => ({
    items: [] as Todo[],
    filter: 'all' as 'all' | 'active' | 'completed',
    loading: false
  }),
  
  actions: {
    addItem(text: string) {
      const todo: Todo = {
        id: Date.now().toString(),
        text,
        done: false,
        createdAt: Date.now()
      };
      this.state.items.push(todo);
      this.persist();
      
      // 发布事件
      this.publishEvent('todo:added', { todo });
    },
    
    toggleItem(id: string) {
      const todo = this.state.items.find(t => t.id === id);
      if (todo) {
        todo.done = !todo.done;
        this.persist();
        
        // 发布事件
        this.publishEvent('todo:toggled', { todo });
      }
    },
    
    removeItem(id: string) {
      const index = this.state.items.findIndex(t => t.id === id);
      if (index !== -1) {
        this.state.items.splice(index, 1);
        this.persist();
        
        // 发布事件
        this.publishEvent('todo:removed', { id });
      }
    },
    
    setFilter(filter: 'all' | 'active' | 'completed') {
      this.state.filter = filter;
    },
    
    async persist() {
      await todoPersistor.persist(this.state);
    },
    
    publishEvent(eventName: string, payload: any) {
      // 使用事件总线发布事件
      if (this.eventBus) {
        this.eventBus.channel('todo').publish(eventName, payload);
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
    },
    completedCount() {
      return this.state.items.filter(i => i.done).length;
    }
  }
});
```

### 2. 创建事件总线

```typescript
import { createEventBus } from '../../oh-bridge/src';

// 创建事件总线
export const eventBus = createEventBus();

// 创建 todo channel
export const todoChannel = eventBus.channel('todo');
```

### 3. 创建组件

```typescript
import { UseStore } from '../../oh-state/src';
import { Subscribe } from '../../oh-bridge/src';
import { todoStore, todoChannel, Todo } from './store';

@Entry
@Component
struct TodoListApp {
  @UseStore('todo')
  todoStore: Store<any>;
  
  @State
  newTodoText: string = '';
  
  aboutToAppear() {
    // 加载持久化状态
    this.loadPersistedState();
  }
  
  async loadPersistedState() {
    const state = await todoPersistor.load();
    if (state) {
      this.todoStore.state.items = state.items;
      this.todoStore.state.filter = state.filter;
    }
  }
  
  // 订阅事件
  @Subscribe(todoChannel, 'todo:added')
  onTodoAdded(event: { todo: Todo }) {
    console.log('Todo added:', event.todo.text);
  }
  
  @Subscribe(todoChannel, 'todo:toggled')
  onTodoToggled(event: { todo: Todo }) {
    console.log('Todo toggled:', event.todo.done);
  }
  
  build() {
    Column({ space: 20 }) {
      // 标题
      Text('待办清单')
        .fontSize(24)
        .fontWeight(FontWeight.Bold)
      
      // 统计信息
      Row({ space: 20 }) {
        Text(`总计: ${this.todoStore.state.items.length}`)
        Text(`活跃: ${this.todoStore.getGetter('activeCount')}`)
        Text(`完成: ${this.todoStore.getGetter('completedCount')}`)
      }
      .fontSize(14)
      .fontColor('#666666')
      
      // 输入框
      Row({ space: 10 }) {
        TextInput({
          placeholder: '输入待办事项...',
          text: this.newTodoText
        })
          .layoutWeight(1)
          .onChange((value) => {
            this.newTodoText = value;
          })
        
        Button('添加')
          .onClick(() => {
            if (this.newTodoText.trim()) {
              this.todoStore.callAction('addItem', this.newTodoText.trim());
              this.newTodoText = '';
            }
          })
      }
      
      // 筛选按钮
      Row({ space: 10 }) {
        Button('全部')
          .backgroundColor(this.todoStore.state.filter === 'all' ? '#007DFF' : '#E5E5E5')
          .fontColor(this.todoStore.state.filter === 'all' ? '#FFFFFF' : '#182431')
          .onClick(() => {
            this.todoStore.callAction('setFilter', 'all');
          })
        
        Button('活跃')
          .backgroundColor(this.todoStore.state.filter === 'active' ? '#007DFF' : '#E5E5E5')
          .fontColor(this.todoStore.state.filter === 'active' ? '#FFFFFF' : '#182431')
          .onClick(() => {
            this.todoStore.callAction('setFilter', 'active');
          })
        
        Button('完成')
          .backgroundColor(this.todoStore.state.filter === 'completed' ? '#007DFF' : '#E5E5E5')
          .fontColor(this.todoStore.state.filter === 'completed' ? '#FFFFFF' : '#182431')
          .onClick(() => {
            this.todoStore.callAction('setFilter', 'completed');
          })
      }
      
      // 待办列表
      List({ space: 10 }) {
        ForEach(this.todoStore.getGetter('filteredItems'), (todo: Todo) => {
          ListItem() {
            Row({ space: 10 }) {
              // 复选框
              Checkbox()
                .select(todo.done)
                .onChange((checked) => {
                  this.todoStore.callAction('toggleItem', todo.id);
                })
              
              // 文本
              Text(todo.text)
                .fontSize(16)
                .fontColor(todo.done ? '#999999' : '#182431')
                .decoration({
                  type: TextDecorationType.LineThrough,
                  color: '#999999'
                })
                .layoutWeight(1)
              
              // 删除按钮
              Button('删除')
                .fontSize(12)
                .backgroundColor('#FA2A2D')
                .onClick(() => {
                  this.todoStore.callAction('removeItem', todo.id);
                })
            }
            .padding(10)
            .backgroundColor('#F5F5F5')
            .borderRadius(8)
          }
        }
      }
      .layoutWeight(1)
      .width('100%')
    }
    .width('100%')
    .height('100%')
    .padding(20)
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
    this.persist();
  }
}
```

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