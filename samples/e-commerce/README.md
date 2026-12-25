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

### 1. 定义依赖（oh-inject）

```typescript
import { Container, Provide, Inject } from '../../oh-inject/src';

// 定义 ProductRepository
@Provide('singleton')
class ProductRepository {
  async getProducts(): Promise<Product[]> {
    // 模拟 API 调用
    return [
      { id: '1', name: 'iPhone 15', price: 6999, image: '...' },
      { id: '2', name: 'MacBook Pro', price: 12999, image: '...' },
      // ...
    ];
  }
}

// 定义 CartRepository
@Provide('singleton')
class CartRepository {
  async saveCart(cart: CartItem[]): Promise<void> {
    // 模拟保存
    console.log('Cart saved:', cart);
  }
}

// 定义 OrderRepository
@Provide('singleton')
class OrderRepository {
  async createOrder(cart: CartItem[]): Promise<Order> {
    // 模拟创建订单
    return {
      id: Date.now().toString(),
      items: cart,
      total: cart.reduce((sum, item) => sum + item.price * item.quantity, 0),
      createdAt: Date.now()
    };
  }
}

// 创建容器
const container = new Container();
container.register('productRepo', () => new ProductRepository(), 'singleton');
container.register('cartRepo', () => new CartRepository(), 'singleton');
container.register('orderRepo', () => new OrderRepository(), 'singleton');
```

### 2. 定义 Store（oh-state）

```typescript
import { defineStore } from '../../oh-state/src';
import { createPersistor } from '../../oh-persist/src';

// 定义类型
export interface Product {
  id: string;
  name: string;
  price: number;
  image: string;
}

export interface CartItem extends Product {
  quantity: number;
}

export interface Order {
  id: string;
  items: CartItem[];
  total: number;
  createdAt: number;
}

// 创建持久化器
const cartPersistor = createPersistor({
  adapter: 'preferences',
  key: 'cart_store',
  strategy: 'lazy',
  delay: 500,
  version: 1
});

// 定义商品 Store
export const productStore = defineStore('product', {
  state: () => ({
    products: [] as Product[],
    loading: false,
    error: null as string | null
  }),
  
  actions: {
    async fetchProducts() {
      this.state.loading = true;
      this.state.error = null;
      
      try {
        const productRepo = container.resolve<ProductRepository>('productRepo');
        const products = await productRepo.getProducts();
        this.state.products = products;
      } catch (error) {
        this.state.error = error.message;
      } finally {
        this.state.loading = false;
      }
    }
  },
  
  getters: {
    featuredProducts() {
      return this.state.products.slice(0, 3);
    }
  }
});

// 定义购物车 Store
export const cartStore = defineStore('cart', {
  state: () => ({
    items: [] as CartItem[]
  }),
  
  actions: {
    addItem(product: Product) {
      const existingItem = this.state.items.find(item => item.id === product.id);
      if (existingItem) {
        existingItem.quantity++;
      } else {
        this.state.items.push({ ...product, quantity: 1 });
      }
      this.persist();
      
      // 发布事件
      this.publishEvent('cart:updated', { itemCount: this.state.items.length });
    },
    
    removeItem(productId: string) {
      const index = this.state.items.findIndex(item => item.id === productId);
      if (index !== -1) {
        this.state.items.splice(index, 1);
        this.persist();
        
        // 发布事件
        this.publishEvent('cart:updated', { itemCount: this.state.items.length });
      }
    },
    
    clear() {
      this.state.items = [];
      this.persist();
      
      // 发布事件
      this.publishEvent('cart:cleared', {});
    },
    
    async persist() {
      const cartRepo = container.resolve<CartRepository>('cartRepo');
      await cartRepo.saveCart(this.state.items);
      await cartPersistor.persist(this.state);
    },
    
    publishEvent(eventName: string, payload: any) {
      if (this.eventBus) {
        this.eventBus.channel('cart').publish(eventName, payload);
      }
    }
  },
  
  getters: {
    totalPrice() {
      return this.state.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    },
    itemCount() {
      return this.state.items.reduce((sum, item) => sum + item.quantity, 0);
    }
  }
});

// 定义订单 Store
export const orderStore = defineStore('order', {
  state: () => ({
    orders: [] as Order[],
    loading: false
  }),
  
  actions: {
    async createOrder() {
      this.state.loading = true;
      
      try {
        const orderRepo = container.resolve<OrderRepository>('orderRepo');
        const cartItems = cartStore.state.items;
        const order = await orderRepo.createOrder(cartItems);
        
        this.state.orders.push(order);
        
        // 清空购物车
        cartStore.callAction('clear');
        
        // 发布事件
        this.publishEvent('order:created', { order });
      } finally {
        this.state.loading = false;
      }
    },
    
    publishEvent(eventName: string, payload: any) {
      if (this.eventBus) {
        this.eventBus.channel('order').publish(eventName, payload);
      }
    }
  }
});
```

### 3. 创建事件总线（oh-bridge）

```typescript
import { createEventBus } from '../../oh-bridge/src';

// 创建事件总线
export const eventBus = createEventBus();

// 创建 channels
export const productChannel = eventBus.channel('product');
export const cartChannel = eventBus.channel('cart');
export const orderChannel = eventBus.channel('order');
```

### 4. 创建组件

```typescript
import { UseStore } from '../../oh-state/src';
import { Subscribe } from '../../oh-bridge/src';
import { 
  productStore, 
  cartStore, 
  orderStore,
  productChannel,
  cartChannel,
  orderChannel,
  Product,
  CartItem 
} from './store';

@Entry
@Component
struct ECommerceHome {
  @UseStore('product')
  productStore: Store<any>;
  
  @UseStore('cart')
  cartStore: Store<any>;
  
  @UseStore('order')
  orderStore: Store<any>;
  
  aboutToAppear() {
    // 加载商品数据
    this.productStore.callAction('fetchProducts');
    
    // 加载购物车状态
    this.loadPersistedCart();
  }
  
  async loadPersistedCart() {
    const state = await cartPersistor.load();
    if (state) {
      this.cartStore.state.items = state.items;
    }
  }
  
  // 订阅购物车更新事件
  @Subscribe(cartChannel, 'cart:updated')
  onCartUpdated(event: { itemCount: number }) {
    console.log('Cart updated:', event.itemCount);
    // 更新 UI
  }
  
  // 订阅订单创建事件
  @Subscribe(orderChannel, 'order:created')
  onOrderCreated(event: { order: Order }) {
    console.log('Order created:', event.order.id);
    // 显示订单详情
  }
  
  build() {
    Column({ space: 20 }) {
      // 顶部栏
      Row {
        Text('电商首页')
          .fontSize(20)
          .fontWeight(FontWeight.Bold)
          .layoutWeight(1)
        
        // 购物车图标
        Stack {
          Badge({
            count: this.cartStore.getGetter('itemCount'),
            position: BadgePosition.RightTop
          }) {
            Image($r('app.media.cart'))
              .width(24)
              .height(24)
          }
        }
        .onClick(() => {
          // 跳转到购物车页面
        })
      }
      .width('100%')
      .padding(10)
      
      // 轮播图
      Swiper {
        ForEach(this.productStore.getGetter('featuredProducts'), (product: Product) => {
          Image(product.image)
            .width('100%')
            .height(200)
            .borderRadius(8)
        })
      }
      .height(200)
      .width('100%')
      .indicator(true)
      
      // 商品列表
      Text('热门商品')
        .fontSize(18)
        .fontWeight(FontWeight.Bold)
        .width('100%')
      
      List({ space: 10 }) {
        ForEach(this.productStore.state.products, (product: Product) => {
          ListItem() {
            Row({ space: 10 }) {
              Image(product.image)
                .width(80)
                .height(80)
                .borderRadius(8)
              
              Column({ space: 5 }) {
                Text(product.name)
                  .fontSize(16)
                  .fontWeight(FontWeight.Bold)
                  .layoutWeight(1)
                
                Text(`¥${product.price}`)
                  .fontSize(14)
                  .fontColor('#FA2A2D')
                
                Button('加入购物车')
                  .fontSize(12)
                  .onClick(() => {
                    this.cartStore.callAction('addItem', product);
                  })
              }
              .layoutWeight(1)
            }
            .padding(10)
            .backgroundColor('#F5F5F5')
            .borderRadius(8)
          }
        }
      }
      .layoutWeight(1)
      
      // 底部结算栏
      Row {
        Text(`总计: ¥${this.cartStore.getGetter('totalPrice')}`)
          .fontSize(16)
          .fontWeight(FontWeight.Bold)
          .layoutWeight(1)
        
        Button('结算')
          .enabled(this.cartStore.getGetter('itemCount') > 0)
          .onClick(async () => {
            await this.orderStore.callAction('createOrder');
          })
      }
      .width('100%')
      .padding(10)
      .backgroundColor('#FFFFFF')
    }
    .width('100%')
    .height('100%')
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

---

## 核心概念

### 依赖注入

- **Container**：管理所有依赖
- **Provider**：定义依赖的工厂函数
- **Inject**：注入依赖到组件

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
onCartUpdated(event: { itemCount: number }) {
  // 更新 UI
}
```

### 3. 使用 getter 计算派生状态

```typescript
getters: {
  totalPrice() {
    return this.state.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  }
}
```

### 4. 及时持久化状态

```typescript
actions: {
  addItem(product: Product) {
    // ...
    this.persist();
  }
}
```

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