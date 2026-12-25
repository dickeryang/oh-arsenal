# 最佳实践文档

> OH-Arsenal 推荐使用方式和设计模式

---

## 目录

- [状态管理最佳实践](#状态管理最佳实践)
- [依赖注入最佳实践](#依赖注入最佳实践)
- [事件总线最佳实践](#事件总线最佳实践)
- [持久化最佳实践](#持久化最佳实践)
- [性能优化最佳实践](#性能优化最佳实践)
- [测试最佳实践](#测试最佳实践)
- [常见陷阱与避免方法](#常见陷阱与避免方法)

---

## 场景选型决策树

不确定该用哪个模块？沿下面的决策树找到你的场景对应的推荐组合：

![场景选型决策树](./img/best-practices-decision-tree.svg)

---

## 状态管理最佳实践

### 1. 合理划分 Store

**原则**：按功能模块划分 Store，避免巨大的单一 Store。

```typescript
// ✅ 好的做法：按功能模块划分
const userStore = defineStore('user', {
  state: () => ({
    profile: null as UserProfile | null,
    token: ''
  }),
  actions: {
    async login(username: string, password: string) {
      // ...
    }
  }
});

const cartStore = defineStore('cart', {
  state: () => ({
    items: [] as CartItem[]
  }),
  actions: {
    addItem(item: CartItem) {
      this.state.items.push(item);
    }
  }
});

const orderStore = defineStore('order', {
  state: () => ({
    orders: [] as Order[]
  }),
  actions: {
    async createOrder() {
      // ...
    }
  }
});

// ❌ 避免：一个巨大的 Store 包含所有状态
const appStore = defineStore('app', {
  state: () => ({
    user: {},
    cart: {},
    order: {},
    settings: {},
    notifications: {},
    // ... 太多状态
  })
});
```

**优势**：
- 职责清晰，便于维护
- 便于测试和调试
- 减少不必要的重渲染

### 2. 使用 getters 而非直接计算

**原则**：将计算逻辑封装在 getters 中，而非在组件中直接计算。

```typescript
// ✅ 好的做法：使用 getter
const cartStore = defineStore('cart', {
  state: () => ({
    items: [] as CartItem[]
  }),
  getters: {
    totalPrice() {
      return this.state.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    },
    itemCount() {
      return this.state.items.length;
    },
    hasDiscount() {
      return this.totalPrice > 100;
    }
  }
});

// 在组件中使用
@Component
struct CartPage {
  build() {
    Column {
      Text(`Total: $${this.cartStore.getGetter('totalPrice')}`)
      Text(`Items: ${this.cartStore.getGetter('itemCount')}`)
    }
  }
}

// ❌ 避免：在组件中直接计算
@Component
struct CartPage {
  build() {
    Column {
      Text(`Total: $${this.cartStore.state.items.reduce((sum, item) => sum + item.price * item.quantity, 0)}`)
    }
  }
}
```

**优势**：
- 逻辑集中，便于维护
- 自动缓存，提升性能
- 便于测试

### 3. 异步 action 使用 loading 状态

**原则**：所有异步 action 都应该有 loading 状态，让用户知道正在加载。

```typescript
// ✅ 好的做法：使用 loading 状态
const userStore = defineStore('user', {
  state: () => ({
    loading: false,
    error: null as string | null
  }),
  actions: {
    async fetchUser(id: string) {
      this.state.loading = true;
      this.state.error = null;
      
      try {
        const user = await api.getUser(id);
        this.state.user = user;
      } catch (error) {
        this.state.error = error.message;
      } finally {
        this.state.loading = false;
      }
    }
  }
});

// 在组件中使用
@Component
struct UserProfile {
  build() {
    Column {
      if (this.userStore.state.loading) {
        LoadingProgress()
      } else if (this.userStore.state.error) {
        Text(`Error: ${this.userStore.state.error}`)
      } else {
        Text(this.userStore.state.user?.name)
      }
    }
  }
}

// ❌ 避免：没有 loading 状态
const userStore = defineStore('user', {
  actions: {
    async fetchUser(id: string) {
      // 没有 loading 状态，用户不知道正在加载
      const user = await api.getUser(id);
      this.state.user = user;
    }
  }
});
```

**优势**：
- 用户体验更好
- 避免重复提交
- 错误处理更清晰

### 4. 及时取消订阅

**原则**：保存 unsubscribe 函数并在组件销毁时调用，避免内存泄漏。

```typescript
// ✅ 好的做法：保存 unsubscribe 函数
@Component
struct MyComponent {
  private unsubscribe: (() => void) | null = null;
  
  aboutToAppear() {
    this.unsubscribe = this.store.subscribe((state) => {
      console.log('State changed:', state);
    });
  }
  
  aboutToDisappear() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }
  
  build() {
    // ...
  }
}

// ❌ 避免：不取消订阅（内存泄漏）
@Component
struct MyComponent {
  aboutToAppear() {
    this.store.subscribe((state) => {
      console.log('State changed:', state);
    });
    // 没有保存 unsubscribe 函数
  }
}
```

**优势**：
- 避免内存泄漏
- 组件销毁时自动清理
- 提升性能

### 5. 使用批量更新

**原则**：多次状态更新应该合并，减少重渲染次数。

```typescript
// ✅ 好的做法：使用批量更新
const formStore = defineStore('form', {
  state: () => ({
    name: '',
    email: '',
    phone: ''
  }),
  actions: {
    updateForm(data: Partial<FormData>) {
      // 批量更新，只触发一次重渲染
      Object.assign(this.state, data);
    }
  }
});

// 使用
formStore.updateForm({
  name: 'Alice',
  email: 'alice@example.com',
  phone: '1234567890'
});

// ❌ 避免：多次单独更新
formStore.state.name = 'Alice';    // 触发重渲染
formStore.state.email = 'alice@example.com';  // 触发重渲染
formStore.state.phone = '1234567890';  // 触发重渲染
```

**优势**：
- 减少重渲染次数
- 提升性能
- 避免闪烁

---

## 依赖注入最佳实践

### 1. 合理使用作用域

**原则**：根据依赖的特性选择合适的作用域。

```typescript
// ✅ 好的做法：根据特性选择作用域

// 数据库连接：单例（节省资源）
container.register('database', () => new Database(), 'singleton');

// HTTP 客户端：单例（复用连接）
container.register('httpClient', () => new HttpClient(), 'singleton');

// 请求对象：临时（每次请求独立）
container.register('request', () => new Request(), 'transient');

// 表单状态：临时（避免状态污染）
container.register('formState', () => new FormState(), 'transient');

// ❌ 避免：所有依赖都用单例（浪费内存）
container.register('temp-data', () => new TempData(), 'singleton');

// ❌ 避免：所有依赖都用临时（重复创建，性能差）
container.register('database', () => new Database(), 'transient');
```

**作用域选择指南**：

| 依赖类型 | 推荐作用域 | 原因 |
|---------|---------|------|
| 数据库连接 | singleton | 节省资源，复用连接 |
| HTTP 客户端 | singleton | 复用连接，减少开销 |
| 配置对象 | singleton | 全局唯一，避免重复加载 |
| 请求对象 | transient | 每次请求独立，避免状态污染 |
| 表单状态 | transient | 避免状态污染 |
| 临时计算 | transient | 每次计算独立 |

### 2. 明确依赖关系

**原则**：明确声明依赖关系，便于追踪和调试。

```typescript
// ✅ 好的做法：明确声明依赖
container.register('userRepo',
  () => new UserRepository(container.resolve('database')),
  'singleton',
  ['database']  // 明确声明依赖
);

// 可以检查依赖是否都已注册
const dependencies = ['database'];
const missing = dependencies.filter(dep => !container.has(dep));
if (missing.length > 0) {
  throw new Error(`Missing dependencies: ${missing.join(', ')}`);
}

// ❌ 避免：隐式依赖（难以追踪）
container.register('userRepo',
  () => new UserRepository(container.resolve('database'))  // 未声明依赖
);
```

**优势**：
- 便于追踪依赖关系
- 便于检测缺失依赖
- 便于调试和优化

### 3. 避免循环依赖

**原则**：设计清晰的依赖关系，避免循环依赖。

```typescript
// ❌ 错误：循环依赖
container.register('a', () => container.resolve('b'));
container.register('b', () => container.resolve('a'));

// ✅ 正确：使用延迟解析
class A {
  private _b: B | null = null;
  
  get b(): B {
    if (!this._b) {
      this._b = container.resolve('b');
    }
    return this._b;
  }
}

// ✅ 正确：重构依赖关系
// 如果 A 和 B 互相依赖，考虑提取共同依赖
class CommonDependency {
  // 共同逻辑
}

class A {
  constructor(private common: CommonDependency) {}
}

class B {
  constructor(private common: CommonDependency) {}
}

container.register('common', () => new CommonDependency(), 'singleton');
container.register('a', () => new A(container.resolve('common')), 'singleton');
container.register('b', () => new B(container.resolve('common')), 'singleton');
```

**优势**：
- 避免死锁
- 便于测试和维护
- 提升性能

### 4. 使用类型安全

**原则**：使用泛型确保类型安全，避免使用 any。

```typescript
// ✅ 好的做法：使用泛型
const db = container.resolve<Database>('database');
const userRepo = container.resolve<UserRepository>('userRepo');

// TypeScript 会检查类型
db.query('SELECT * FROM users');  // ✅ 正确
db.invalidMethod();  // ❌ 编译错误

// ❌ 避免：使用 any 类型
const db = container.resolve('database') as any;
db.invalidMethod();  // 运行时错误，编译时无法发现
```

**优势**：
- 编译期发现错误
- 更好的 IDE 支持
- 减少运行时错误

---

## 事件总线最佳实践

### 1. 使用 Channel 隔离模块

**原则**：按模块划分 Channel，避免事件命名冲突。

```typescript
// ✅ 好的做法：按模块划分 Channel
const authChannel = eventBus.channel('auth');
const cartChannel = eventBus.channel('cart');
const orderChannel = eventBus.channel('order');

// 发布事件
authChannel.publish('user:login', { userId: '123' });
cartChannel.publish('cart:updated', { itemCount: 5 });

// ❌ 避免：所有事件都放在一个 Channel
const globalChannel = eventBus.channel('global');
globalChannel.publish('user:login', {});
globalChannel.publish('cart:updated', {});
globalChannel.publish('order:created', {});
```

**优势**：
- 避免命名冲突
- 便于模块化管理
- 提升性能（减少查找范围）

### 2. 定义明确的事件类型

**原则**：使用 TypeScript 类型定义事件载荷，确保类型安全。

```typescript
// ✅ 好的做法：使用 TypeScript 类型
type UserLoggedInEvent = { userId: string; timestamp: number };
type CartUpdatedEvent = { itemCount: number };

const authChannel = eventBus.channel<{
  'user:login': UserLoggedInEvent;
  'user:logout': { userId: string };
}>('auth');

// 类型安全
authChannel.publish('user:login', {
  userId: '123',
  timestamp: Date.now()
});  // ✅ 正确

authChannel.publish('user:login', {
  userId: 123,  // ❌ 编译错误：类型应该是 string
  timestamp: 'now'  // ❌ 编译错误：类型应该是 number
});

// ❌ 避免：使用 any 类型
const authChannel = eventBus.channel('auth');
authChannel.publish('user:login', {
  userId: 123,  // 运行时错误，编译时无法发现
  timestamp: 'now'
});
```

**优势**：
- 编译期发现错误
- 更好的 IDE 支持
- 减少运行时错误

### 3. 使用装饰器自动管理生命周期

**原则**：使用 @Subscribe 装饰器，自动管理订阅生命周期。

```typescript
// ✅ 好的做法：使用 @Subscribe 装饰器
@Entry
@Component
struct UserProfile {
  @Subscribe(authChannel, 'user:login')
  onUserLoggedIn(event: UserLoggedInEvent) {
    console.log('User logged in:', event.userId);
    // 组件销毁时自动取消订阅
  }
  
  @Subscribe(cartChannel, 'cart:updated', { once: true })
  onCartUpdated(event: CartUpdatedEvent) {
    console.log('Cart updated:', event.itemCount);
    // 只触发一次
  }
  
  build() {
    // ...
  }
}

// ❌ 避免：手动订阅但不取消（内存泄漏）
@Component
struct MyComponent {
  aboutToAppear() {
    channel.subscribe('event', (payload) => {
      // 没有保存 unsubscribe 函数
    });
  }
}
```

**优势**：
- 自动生命周期管理
- 减少样板代码
- 避免内存泄漏

### 4. 合理使用优先级和过滤器

**原则**：使用优先级控制处理顺序，使用过滤器减少不必要的处理。

```typescript
// ✅ 好的做法：使用优先级
channel.subscribe('event', handler1, { priority: 1 });  // 先执行
channel.subscribe('event', handler2, { priority: 10 }); // 后执行

// ✅ 好的做法：使用过滤器
channel.subscribe('event', handler, {
  filter: (payload) => payload.userId === 'admin'
});

// ❌ 避免：所有处理器都监听所有事件
channel.subscribe('event', handler1);
channel.subscribe('event', handler2);
// 每个处理器都要自己过滤
```

**优势**：
- 控制处理顺序
- 减少不必要的处理
- 提升性能

### 5. 错误处理策略

**原则**：根据场景选择合适的错误处理策略。

```typescript
// 使用 throw 策略：严格模式，适合关键业务
const strictBus = createEventBus({
  errorHandler: 'throw'
});

try {
  strictChannel.publish('critical:event', {});
} catch (error) {
  if (error instanceof BridgeError) {
    console.error('Critical error:', error.code);
    // 上报错误
  }
}

// 使用 log 策略：默认模式，适合一般业务
const logBus = createEventBus({
  errorHandler: 'log'
});

// 错误会被记录到控制台，不会抛出
logChannel.publish('event', {});

// 使用 ignore 策略：静默模式，适合非关键业务
const ignoreBus = createEventBus({
  errorHandler: 'ignore'
});

// 错误被静默忽略
ignoreChannel.publish('event', {});
```

**策略选择指南**：

| 场景 | 推荐策略 | 原因 |
|------|---------|------|
| 关键业务（支付、订单） | throw | 必须知道错误 |
| 一般业务（UI 更新） | log | 记录但不中断 |
| 非关键业务（日志、统计） | ignore | 不影响主流程 |

---

## 持久化最佳实践

### 1. 选择合适的持久化策略

**原则**：根据更新频率和重要性选择策略。

```typescript
// ✅ 好的做法：频繁更新使用延迟策略
const counterPersistor = createPersistor({
  adapter: 'preferences',
  key: 'counter_store',
  strategy: 'lazy',  // 合并多次更新
  delay: 500
});

// ✅ 好的做法：重要数据使用立即策略
const authPersistor = createPersistor({
  adapter: 'preferences',
  key: 'auth_store',
  strategy: 'immediate'  // 立即持久化
});

// ✅ 好的做法：大对象使用增量策略
const largeDataPersistor = createPersistor({
  adapter: 'relationalStore',
  key: 'large_data_store',
  strategy: 'incremental'  // 只存储差异
});

// ❌ 避免：所有数据都立即持久化（性能差）
```

**策略选择指南**：

| 场景 | 推荐策略 | 原因 |
|------|---------|------|
| 频繁更新（计数器、表单） | lazy | 合并更新，减少 IO |
| 重要数据（认证、配置） | immediate | 确保数据不丢失 |
| 大对象（图片、文件） | incremental | 只存储差异，节省空间 |

### 2. 使用字段过滤减少存储

**原则**：只持久化必要的字段，减少存储开销。

```typescript
// ✅ 好的做法：只持久化必要字段
const userPersistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  pick: ['token', 'settings']  // 只持久化必要的字段
});

// ❌ 避免：持久化所有字段（包括敏感信息）
const userPersistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store'
  // 没有过滤，所有字段都被持久化
});
```

**优势**：
- 减少存储开销
- 保护敏感信息
- 提升性能

### 3. 使用版本迁移保证兼容性

**原则**：使用版本迁移，确保旧数据兼容。

```typescript
// ✅ 好的做法：使用版本迁移
const userPersistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  version: 2,
  migrate: (state, fromVersion) => {
    if (fromVersion === 1) {
      // v1 -> v2 迁移逻辑
      state.settings = { theme: 'light' };
      state.__version__ = 2;
    }
    return state;
  }
});

// ❌ 避免：不使用版本迁移（旧数据可能导致错误）
```

**优势**：
- 保证向后兼容
- 平滑升级
- 避免数据丢失

### 4. 敏感数据使用加密

**原则**：敏感数据（token、密码）应该加密存储。

```typescript
// ✅ 好的做法：敏感数据加密
const securePersistor = createPersistor({
  adapter: 'preferences',
  key: 'secure_store',
  encrypt: true,
  encryptionKey: 'my-secret-key'
});

// ❌ 避免：敏感数据明文存储
const userPersistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store'
  // 没有加密，token 明文存储
});
```

**注意**：实际项目应该使用 AES 等更强的加密算法，而非 base64。

### 5. 及时清除不再需要的数据

**原则**：及时清除不再需要的数据，释放存储空间。

```typescript
// ✅ 好的做法：及时清除
await persistor.clear();

// 或者在应用退出时清除
aboutToDisappear() {
  persistor.clear();
}

// ❌ 避免：不清除（占用存储空间）
```

**优势**：
- 释放存储空间
- 保护隐私
- 提升性能

---

## 性能优化最佳实践

### 1. 减少不必要的状态更新

**原则**：只更新实际变化的状态，避免触发不必要的重渲染。

```typescript
// ✅ 好的做法：检查值是否变化
const formStore = defineStore('form', {
  actions: {
    updateName(name: string) {
      if (this.state.name !== name) {
        this.state.name = name;
      }
    }
  }
});

// ❌ 避免：总是更新（即使值相同）
const formStore = defineStore('form', {
  actions: {
    updateName(name: string) {
      this.state.name = name;  // 即使值相同也会触发更新
    }
  }
});
```

### 2. 使用批量更新

**原则**：合并多次更新，减少重渲染次数。

```typescript
// ✅ 好的做法：使用批量更新
const formStore = defineStore('form', {
  actions: {
    updateForm(data: Partial<FormData>) {
      Object.assign(this.state, data);  // 只触发一次重渲染
    }
  }
});

// ❌ 避免：多次单独更新
formStore.state.name = 'Alice';    // 触发重渲染
formStore.state.email = 'alice@example.com';  // 触发重渲染
```

### 3. 使用 getters 缓存计算结果

**原则**：将计算逻辑封装在 getters 中，自动缓存。

```typescript
// ✅ 好的做法：使用 getter
const cartStore = defineStore('cart', {
  getters: {
    totalPrice() {
      return this.state.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    }
  }
});

// ❌ 避免：在组件中直接计算
@Component
struct CartPage {
  build() {
    Text(`Total: $${this.cartStore.state.items.reduce(...)}`)
    // 每次重渲染都会重新计算
  }
}
```

### 4. 避免深层嵌套状态

**原则**：避免深层嵌套状态，提升性能。

```typescript
// ✅ 好的做法：扁平化状态
const userStore = defineStore('user', {
  state: () => ({
    name: '',
    email: '',
    age: 0
    // 扁平化，易于追踪
  })
});

// ❌ 避免：深层嵌套状态
const userStore = defineStore('user', {
  state: () => ({
    profile: {
      personal: {
        name: '',
        email: '',
        age: 0
      }
    }
    // 深层嵌套，难以追踪
  })
});
```

### 5. 及时清理不再使用的状态

**原则**：及时清理不再使用的状态，减少内存占用。

```typescript
// ✅ 好的做法：及时清理
@Component
struct MyComponent {
  aboutToDisappear() {
    // 清理订阅
    if (this.unsubscribe) {
      this.unsubscribe();
    }
    
    // 清理持久化
    persistor.clear();
  }
}

// ❌ 避免：不清理（内存泄漏）
```

---

## 测试最佳实践

### 1. 单元测试

**原则**：每个模块都应该有完整的单元测试。

```typescript
describe('counterStore', () => {
  let store: Store<any>;
  
  beforeEach(() => {
    store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment() { this.state.count++ }
      }
    });
  });
  
  it('should increment count', () => {
    store.callAction('increment');
    expect(store.state.count).toBe(1);
  });
  
  it('should subscribe to state changes', (done) => {
    store.subscribe((state) => {
      expect(state.count).toBe(1);
      done();
    });
    
    store.callAction('increment');
  });
});
```

### 2. 集成测试

**原则**：测试模块间的集成。

```typescript
describe('Store + Persist integration', () => {
  it('should persist and load state', async () => {
    const persistor = createPersistor({
      adapter: 'preferences',
      key: 'test_store'
    });
    
    const store = defineStore('test', {
      state: () => ({ count: 0 }),
      actions: {
        increment() {
          this.state.count++;
          persistor.persist(this.state);
        }
      }
    });
    
    store.callAction('increment');
    
    const loaded = await persistor.load();
    expect(loaded).toEqual({ count: 1 });
  });
});
```

### 3. 性能测试

**原则**：关键路径应该有性能测试。

```typescript
describe('Performance', () => {
  it('should update state within 1ms', () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment() { this.state.count++ }
      }
    });
    
    const start = Date.now();
    store.callAction('increment');
    const duration = Date.now() - start;
    
    expect(duration).toBeLessThan(1);
  });
});
```

---

## 常见陷阱与避免方法

![五大常见陷阱对照](./img/best-practices-pitfalls.svg)

### 陷阱 1：忘记取消订阅

**问题**：订阅事件后不取消，导致内存泄漏。

```typescript
// ❌ 错误：不取消订阅
@Component
struct MyComponent {
  aboutToAppear() {
    channel.subscribe('event', (payload) => {
      // 没有保存 unsubscribe 函数
    });
  }
}

// ✅ 正确：保存并取消订阅
@Component
struct MyComponent {
  private unsubscribe: (() => void) | null = null;
  
  aboutToAppear() {
    this.unsubscribe = channel.subscribe('event', (payload) => {
      // ...
    });
  }
  
  aboutToDisappear() {
    if (this.unsubscribe) {
      this.unsubscribe();
    }
  }
}
```

### 陷阱 2：循环依赖

**问题**：两个依赖互相依赖，导致死锁。

```typescript
// ❌ 错误：循环依赖
container.register('a', () => container.resolve('b'));
container.register('b', () => container.resolve('a'));

// ✅ 正确：重构依赖关系
// 提取共同依赖，或使用延迟解析
```

### 陷阱 3：深层嵌套状态

**问题**：深层嵌套状态难以追踪，性能差。

```typescript
// ❌ 错误：深层嵌套
const state = defineStore('user', {
  state: () => ({
    profile: {
      personal: {
        name: ''
      }
    }
  })
});

// ✅ 正确：扁平化
const state = defineStore('user', {
  state: () => ({
    name: ''
  })
});
```

### 陷阱 4：不使用版本迁移

**问题**：旧数据与新代码不兼容，导致错误。

```typescript
// ❌ 错误：不使用版本迁移
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store'
  // 没有版本迁移
});

// ✅ 正确：使用版本迁移
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  version: 2,
  migrate: (state, fromVersion) => {
    if (fromVersion === 1) {
      // 迁移逻辑
    }
    return state;
  }
});
```

### 陷阱 5：敏感数据明文存储

**问题**：token、密码等敏感数据明文存储，安全风险。

```typescript
// ❌ 错误：明文存储
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store'
  // token 明文存储
});

// ✅ 正确：加密存储
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  encrypt: true,
  encryptionKey: 'my-secret-key'
});
```

---

## 总结

OH-Arsenal 的最佳实践遵循以下原则：

1. **模块化**：合理划分模块，职责清晰
2. **类型安全**：使用 TypeScript 类型，编译期发现错误
3. **性能优先**：减少不必要的更新，使用缓存
4. **生命周期管理**：及时清理，避免内存泄漏
5. **错误处理**：选择合适的错误处理策略
6. **测试覆盖**：完整的单元测试和集成测试

通过遵循这些最佳实践，可以充分发挥 OH-Arsenal 的优势，构建高质量的应用。

---

**文档版本**：v1.0  
**最后更新**：2026-12-25  
**维护者**：行者 <dickeryang@foxmail.com>