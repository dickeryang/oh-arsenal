import { Channel } from '../src/channel';
import { getSubscriptionCount, Subscribe, unsubscribeAll } from '../src/decorators';

interface DemoEvents {
  'user:login': { userId: string };
  'cart:updated': { count: number };
}

function createComponent() {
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

  return { channel, DemoComponent };
}

describe('@Subscribe 装饰器功能性测试', () => {
  it('should bind component instance as this and deliver payloads', () => {
    const { channel, DemoComponent } = createComponent();
    const comp = new DemoComponent();
    comp.prefix = 'A';
    void comp.onLogin;
    void comp.onCart;

    channel.publish('user:login', { userId: 'u1' });
    channel.publish('cart:updated', { count: 3 });

    expect(comp.received).toEqual(['A:login:u1', 'A:cart:3']);
  });

  it('should unsubscribe ALL decorated methods on aboutToDisappear', () => {
    const { channel, DemoComponent } = createComponent();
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
    const { channel, DemoComponent } = createComponent();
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

  it('should deliver to every instance independently and unsubscribe only on last destroy', () => {
    const { channel, DemoComponent } = createComponent();
    const a = new DemoComponent();
    const b = new DemoComponent();
    a.prefix = 'A';
    b.prefix = 'B';
    void a.onLogin;
    void b.onLogin;

    channel.publish('user:login', { userId: 'u1' });
    expect(a.received).toEqual(['A:login:u1']);
    expect(b.received).toEqual(['B:login:u1']);

    a.aboutToDisappear();
    channel.publish('user:login', { userId: 'u2' });
    expect(a.received).toEqual(['A:login:u1', 'disappear']);
    expect(b.received).toEqual(['B:login:u1', 'B:login:u2']);

    const id = (b.onLogin as unknown as { __componentId: string }).__componentId;
    expect(getSubscriptionCount(id)).toBe(2); // onLogin + onCart 均仍有效
    b.aboutToDisappear();
    expect(getSubscriptionCount(id)).toBe(0);
  });
});
