/**
 * 电商首页示例 - 仓储层与依赖注入容器（oh-inject）
 *
 * 通过 Container 解耦 UI/Store 与数据获取、购物车保存、订单创建实现，
 * 便于在真机上替换为网络请求或数据库实现。
 */

import { Container } from '../../oh-inject/src';

export interface Product {
  id: string;
  name: string;
  price: number;
  image: string;
  color: string;
  category: string;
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

const CATALOG: Product[] = [
  { id: '1', name: 'HarmonyOS 开发者套件', price: 699, image: '', color: '#007DFF', category: '开发' },
  { id: '2', name: 'Mate 90 Pro 保护壳', price: 129, image: '', color: '#7C4DFF', category: '配件' },
  { id: '3', name: '无线降噪耳机', price: 899, image: '', color: '#00C853', category: '音频' },
  { id: '4', name: '65W 超级快充头', price: 199, image: '', color: '#FF9100', category: '配件' },
  { id: '5', name: '智能手表表带', price: 159, image: '', color: '#FA2A2D', category: '穿戴' },
  { id: '6', name: '便携蓝牙音箱', price: 399, image: '', color: '#00B8D4', category: '音频' },
];

export class ProductRepository {
  async getProducts(): Promise<Product[]> {
    return CATALOG.map((item) => ({ ...item }));
  }
}

export class CartRepository {
  private snapshots: CartItem[][] = [];

  async saveCart(items: CartItem[]): Promise<void> {
    this.snapshots.push(items.map((item) => ({ ...item })));
  }

  getLastSnapshot(): CartItem[] {
    return this.snapshots[this.snapshots.length - 1] ?? [];
  }
}

export class OrderRepository {
  private sequence = 0;

  async createOrder(cart: CartItem[]): Promise<Order> {
    if (cart.length === 0) {
      throw new Error('购物车为空，无法创建订单');
    }
    this.sequence += 1;
    return {
      id: `ORD_${Date.now()}_${this.sequence}`,
      items: cart.map((item) => ({ ...item })),
      total: cart.reduce((sum, item) => sum + item.price * item.quantity, 0),
      createdAt: Date.now(),
    };
  }
}

export const container = new Container();
container.register('productRepo', () => new ProductRepository(), 'singleton');
container.register('cartRepo', () => new CartRepository(), 'singleton');
container.register('orderRepo', () => new OrderRepository(), 'singleton');
