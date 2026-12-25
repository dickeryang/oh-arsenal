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

```typescript
import { defineStore } from '../../oh-state/src';
import { createPersistor } from '../../oh-persist/src';

// 创建持久化器
const counterPersistor = createPersistor({
  adapter: 'preferences',
  key: 'counter_store',
  strategy: 'lazy',
  delay: 500
});

// 定义计数器 Store
export const counterStore = defineStore('counter', {
  state: () => ({
    count: 0
  }),
  
  actions: {
    increment() {
      this.state.count++;
      this.persist();
    },
    
    decrement() {
      this.state.count--;
      this.persist();
    },
    
    reset() {
      this.state.count = 0;
      this.persist();
    },
    
    async persist() {
      await counterPersistor.persist(this.state);
    }
  }
});
```

### 2. 创建组件

```typescript
import { UseStore } from '../../oh-state/src';
import { counterStore } from './store';

@Entry
@Component
struct CounterApp {
  @UseStore('counter')
  counterStore: Store<any>;
  
  aboutToAppear() {
    // 加载持久化状态
    this.loadPersistedState();
  }
  
  async loadPersistedState() {
    const state = await counterPersistor.load();
    if (state) {
      this.counterStore.state.count = state.count;
    }
  }
  
  build() {
    Column({ space: 20 }) {
      // 显示计数
      Text(`${this.counterStore.state.count}`)
        .fontSize(60)
        .fontWeight(FontWeight.Bold)
        .fontColor(this.counterStore.state.count > 0 ? '#007DFF' : 
                   this.counterStore.state.count < 0 ? '#FA2A2D' : '#182431')
      
      // 控制按钮
      Row({ space: 20 }) {
        Button('-')
          .fontSize(30)
          .width(60)
          .height(60)
          .onClick(() => {
            this.counterStore.callAction('decrement');
          })
        
        Button('0')
          .fontSize(20)
          .width(60)
          .height(60)
          .backgroundColor('#E5E5E5')
          .fontColor('#182431')
          .onClick(() => {
            this.counterStore.callAction('reset');
          })
        
        Button('+')
          .fontSize(30)
          .width(60)
          .height(60)
          .onClick(() => {
            this.counterStore.callAction('increment');
          })
      }
      
      // 说明文本
      Text('使用 OH-Arsenal 状态管理和持久化')
        .fontSize(14)
        .fontColor('#999999')
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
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
hdc shell aa start -a EntryAbility -b com.example.counter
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

### 1. 及时加载持久化状态

```typescript
aboutToAppear() {
  this.loadPersistedState();
}
```

### 2. 使用延迟持久化

```typescript
const counterPersistor = createPersistor({
  strategy: 'lazy',
  delay: 500
});
```

### 3. 响应式 UI

```typescript
Text(`${this.counterStore.state.count}`)
  .fontColor(this.counterStore.state.count > 0 ? '#007DFF' : '#182431')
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