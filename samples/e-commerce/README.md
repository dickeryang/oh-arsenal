# 电商首页示例

> 使用 OH-Arsenal 全部四个模块构建的电商首页应用

**难度**: ⭐⭐⭐ 实战 | **预计时间**: 40 分钟 | **涉及模块**: `oh-inject` `oh-state` `oh-bridge` `oh-persist`（全部）

> 📚 示例系列：[计数器](/samples/counter) → [待办清单](/samples/todo-list) → [电商首页](/samples/e-commerce)（本篇）

**本示例新增知识点**：Container 依赖注入解耦仓储层、三 Channel 模块隔离通信、Store 间协作（下单后清空购物车）

---

## 效果预览

| 交互 | 响应 |
|------|------|
| 点商品「加入购物车」 | 角标计数 +1，`cart:updated` 事件广播 |
| 切换商品列表 | 数据由 `productRepo`（DI 注入）加载，loading 态展示 |
| 点「结算」 | `orderRepo` 创建订单 → 购物车自动清空 → `order:created` 广播 |
| 重启应用 | 购物车内容自动恢复（lazy 持久化） |

---

## 功能特性

- ✅ 商品展示（轮播图、商品列表）
- ✅ 购物车管理（添加、删除、结算）
- ✅ 用户登录状态
- ✅ 订单创建
- ✅ 状态持久化
- ✅ 跨模块事件通信
- ✅ 依赖注入

---

## 技术栈

- **依赖注入**：oh-inject
- **状态管理**：oh-state
- **事件总线**：oh-bridge
- **持久化**：oh-persist
- **UI 框架**：ArkUI（ArkTS）

---

## 架构设计

```
┌─────────────────────────────────────────┐
│         电商首页应用                    │
├─────────────────────────────────────────┤
│  ┌──────────┐  ┌──────────┐  ┌────────┐ │
│  │ 商品模块 │  │ 购物车   │  │ 订单   │ │
│  │  (Product)│  │  (Cart)  │  │ (Order)│ │
│  └────┬─────┘  └────┬─────┘  └───┬────┘ │
│       └─────────────┴─────────────┘     │
│              │ 事件总线通信              │
├──────────────┼──────────────────────────┤
│         状态管理（oh-state）             │
├──────────────────────────────────────────┤
│         持久化（oh-persist）              │
├──────────────────────────────────────────┤
│         依赖注入（oh-inject）            │
└──────────────────────────────────────────┘
```

---

## 代码实现

完整实现见 [`repositories.ts`](./repositories.ts)、[`store.ts`](./store.ts) 与 [`index.ets`](./index.ets)。

### 1. 定义依赖与仓储（oh-inject）

`Container.register(key, factory, scope)` 注册单例仓储，`container.resolve<T>(key)` 获取实例：

```typescript
import { Container } from '../../../oh-inject/src';

export const container = new Container();
container.register('productRepo', () => new ProductRepository(), 'singleton');
container.register('cartRepo', () => new CartRepository(), 'singleton');
container.register('orderRepo', () => new OrderRepository(), 'singleton');
```

### 2. 创建事件总线（oh-bridge）

```typescript
import { createEventBus } from '../../../oh-bridge/src';

export const eventBus = createEventBus();
export const productChannel = eventBus.channel<ProductEvents>('product');
export const cartChannel = eventBus.channel<CartEvents>('cart');
export const orderChannel = eventBus.channel<OrderEvents>('order');
```

### 3. 定义三个 Store（oh-state + oh-persist）

所有 State 接口 `extends Record<string, unknown>`（满足 `DevTools.StoreLike`），
事件接口 `extends Record<string, Record<string, any>>`（满足 `EventPayload`）。
Store 间协作通过顶层模块函数与 `callAction` 完成：

```typescript
function publishCartUpdate(): void {
  cartChannel.publish('cart:updated', {
    itemCount: cartStore.getGetter('itemCount') as number,
    totalPrice: cartStore.getGetter('totalPrice') as number,
  });
}

export const cartStore = defineStore<CartState>('cart', {
  state: () => ({ items: [] as CartItem[] }),
  actions: {
    addItem(product: Product) {
      const existing = this.state.items.find((item) => item.id === product.id);
      if (existing) { existing.quantity += 1; }
      else { this.state.items.push({ ...product, quantity: 1 }); }
      publishCartUpdate();
      this.callAction('persistCart');
    },
    persistCart() {
      const repo = container.resolve<CartRepository>('cartRepo');
      void repo.saveCart(this.state.items.map((item) => ({ ...item })));
      void this.persist();
    },
    async loadPersisted() { await this.load(); },
  },
  getters: {
    totalPrice(): number {
      return this.state.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    },
    itemCount(): number {
      return this.state.items.reduce((sum, item) => sum + item.quantity, 0);
    },
  },
  persist: {
    adapter: 'preferences',
    key: 'cart_store',
    strategy: 'lazy',
    delay: 500,
    version: 1,
    persistor: (cfg) => createPersistor(cfg),
  },
});

export const orderStore = defineStore<OrderState>('order', {
  state: () => ({ orders: [] as Order[], loading: false }),
  actions: {
    async createOrder() {
      if (cartStore.getGetter('itemCount') === 0) { return null; }
      this.state.loading = true;
      try {
        const repo = container.resolve<OrderRepository>('orderRepo');
        const items = cartStore.state.items.map((item) => ({ ...item }));
        const order = await repo.createOrder(items);
        this.state.orders.unshift(order);
        cartStore.callAction('clear');
        orderChannel.publish('order:created', { order });
        return order;
      } finally {
        this.state.loading = false;
      }
    },
  },
});

DevTools.registerContainer('main', container);
DevTools.registerStore('product', productStore);
DevTools.registerStore('cart', cartStore);
DevTools.registerStore('order', orderStore);
DevTools.registerEventBus('global', eventBus);
DevTools.registerPersistor('cart', cartPersistor);
```

### 4. 创建组件（ArkUI）

页面分别订阅三个 Store，并使用 `@Subscribe` 响应三个 Channel 的事件：

```typescript
import { Subscribe } from '../../../oh-bridge/src';
import { productStore, cartStore, orderStore, cartChannel, orderChannel } from './store';

@Entry
@Component
struct ECommerceHome {
  @State products: Product[] = [];
  @State cartItems: CartItem[] = [];
  @State totalPrice: number = 0;
  @State lastEvent: string = '';
  private unsubscribers: Array<() => void> = [];

  aboutToAppear(): void {
    this.unsubscribers.push(
      productStore.subscribe((state) => { this.products = state.products; }, { immediate: true }),
      cartStore.subscribe((state) => {
        this.cartItems = state.items;
        this.totalPrice = cartStore.getGetter('totalPrice') as number;
      }, { immediate: true }),
    );
    void productStore.callAction('fetchProducts');
    void cartStore.callAction('loadPersisted');
  }

  aboutToDisappear(): void {
    this.unsubscribers.forEach((fn) => fn());
    this.unsubscribers = [];
  }

  @Subscribe(cartChannel, 'cart:updated')
  onCartUpdated(event: { itemCount: number; totalPrice: number }) {
    this.lastEvent = `购物车更新: ${event.itemCount} 件 / ¥${event.totalPrice}`;
  }

  @Subscribe(orderChannel, 'order:created')
  onOrderCreated(event: { order: Order }) {
    this.lastEvent = `订单已创建: ${event.order.id}`;
  }

  build() {
    // 轮播使用 productStore.getGetter('featuredProducts')
    // 商品列表点击调用 cartStore.callAction('addItem', product)
    // 购物车支持 updateQuantity / removeItem，结算调用 orderStore.callAction('createOrder')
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
hdc shell aa start -a EntryAbility -b com.example.ecommerce
```

### Node 环境验证示例逻辑

```bash
node node_modules/typescript/bin/tsc -p samples/tsconfig.json
node .demo-dist/samples/verify-demos.js
```

---

## 核心概念

### 依赖注入

- **Container**：管理所有依赖
- **register(key, factory, scope)**：注册依赖工厂（`singleton` / `transient`）
- **resolve<T>(key)**：按 key 获取依赖实例

### 状态管理

- **productStore**：商品状态
- **cartStore**：购物车状态
- **orderStore**：订单状态

### 事件总线

- **productChannel**：商品事件
- **cartChannel**：购物车事件
- **orderChannel**：订单事件

### 持久化

- **cartPersistor**：购物车持久化
- **lazy 策略**：延迟持久化，合并多次更新

---

## 最佳实践

### 1. 使用依赖注入解耦

```typescript
const productRepo = container.resolve<ProductRepository>('productRepo');
```

### 2. 使用事件总线跨模块通信

```typescript
@Subscribe(cartChannel, 'cart:updated')
onCartUpdated(event: { itemCount: number; totalPrice: number }) {
  this.totalPrice = event.totalPrice;
}
```

### 3. 使用 getter 计算派生状态

```typescript
getters: {
  totalPrice(): number {
    return this.state.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  }
}
```

### 4. 及时持久化状态

```typescript
actions: {
  addItem(product: Product) {
    // ...
    this.callAction('persistCart');
  },
  persistCart() {
    const repo = container.resolve<CartRepository>('cartRepo');
    void repo.saveCart(this.state.items.map((item) => ({ ...item })));
    void this.persist();
  },
}
```

> Store 的 actions 中调用自定义方法需使用 `this.callAction('name', ...args)`，
> 直接 `this.someMethod()` 会失败，因为未绑定自定义方法。

---

## 扩展方向

- 添加用户登录功能
- 添加搜索功能
- 添加分类筛选
- 添加商品详情页面
- 添加订单历史页面
- 添加支付功能

---

**示例版本**：v1.0  
**最后更新**：2026-12-25  
**作者**：行者 <dickeryang@foxmail.com>