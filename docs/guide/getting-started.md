# 快速开始指南

> 5 分钟上手 OH-Arsenal

![OH-Arsenal 五分钟上手路径](./img/getting-started-path.svg)

---

## 目录

- [安装](#安装)
- [第一个 Store](#第一个-store)
- [依赖注入](#依赖注入)
- [事件总线](#事件总线)
- [数据持久化](#数据持久化)
- [完整示例](#完整示例)
- [下一步](#下一步)

---

## 前置要求

开始之前，请确认你的开发环境满足以下条件：

| 要求 | 版本 | 检查命令 | 说明 |
|------|------|---------|------|
| Node.js | ≥ 18 | `node -v` | 构建工具链运行时 |
| DevEco Studio | 5.0+ | — | OpenHarmony 官方 IDE |
| OpenHarmony SDK | API 12+ | — | 目标平台 SDK（5.0 Release） |
| ohpm | 最新 | `ohpm -v` | OpenHarmony 包管理器 |
| TypeScript 基础 | — | — | 熟悉装饰器与泛型更佳 |

> 💡 **提示**：如果尚未安装 DevEco Studio，请参考 [官方安装指南](https://developer.harmonyos.com/cn/develop/deveco-studio)。

---

## 安装

### 方式一：源码集成（推荐）

```bash
# 克隆仓库
git clone https://atomgit.com/dickeryang/oh-arsenal.git

# 复制到项目中
cp -r oh-arsenal/oh-inject src/lib/oh-inject
cp -r oh-arsenal/oh-state src/lib/oh-state
cp -r oh-arsenal/oh-bridge src/lib/oh-bridge
cp -r oh-arsenal/oh-persist src/lib/oh-persist
```

### 方式二：NPM 包（即将发布）

```bash
# 等待发布到 OpenHarmony 三方库市场
ohpm install @oh-arsenal/core
```

### 导入模块

```typescript
// 依赖注入
import { Container, Provide, Inject } from './lib/oh-inject';

// 状态管理
import { defineStore, UseStore } from './lib/oh-state';

// 事件总线
import { createEventBus, Subscribe } from './lib/oh-bridge';

// 持久化
import { createPersistor } from './lib/oh-persist';
```

---

## 第一个 Store

### 1. 定义 Store

```typescript
import { defineStore } from './lib/oh-state';

// 定义计数器 Store
const counterStore = defineStore('counter', {
  // 定义状态
  state: () => ({
    count: 0,
    loading: false
  }),
  
  // 定义 actions（修改状态的方法）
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
        // 模拟 API 调用
        await new Promise(resolve => setTimeout(resolve, 1000));
        const newCount = 42;
        this.state.count = newCount;
      } finally {
        this.state.loading = false;
      }
    }
  },
  
  // 定义 getters（计算属性）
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

### 2. 在组件中使用 Store

```typescript
import { UseStore } from './lib/oh-state';

@Entry
@Component
struct CounterPage {
  // 注入 Store
  @UseStore('counter')
  counterStore: Store<any>;
  
  build() {
    Column({ space: 20 }) {
      // 显示状态
      Text(`${this.counterStore.state.count}`)
        .fontSize(60)
        .fontWeight(FontWeight.Bold)
      
      // 显示 loading 状态
      if (this.counterStore.state.loading) {
        LoadingProgress()
      }
      
      // 按钮控制
      Row({ space: 20 }) {
        Button('-')
          .fontSize(30)
          .width(60)
          .height(60)
          .onClick(() => {
            this.counterStore.callAction('decrement');
          })
        
        Button('+')
          .fontSize(30)
          .width(60)
          .height(60)
          .onClick(() => {
            this.counterStore.callAction('increment');
          })
      }
      
      // 使用 getter
      Text(`Double: ${this.counterStore.getGetter('doubleCount')}`)
        .fontSize(16)
        .fontColor('#666666')
      
      // 异步 action
      Button('Fetch Count')
        .fontSize(16)
        .onClick(async () => {
          await this.counterStore.callAction('fetchCount');
        })
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
  }
}
```

### 3. 运行示例

```bash
# 编译运行
# 在 DevEco Studio 中打开项目，点击 Run
```

---

## 依赖注入

### 1. 定义依赖

```typescript
import { Container, Provide } from './lib/oh-inject';

// 定义 Database 类
@Provide('singleton')
class Database {
  async query(sql: string, params: any[]): Promise<any[]> {
    console.log('Executing query:', sql, params);
    // 模拟数据库查询
    return [];
  }
}

// 定义 UserRepository 类
@Provide('singleton')
class UserRepository {
  @Inject('database')
  db: Database;
  
  async findById(id: string): Promise<User | null> {
    const results = await this.db.query(
      'SELECT * FROM users WHERE id = ?',
      [id]
    );
    return results[0] || null;
  }
}

// 定义 AuthService 类
@Provide('singleton')
class AuthService {
  @Inject('userRepo')
  userRepo: UserRepository;
  
  async login(username: string, password: string): Promise<Token> {
    const user = await this.userRepo.findById(username);
    if (!user) {
      throw new Error('User not found');
    }
    
    // 模拟登录
    return { token: 'abc123', userId: user.id };
  }
}
```

### 2. 创建容器并注册依赖

```typescript
import { Container } from './lib/oh-inject';

// 创建容器
const container = new Container();

// 注册依赖
container.register('database', () => new Database(), 'singleton');
container.register('userRepo', 
  () => new UserRepository(container.resolve('database')),
  'singleton',
  ['database']
);
container.register('authService',
  () => new AuthService(container.resolve('userRepo')),
  'singleton',
  ['userRepo']
);
```

### 3. 在组件中使用依赖

```typescript
import { Inject } from './lib/oh-inject';

@Entry
@Component
struct LoginPage {
  @Inject('authService')
  authService: AuthService;
  
  build() {
    Column({ space: 20 }) {
      TextInput()
        .placeholder('Username')
        .onChange((value) => {
          this.username = value;
        })
      
      TextInput()
        .placeholder('Password')
        .type(InputType.Password)
        .onChange((value) => {
          this.password = value;
        })
      
      Button('Login')
        .onClick(async () => {
          try {
            const token = await this.authService.login(this.username, this.password);
            console.log('Login successful:', token);
          } catch (error) {
            console.error('Login failed:', error);
          }
        })
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
  }
}
```

---

## 事件总线

### 1. 创建事件总线

```typescript
import { createEventBus } from './lib/oh-bridge';

// 创建事件总线
const eventBus = createEventBus();

// 创建 Channel
const authChannel = eventBus.channel('auth');
const cartChannel = eventBus.channel('cart');
```

### 2. 定义事件类型

```typescript
// 定义事件载荷类型
type UserLoggedInEvent = { 
  userId: string; 
  timestamp: number; 
};

type CartUpdatedEvent = { 
  itemCount: number; 
};
```

### 3. 发布和订阅事件

```typescript
// 发布事件
authChannel.publish<UserLoggedInEvent>('user:login', {
  userId: '123',
  timestamp: Date.now()
});

// 订阅事件
const unsubscribe = authChannel.subscribe<UserLoggedInEvent>('user:login', (payload) => {
  console.log('User logged in:', payload.userId);
});

// 取消订阅
unsubscribe();
```

### 4. 使用装饰器自动管理生命周期

```typescript
import { Subscribe } from './lib/oh-bridge';

@Entry
@Component
struct UserProfile {
  // 自动订阅，组件销毁时自动取消
  @Subscribe(authChannel, 'user:login')
  onUserLoggedIn(event: UserLoggedInEvent) {
    console.log('User logged in:', event.userId);
    // 更新 UI
  }
  
  // 只订阅一次
  @Subscribe(cartChannel, 'cart:updated', { once: true })
  onCartUpdated(event: CartUpdatedEvent) {
    console.log('Cart updated:', event.itemCount);
  }
  
  build() {
    // ...
  }
}
```

---

## 数据持久化

### 1. 创建持久化器

```typescript
import { createPersistor } from './lib/oh-persist';

// 创建持久化器
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  strategy: 'lazy',  // 延迟持久化
  version: 1
});
```

### 2. 持久化状态

```typescript
// 持久化状态
await persistor.persist({
  token: 'abc123',
  profile: {
    name: 'Alice',
    email: 'alice@example.com'
  }
});

console.log('State persisted');
```

### 3. 加载状态

```typescript
// 加载状态
const state = await persistor.load();

if (state) {
  console.log('Loaded state:', state);
  // { token: 'abc123', profile: { name: 'Alice', ... } }
} else {
  console.log('No persisted state found');
}
```

### 4. 与 Store 集成

```typescript
import { defineStore } from './lib/oh-state';
import { createPersistor } from './lib/oh-persist';

// 创建持久化器
const userPersistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  strategy: 'lazy',
  version: 2,
  migrate: (state, fromVersion) => {
    if (fromVersion === 1) {
      state.settings = { theme: 'light' };
    }
    return state;
  }
});

// 定义 Store（带持久化）
const userStore = defineStore('user', {
  state: () => ({
    token: '',
    profile: null as UserProfile | null,
    settings: { theme: 'light' }
  }),
  
  actions: {
    setToken(token: string) {
      this.state.token = token;
      // 自动持久化
      userPersistor.persist(this.state);
    }
  },
  
  // 持久化配置
  persist: {
    adapter: 'preferences',
    key: 'user_store',
    strategy: 'lazy',
    pick: ['token', 'settings'],  // 只持久化部分字段
    version: 2
  }
});
```

---

## 完整示例

### 计数器应用

```typescript
import { defineStore, UseStore } from './lib/oh-state';
import { createPersistor } from './lib/oh-persist';

// 创建持久化器
const counterPersistor = createPersistor({
  adapter: 'preferences',
  key: 'counter_store',
  strategy: 'lazy',
  delay: 500
});

// 定义 Store
const counterStore = defineStore('counter', {
  state: () => ({
    count: 0
  }),
  
  actions: {
    increment() {
      this.state.count++;
      // 自动持久化
      counterPersistor.persist(this.state);
    },
    
    decrement() {
      this.state.count--;
      counterPersistor.persist(this.state);
    },
    
    reset() {
      this.state.count = 0;
      counterPersistor.persist(this.state);
    }
  }
});

// 创建组件
@Entry
@Component
struct CounterApp {
  @UseStore('counter')
  counterStore: Store<any>;
  
  aboutToAppear() {
    // 加载持久化状态
    counterPersistor.load().then(state => {
      if (state) {
        this.counterStore.state.count = state.count;
      }
    });
  }
  
  build() {
    Column({ space: 20 }) {
      Text(`${this.counterStore.state.count}`)
        .fontSize(60)
        .fontWeight(FontWeight.Bold)
      
      Row({ space: 20 }) {
        Button('-')
          .onClick(() => this.counterStore.callAction('decrement'))
        
        Button('Reset')
          .onClick(() => this.counterStore.callAction('reset'))
        
        Button('+')
          .onClick(() => this.counterStore.callAction('increment'))
      }
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
  }
}
```

---

## 下一步

### 深入学习

1. **API 文档**：查看完整的 API 参考
   - [oh-inject API](../api/inject.md)
   - [oh-state API](../api/state.md)
   - [oh-bridge API](../api/bridge.md)
   - [oh-persist API](../api/persist.md)

2. **架构设计**：了解技术架构和设计决策
   - [架构设计文档](./architecture.md)

3. **最佳实践**：学习推荐的使用方式
   - [最佳实践文档](./best-practices.md)

4. **实战示例**：查看完整的应用示例
   - [计数器示例](../../samples/counter/)
   - [待办清单示例](../../samples/todo-list/)
   - [电商首页示例](../../samples/e-commerce/)

### 社区资源

- **项目仓库**：https://atomgit.com/dickeryang/oh-arsenal
- **问题反馈**：https://atomgit.com/dickeryang/oh-arsenal/issues
- **OpenHarmony 社区**：https://gitee.com/openharmony/community

### 获取帮助

- **文档**：查看 `docs/` 目录
- **示例**：查看 `samples/` 目录
- **Issue**：提交问题或建议
- **讨论**：参与社区讨论

---

**文档版本**：v1.0  
**最后更新**：2026-12-25  
**维护者**：行者 <dickeryang@foxmail.com>