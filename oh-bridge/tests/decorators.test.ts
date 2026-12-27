import { Channel } from '../src/channel';
import { getSubscriptionCount, Subscribe, unsubscribeAll } from '../src/decorators';

interface DemoEvents {
  'user:login': { userId: string };
  'cart:updated': { count: number };
}

const channel = new Channel<DemoEvents>('decorators');

/** 模拟 ArkTS 组件（带 aboutToDisappear 生命周期） */
class DemoComponent {
  readonly received: string[] = [];
  prefix = 'COMP';

  @Subscribe(channel, 'user:login')
  onLogin(payload: { userId: string }): void {
    this.received.push(`${this.prefix}:login:${payload.userId}`);
  }

  @Subscribe(channel, 'cart:updated', { once: true })
  onCart(payload: { count: number }): void {
    this.received.push(`${this.prefix}:cart:${payload.count}`);
  }

  aboutToDisappear(): void {
    this.received.push('disappear');
  }
}

describe('@Subscribe 装饰器功能性测试', () => {
  beforeEach(() => {
    channel.clear();
  });

  it('should bind component instance as this and deliver payloads', () => {
    const comp = new DemoComponent();
    comp.prefix = 'A';
    // 模拟组件访问方法以建立实例绑定
    void comp.onLogin;
    void comp.onCart;

    channel.publish('user:login', { userId: 'u1' });
    channel.publish('cart:updated', { count: 3 });

    expect(comp.received).toEqual(['A:login:u1', 'A:cart:3']);
  });

  it('should unsubscribe ALL decorated methods on aboutToDisappear', () => {
    const comp = new DemoComponent();
    void comp.onLogin;
    void comp.onCart;
    const id = (comp.onLogin as unknown as { __componentId: string }).__componentId;
    expect(getSubscriptionCount(id)).toBe(2);

    comp.aboutToDisappear();
    expect(getSubscriptionCount(id)).toBe(0);
    expect(comp.received).toEqual(['disappear']);

    channel.publish('user:login', { userId: 'u2' });
    channel.publish('cart:updated', { count: 9 });
    expect(comp.received).toEqual(['disappear']);
  });

  it('should support manual unsubscribeAll and once semantics', () => {
    const comp = new DemoComponent();
    void comp.onLogin;
    void comp.onCart;
    const id = (comp.onLogin as unknown as { __componentId: string }).__componentId;

    channel.publish('cart:updated', { count: 1 });
    channel.publish('cart:updated', { count: 2 });
    expect(comp.received).toEqual(['COMP:cart:1']);

    unsubscribeAll(id);
    expect(getSubscriptionCount(id)).toBe(0);
  });
});
