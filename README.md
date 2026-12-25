# OH-Arsenal

> ArkTS 高性能响应式状态管理与依赖注入框架 — 填补 OpenHarmony 生态空白

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![OpenHarmony](https://img.shields.io/badge/OpenHarmony-API%2012%2B-green.svg)](https://docs.openharmony.cn/)
[![ArkTS](https://img.shields.io/badge/ArkTS-1.2%2B-orange.svg)](https://developer.harmonyos.com/)

---

## 📖 项目简介

OH-Arsenal 是专为 OpenHarmony/ArkTS 生态设计的**应用级基础库套件**，提供：

- 🔧 **依赖注入**（oh-inject）— 编译期注解 + 运行期容器，零反射开销
- 📊 **状态管理**（oh-state）— 响应式状态，精准更新，类 Redux/MobX
- 📡 **事件总线**（oh-bridge）— 类型安全，生命周期感知，模块隔离
- 💾 **状态持久化**（oh-persist）— 透明持久化，增量序列化，版本迁移

**填补空白**：当前 OpenHarmony 生态缺少成熟的"状态管理 + 依赖注入"基础设施，OH-Arsenal 是首个专为 ArkTS 设计的一体化解决方案。

---

## ✨ 特性

| 特性 | 说明 |
|------|------|
| **类型安全** | 全链路 TypeScript 类型检查，编译期发现错误 |
| **性能优先** | 关键路径 C++ NAPI 加速，状态更新 <1ms |
| **编译期优化** | 注解处理器生成代码，Tree-shaking 未使用依赖 |
| **渐进采用** | 模块化设计，按需引入，无需一次性迁移 |
| **官方兼容** | 与 OpenHarmony 系统 API 无缝对接 |

---

## 🚀 快速开始

### 安装

```bash
# 待发布到 npm/OpenHarmony 三方库市场
ohpm install @oh-arsenal/core
```

### 定义 Store

```typescript
import { defineStore } from '@oh-arsenal/state';

const todoStore = defineStore('todo', {
  state: () => ({
    items: [] as Todo[],
    filter: 'all' as 'all' | 'active' | 'completed',
    loading: false
  }),
  
  getters: {
    filteredItems: (state) => {
      switch (state.filter) {
        case 'active': return state.items.filter(i => !i.done);
        case 'completed': return state.items.filter(i => i.done);
        default: return state.items;
      }
    }
  },
  
  actions: {
    async addTodo(text: string) {
      this.loading = true;
      try {
        const todo = await api.createTodo(text);
        this.items.push(todo);
      } finally {
        this.loading = false;
      }
    }
  }
});
```

### 在组件中使用

```typescript
import { UseStore } from '@oh-arsenal/state';
import { Inject, Provide } from '@oh-arsenal/inject';

@Provide()
class UserRepository {
  constructor(private db: Database) {}
}

@Entry
@Component
struct TodoList {
  @UseStore todoStore;
  @Inject userRepo: UserRepository;
  
  build() {
    Column {
      ForEach(this.todoStore.filteredItems, (todo) => {
        TodoItem({ todo })
      })
      
      Text(`剩余: ${this.todoStore.activeCount}`)
    }
  }
}
```

### 跨模块事件

```typescript
import { createEventBus } from '@oh-arsenal/bridge';

const eventBus = createEventBus();
const authChannel = eventBus.channel('auth');

// 发布事件（类型安全）
authChannel.publish<UserLoggedInEvent>('user:login', {
  userId: '123',
  timestamp: Date.now()
});

// 订阅事件（自动生命周期管理）
@Subscribe(authChannel, 'user:login')
onUserLoggedIn(event: UserLoggedInEvent) {
  console.log('用户登录:', event.userId);
  // 组件销毁时自动取消订阅
}
```

### 状态持久化

```typescript
import { defineStore } from '@oh-arsenal/state';

const userStore = defineStore('user', {
  state: () => ({
    token: '',
    profile: null as UserProfile | null
  }),
  
  persist: {
    adapter: 'preferences',  // 持久化到系统 preferences
    key: 'user_store',
    strategy: 'lazy',        // 延迟持久化（500ms 合并）
    pick: ['token'],         // 只持久化部分字段
    version: 2,
    migrate: (state, fromVersion) => {
      // 版本迁移逻辑
      return state;
    }
  }
});

// 自动持久化
userStore.token = 'abc123';  // 500ms 后自动写入
```

---

## 📚 文档

- [快速开始](docs/guide/getting-started.md) — 5 分钟上手指南
- [架构设计](docs/guide/architecture.md) — 技术架构与设计决策
- [最佳实践](docs/guide/best-practices.md) — 推荐使用方式与设计模式
- [API 参考](docs/api/inject.md) — [oh-inject](docs/api/inject.md) · [oh-state](docs/api/state.md) · [oh-bridge](docs/api/bridge.md) · [oh-persist](docs/api/persist.md)
- [社区指南](docs/COMMUNITY_GUIDE.md) — 社区治理与贡献流程
- [开发路线图](ROADMAP.md) — 版本规划与里程碑
- [变更日志](CHANGELOG.md) — 版本更新记录

---

## 🏗️ 架构

```
┌─────────────────────────────────────────────────────────┐
│                    应用层（ArkTS）                      │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌─────────┐ │
│  │oh-inject │  │ oh-state  │  │oh-bridge │  │oh-persist│ │
│  │   (DI)   │  │  (State)  │  │  (Event) │  │(Persist) │ │
│  └────┬─────┘  └────┬─────┘  └────┬─────┘  └────┬─────┘ │
│       └─────────────┴─────────────┴─────────────┘        │
└─────────────────────────────────────────────────────────┘
                           │
┌──────────────────────────┼────────────────────────────────┐
│            NAPI 桥接层（C++）                              │
│  ┌────────────────────────────────────────────────┐    │
│  │           Core Engine (C++)                    │    │
│  │  • DependencyGraph  • StateNotifier           │    │
│  │  • EventBusScheduler • PersistenceAdapter     │    │
│  └────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────┘
                           │
┌──────────────────────────┼────────────────────────────────┐
│           OpenHarmony System API                         │
│  • preferences  • relational_store  • CommonEvent       │
└─────────────────────────────────────────────────────────┘
```

---

## 🎯 路线图

| 版本 | 时间 | 核心功能 | 状态 |
|------|------|---------|------|
| v0.1.0 | 第 3 周 | oh-inject MVP + oh-state MVP | 计划中 |
| v0.2.0 | 第 6 周 | oh-bridge MVP + 基础文档 | 计划中 |
| v0.5.0 | 第 12 周 | 四模块完整 + 性能优化 | 计划中 |
| v1.0.0 | 第 16 周 | 稳定版 + 完整文档 + 3 Sample | 计划中 |

详见 [开发路线图](ROADMAP.md)

---

## 🤝 贡献

我们欢迎所有形式的贡献！请阅读 [贡献指南](CONTRIBUTING.md) 了解详情。

### 贡献者

感谢所有贡献者（待补充）：

[![Contributors](https://opencollective.com/contributor/image/oh-arsenal)](https://github.com/oh-arsenal/oh-arsenal/graphs/contributors)

### 行为准则

本项目遵循 [贡献者公约](CODE_OF_CONDUCT.md)。

---

## 📄 许可证

本项目基于 [Apache License 2.0](LICENSE) 开源。

---

## 🙋 支持

- **问题反馈**：[GitHub Issues](https://github.com/oh-arsenal/oh-arsenal/issues)（待迁移到 AtomGit）
- **讨论区**：[GitHub Discussions](https://github.com/oh-arsenal/oh-arsenal/discussions)（待迁移）
- **OpenHarmony 社区**：[社区论坛](https://gitee.com/openharmony/community)

---

## 🌟 Star 历史

[![Star History Chart](https://api.star-history.com/svg?repos=oh-arsenal/oh-arsenal&type=Date)](https://star-history.com/#oh-arsenal/oh-arsenal&Date)

---

**Made with ❤️ for OpenHarmony Community**