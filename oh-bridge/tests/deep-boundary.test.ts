import { Channel } from '../src/channel';
import { EventBus } from '../src/event-bus';
import { Subscribe, getSubscriptionCount } from '../src/decorators';
import { BridgeError, type RecordedEvent } from '../src/types';

interface TickEvents { tick: { seq: number } }
const flush = (ms = 10): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('Channel / EventBus 深度边界测试', () => {
  it('maxListeners 上限触发 BridgeError，退订后释放名额', () => {
    const channel = new Channel<TickEvents>('limit', { maxListeners: 2 });
    const h1 = () => {};
    const h2 = () => {};
    const off1 = channel.subscribe('tick', h1);
    channel.subscribe('tick', h2);
    expect(() => channel.subscribe('tick', () => {})).toThrow(BridgeError);
    off1();
    expect(() => channel.subscribe('tick', () => {})).not.toThrow();
  });

  it('中间件按 priority 排序、stopped 短路，过滤器抛错视为拒绝', async () => {
    const order: string[] = [];
    const seen: number[] = [];
    const channel = new Channel<TickEvents>('pipeline');
    channel.useMiddleware('second', (ctx) => { order.push('second'); ctx.payload = { seq: (ctx.payload as { seq: number }).seq + 1 }; }, 10);
    channel.useMiddleware('first', (ctx) => { order.push('first'); ctx.payload = { seq: (ctx.payload as { seq: number }).seq * 2 }; }, 1);
    channel.addFilter('fail-closed', () => { throw new Error('filter-boom'); });
    channel.subscribe('tick', (p) => { seen.push(p.seq); });

    channel.publish('tick', { seq: 3 });
    await flush();
    expect(order).toEqual(['first', 'second']);
    expect(seen).toEqual([]); // 过滤抛错安全侧拒绝
    expect(channel.getFilters()[0].rejectedCount).toBe(1);

    channel.setFilterEnabled('fail-closed', false);
    channel.publish('tick', { seq: 3 });
    await flush();
    expect(seen).toEqual([7]); // 3*2+1
  });

  it('中间件 stopped 后不执行过滤与监听器', async () => {
    const seen: number[] = [];
    const channel = new Channel<TickEvents>('stop');
    channel.useMiddleware('block', (ctx) => { ctx.stopped = true; });
    channel.addFilter('never', () => true);
    channel.subscribe('tick', (p) => { seen.push(p.seq); });
    channel.publish('tick', { seq: 1 });
    await flush();
    expect(seen).toEqual([]);
    expect(channel.getFilters()[0].executedCount).toBe(0);
  });

  it('回放环形上限、limit 截取与不可序列化载荷兜底', async () => {
    const channel = new Channel<TickEvents>('replay', { replay: { enabled: true, maxSize: 3 } });
    for (let i = 1; i <= 5; i++) channel.publish('tick', { seq: i });
    expect(channel.getRecordedEvents().map((e) => e.payload.seq)).toEqual([3, 4, 5]);
    expect(channel.getRecordedEvents(2).map((e) => e.payload.seq)).toEqual([4, 5]);

    const seen: number[] = [];
    channel.subscribe('tick', (p) => { seen.push(p.seq); }, { replay: 2 });
    await flush();
    expect(seen).toEqual([4, 5]);
    await channel.clearPersistedEvents();
    expect(channel.getRecordedEvents()).toEqual([]);
  });

  it('持久化存储失败按 onError 策略静默忽略，不中断分发', async () => {
    const seen: number[] = [];
    const channel = new Channel<TickEvents>('persist-err', {
      errorHandler: 'ignore',
      eventPersistence: {
        enabled: true,
        onError: 'ignore',
        store: {
          save: () => { throw new Error('disk-full'); },
          load: () => [] as RecordedEvent[],
          clear: () => {},
        },
      },
    });
    channel.subscribe('tick', (p) => { seen.push(p.seq); });
    expect(() => channel.publish('tick', { seq: 1 })).not.toThrow();
    await flush();
    expect(seen).toEqual([1]);
  });

  it('EventBus 删除/清空 Channel 会清理监听器与统计', () => {
    const bus = new EventBus();
    const ch = bus.channel<TickEvents>('a');
    ch.subscribe('tick', () => {});
    ch.publish('tick', { seq: 1 });
    expect(bus.getStats().channelCount).toBe(1);
    expect(bus.removeChannel('a')).toBe(true);
    expect(bus.hasChannel('a')).toBe(false);
    expect(bus.getStats().channelCount).toBe(0);
    expect(bus.removeChannel('missing')).toBe(false);
  });

  it('@Subscribe 通过 aboutToAppear 登记实例（无需访问装饰器方法）', async () => {
    const channel = new Channel<TickEvents>('appear');
    const received: string[] = [];
    class Comp {
      prefix = 'A';
      aboutToAppear(): void { received.push('appear'); }
      aboutToDisappear(): void { received.push('disappear'); }

      @Subscribe(channel, 'tick')
      onTick(payload: { seq: number }): void {
        received.push(`${this.prefix}:${payload.seq}`);
      }
    }
    const comp = new Comp();
    comp.aboutToAppear();
    channel.publish('tick', { seq: 9 });
    await flush();
    expect(received).toEqual(['appear', 'A:9']);
    const id = (comp.onTick as unknown as { __componentId: string }).__componentId;
    expect(getSubscriptionCount(id)).toBe(1);
    comp.aboutToDisappear();
    expect(getSubscriptionCount(id)).toBe(0);
  });
});
