/**
 * 电商首页示例 - 三 Store 协作 + 三 Channel 事件隔离 + 持久化
 *
 * 涉及模块：oh-inject、oh-state、oh-bridge、oh-persist、oh-devtools
 */

import { defineStore } from '../../oh-state/src';
import { createEventBus } from '../../oh-bridge/src';
import { createPersistor } from '../../oh-persist/src';
import { DevTools } from '../../oh-devtools/src';
import {
  container,
  ProductRepository,
  CartRepository,
  OrderRepository,
  type Product,
  type CartItem,
  type Order,
} from './repositories';

export type { Product, CartItem, Order };

export interface ProductState extends Record<string, unknown> {
  products: Product[];
  loading: boolean;
  error: string | null;
}

export interface CartState extends Record<string, unknown> {
  items: CartItem[];
}

export interface OrderState extends Record<string, unknown> {
  orders: Order[];
  loading: boolean;
}

export interface ProductEvents extends Record<string, Record<string, any>> {
  'product:loaded': { count: number };
  'product:load-failed': { error: string };
}

export interface CartEvents extends Record<string, Record<string, any>> {
  'cart:updated': { itemCount: number; totalPrice: number };
  'cart:cleared': Record<string, never>;
}

export interface OrderEvents extends Record<string, Record<string, any>> {
  'order:created': { order: Order };
}

function publishCartUpdate(): void {
  cartChannel.publish('cart:updated', {
    itemCount: cartStore.getGetter('itemCount') as number,
    totalPrice: cartStore.getGetter('totalPrice') as number,
  });
}

export const eventBus = createEventBus();
export const productChannel = eventBus.channel<ProductEvents>('product');
export const cartChannel = eventBus.channel<CartEvents>('cart');
export const orderChannel = eventBus.channel<OrderEvents>('order');

export const cartPersistor = createPersistor({
  adapter: 'preferences',
  key: 'cart_store',
  strategy: 'lazy',
  delay: 500,
  version: 1,
});

export const productStore = defineStore<ProductState>('product', {
  state: () => ({
    products: [],
    loading: false,
    error: null,
  }),

  actions: {
    async fetchProducts() {
      this.state.loading = true;
      this.state.error = null;
      try {
        const repo = container.resolve<ProductRepository>('productRepo');
        const products = await repo.getProducts();
        this.state.products = products;
        productChannel.publish('product:loaded', { count: products.length });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.state.error = message;
        productChannel.publish('product:load-failed', { error: message });
      } finally {
        this.state.loading = false;
      }
    },
  },

  getters: {
    featuredProducts(): Product[] {
      return this.state.products.slice(0, 3);
    },
  },
});

export const cartStore = defineStore<CartState>('cart', {
  state: () => ({
    items: [],
  }),

  actions: {
    addItem(product: Product) {
      const existing = this.state.items.find((item) => item.id === product.id);
      if (existing) {
        existing.quantity += 1;
      } else {
        this.state.items.push({ ...product, quantity: 1 });
      }
      publishCartUpdate();
      this.callAction('persistCart');
    },

    removeItem(productId: string) {
      const index = this.state.items.findIndex((item) => item.id === productId);
      if (index === -1) {
        return;
      }
      this.state.items.splice(index, 1);
      publishCartUpdate();
      this.callAction('persistCart');
    },

    updateQuantity(productId: string, quantity: number) {
      const item = this.state.items.find((entry) => entry.id === productId);
      if (!item) {
        return;
      }
      if (quantity <= 0) {
        this.callAction('removeItem', productId);
        return;
      }
      item.quantity = quantity;
      publishCartUpdate();
      this.callAction('persistCart');
    },

    clear() {
      this.state.items = [];
      cartChannel.publish('cart:cleared', {});
      publishCartUpdate();
      this.callAction('persistCart');
    },

    async loadPersisted() {
      await this.load();
    },

    persistCart() {
      // 同步购物车快照到 DI 仓储；Store 自身的 lazy 持久化由状态变更自动调度
      const repo = container.resolve<CartRepository>('cartRepo');
      void repo.saveCart(this.state.items.map((item) => ({ ...item })));
    },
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
    persistor: () => cartPersistor,
  },
});

export const orderStore = defineStore<OrderState>('order', {
  state: () => ({
    orders: [],
    loading: false,
  }),

  actions: {
    async createOrder() {
      if (cartStore.getGetter('itemCount') === 0) {
        return null;
      }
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

  getters: {
    latestOrder(): Order | null {
      return this.state.orders[0] ?? null;
    },
  },
});

DevTools.registerContainer('main', container);
DevTools.registerStore('product', productStore);
DevTools.registerStore('cart', cartStore);
DevTools.registerStore('order', orderStore);
DevTools.registerEventBus('global', eventBus);
DevTools.registerPersistor('cart', cartPersistor);
