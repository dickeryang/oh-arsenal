import { Channel } from '../src/channel';
import { BridgeError, BridgeErrorCode } from '../src/types';

/**
 * OH-Arsenal Channel 单元测试
 */
describe('Channel', () => {
  let channel: Channel<{ 'user:login': { userId: string }; 'cart:updated': { itemCount: number } }>;
  
  beforeEach(() => {
    channel = new Channel('test-channel');
  });
  
  afterEach(() => {
    channel.clear();
  });
  
  describe('publish()', () => {
    it('should publish event to subscribers', (done) => {
      const received: any[] = [];
      
      channel.subscribe('user:login', (payload) => {
        received.push(payload);
        expect(received).toHaveLength(1);
        expect(received[0].userId).toBe('123');
        done();
      });
      
      channel.publish('user:login', { userId: '123' });
    });
    
    it('should not throw error when no subscribers', () => {
      expect(() => {
        channel.publish('user:login', { userId: '123' });
      }).not.toThrow();
    });
    
    it('should support multiple subscribers', (done) => {
      let callCount = 0;
      
      channel.subscribe('user:login', () => {
        callCount++;
        if (callCount === 2) done();
      });
      
      channel.subscribe('user:login', () => {
        callCount++;
        if (callCount === 2) done();
      });
      
      channel.publish('user:login', { userId: '123' });
    });
    
    it('should respect priority order', (done) => {
      const order: number[] = [];
      
      channel.subscribe('user:login', () => {
        order.push(2);
        expect(order).toEqual([1, 2]);
        done();
      }, { priority: 2 });
      
      channel.subscribe('user:login', () => {
        order.push(1);
        expect(order).toEqual([1]);
      }, { priority: 1 });
      
      channel.publish('user:login', { userId: '123' });
    });
    
    it('should support async publishing', (done) => {
      channel.subscribe('user:login', async (payload) => {
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(payload.userId).toBe('123');
        done();
      });
      
      channel.publish('user:login', { userId: '123' }, { async: true });
    });
    
    it('should handle errors according to error handler strategy', (done) => {
      const errorChannel = new Channel('error-channel', { errorHandler: 'log' });
      const consoleSpy = jest.spyOn(console, 'error').mockImplementation();
      
      errorChannel.subscribe('user:login', () => {
        throw new Error('Test error');
      });
      
      errorChannel.publish('user:login', { userId: '123' });
      
      setTimeout(() => {
        expect(consoleSpy).toHaveBeenCalled();
        consoleSpy.mockRestore();
        errorChannel.clear();
        done();
      }, 10);
    });
  });
  
  describe('subscribe()', () => {
    it('should return unsubscribe function', () => {
      const unsubscribe = channel.subscribe('user:login', () => {});
      
      expect(typeof unsubscribe).toBe('function');
    });
    
    it('should support once option', (done) => {
      let callCount = 0;
      
      channel.subscribe('user:login', () => {
        callCount++;
        if (callCount === 1) {
          // 第二次发布不应触发
          channel.publish('user:login', { userId: '456' });
        }
      }, { once: true });
      
      channel.publish('user:login', { userId: '123' });
      
      setTimeout(() => {
        expect(callCount).toBe(1);
        done();
      }, 10);
    });
    
    it('should support filter option', (done) => {
      const received: any[] = [];
      
      channel.subscribe('user:login', (payload) => {
        received.push(payload);
      }, {
        filter: (payload) => payload.userId === '123'
      });
      
      channel.publish('user:login', { userId: '123' });
      channel.publish('user:login', { userId: '456' });
      
      setTimeout(() => {
        expect(received).toHaveLength(1);
        expect(received[0].userId).toBe('123');
        done();
      }, 10);
    });
    
    it('should enforce max listeners limit', () => {
      const limitedChannel = new Channel('limited-channel', { maxListeners: 2 });
      
      limitedChannel.subscribe('user:login', () => {});
      limitedChannel.subscribe('user:login', () => {});
      
      expect(() => {
        limitedChannel.subscribe('user:login', () => {});
      }).toThrow(BridgeError);
      
      try {
        limitedChannel.subscribe('user:login', () => {});
      } catch (error) {
        expect((error as BridgeError).code).toBe(BridgeErrorCode.SUBSCRIBE_FAILED);
      }
      
      limitedChannel.clear();
    });
  });
  
  describe('unsubscribe()', () => {
    it('should unsubscribe specific handler', () => {
      const handler = jest.fn();
      
      channel.subscribe('user:login', handler);
      channel.subscribe('user:login', jest.fn());
      
      expect(channel.listenerCount('user:login')).toBe(2);
      
      channel.unsubscribe('user:login', handler);
      
      expect(channel.listenerCount('user:login')).toBe(1);
    });
    
    it('should unsubscribe all handlers for event', () => {
      channel.subscribe('user:login', jest.fn());
      channel.subscribe('user:login', jest.fn());
      
      channel.unsubscribe('user:login');
      
      expect(channel.listenerCount('user:login')).toBe(0);
      expect(channel.hasListeners('user:login')).toBe(false);
    });
    
    it('should not throw error when unsubscribing non-existent event', () => {
      expect(() => {
        channel.unsubscribe('nonexistent' as any);
      }).not.toThrow();
    });
  });
  
  describe('hasListeners()', () => {
    it('should return true when listeners exist', () => {
      channel.subscribe('user:login', () => {});
      
      expect(channel.hasListeners('user:login')).toBe(true);
    });
    
    it('should return false when no listeners', () => {
      expect(channel.hasListeners('user:login')).toBe(false);
    });
    
    it('should check all events when no event specified', () => {
      channel.subscribe('user:login', () => {});
      
      expect(channel.hasListeners()).toBe(true);
    });
  });
  
  describe('listenerCount()', () => {
    it('should return correct count for specific event', () => {
      channel.subscribe('user:login', () => {});
      channel.subscribe('user:login', () => {});
      channel.subscribe('cart:updated', () => {});
      
      expect(channel.listenerCount('user:login')).toBe(2);
      expect(channel.listenerCount('cart:updated')).toBe(1);
    });
    
    it('should return total count when no event specified', () => {
      channel.subscribe('user:login', () => {});
      channel.subscribe('cart:updated', () => {});
      
      expect(channel.listenerCount()).toBe(2);
    });
  });
  
  describe('eventNames()', () => {
    it('should return all event names', () => {
      channel.subscribe('user:login', () => {});
      channel.subscribe('cart:updated', () => {});
      
      const names = channel.eventNames();
      
      expect(names).toContain('user:login');
      expect(names).toContain('cart:updated');
      expect(names).toHaveLength(2);
    });
  });
  
  describe('clear()', () => {
    it('should clear all listeners', () => {
      channel.subscribe('user:login', () => {});
      channel.subscribe('cart:updated', () => {});
      
      channel.clear();
      
      expect(channel.listenerCount()).toBe(0);
      expect(channel.eventNames()).toHaveLength(0);
    });
  });
  
  describe('getStats()', () => {
    it('should return correct statistics', () => {
      channel.subscribe('user:login', () => {});
      channel.publish('user:login', { userId: '123' });
      channel.publish('user:login', { userId: '456' });
      
      const stats = channel.getStats();
      
      expect(stats.publishCount).toBe(2);
      expect(stats.subscribeCount).toBe(1);
      expect(stats.listenerCount).toBe(1);
      expect(stats.eventCount).toBe(1);
    });
  });

  describe('profiler 注入', () => {
    it('should time dispatch when profiler injected', (done) => {
      const timed: Array<{ operation: string; module: string }> = [];
      const mockProfiler = {
        time<T>(operation: string, module: string, fn: () => T): T {
          timed.push({ operation, module });
          return fn();
        },
      };

      const profChannel = new Channel('auth', { profiler: mockProfiler });
      profChannel.subscribe('user:login', (payload) => {
        expect(payload.userId).toBe('123');
        // 调度段计时已记录（handler 异步执行不影响调度计时）
        expect(timed).toHaveLength(1);
        expect(timed[0].operation).toBe('publish:auth:user:login');
        expect(timed[0].module).toBe('bridge');
        done();
      });

      profChannel.publish('user:login', { userId: '123' });
    });

    it('should not time when profiler not injected (backward compatible)', (done) => {
      const plainChannel = new Channel('auth');
      plainChannel.subscribe('user:login', (payload) => {
        expect(payload.userId).toBe('123');
        done();
      });

      // 无 profiler：正常发布，无计时调用
      expect(() => plainChannel.publish('user:login', { userId: '123' })).not.toThrow();
    });

    it('should not time publish with no listeners', (done) => {
      const timed: string[] = [];
      const mockProfiler = {
        time<T>(operation: string, _module: string, fn: () => T): T {
          timed.push(operation);
          return fn();
        },
      };

      const emptyChannel = new Channel('empty', { profiler: mockProfiler });
      // 无监听器：早退路径不计时
      emptyChannel.publish('user:login', { userId: '123' });

      expect(timed).toHaveLength(0);
      done();
    });
  });

  describe('onError 注入', () => {
    it('should report handler errors via onError callback', (done) => {
      const reported: Array<{ error: Error; event: string }> = [];

      const errChannel = new Channel('auth', {
        errorHandler: 'log',
        onError: (error, event) => {
          reported.push({ error, event });
          expect(reported).toHaveLength(1);
          expect(reported[0].event).toBe('user:login');
          expect(reported[0].error.message).toBe('handler exploded');
          done();
        },
      });

      errChannel.subscribe('user:login', () => {
        throw new Error('handler exploded');
      });

      errChannel.publish('user:login', { userId: '123' });
    });

    it('should report handler error even with errorHandler=throw strategy', (done) => {
      const reported: string[] = [];

      const throwChannel = new Channel('auth', {
        errorHandler: 'throw',
        onError: (_error, event) => {
          reported.push(event);
        },
      });

      throwChannel.subscribe('user:login', () => {
        throw new Error('handler failed');
      });

      // onError 在 handleError 入口先上报，随后 errorHandler=throw 抛出 BridgeError
      // （异步 handler 中抛出的 BridgeError 成为 unhandled rejection，属既有行为；
      // 此处仅验证 onError 上报独立生效，不依赖 rejection 时序）
      const originalHandler = throwChannel['handleError']?.bind(throwChannel);
      void originalHandler;

      throwChannel.publish('user:login', { userId: '123' });

      setTimeout(() => {
        expect(reported).toEqual(['user:login']);
        done();
      }, 10);
    });

    it('should not break publish when onError callback throws', (done) => {
      const errChannel = new Channel('auth', {
        errorHandler: 'log',
        onError: () => {
          throw new Error('reporter broken');
        },
      });

      let handlerRan = false;
      errChannel.subscribe('user:login', () => {
        handlerRan = true;
        throw new Error('handler failed');
      });

      // onError 抛错被静默，publish 不中断
      expect(() => errChannel.publish('user:login', { userId: '123' })).not.toThrow();

      setTimeout(() => {
        expect(handlerRan).toBe(true);
        done();
      }, 10);
    });

    it('should wrap non-Error throws before reporting', (done) => {
      const reported: Error[] = [];

      const strChannel = new Channel('auth', {
        errorHandler: 'ignore',
        onError: (error) => {
          reported.push(error);
          expect(reported).toHaveLength(1);
          expect(reported[0]).toBeInstanceOf(Error);
          expect(reported[0].message).toBe('string failure');
          done();
        },
      });

      strChannel.subscribe('user:login', () => {
        // eslint-disable-next-line no-throw-literal
        throw 'string failure';
      });

      strChannel.publish('user:login', { userId: '123' });
    });
  });

  describe('事件回放（replay）', () => {
    it('should record events when replay enabled', () => {
      const recChannel = new Channel('chat', { replay: { enabled: true, maxSize: 10 } });

      recChannel.publish('message:new', { text: 'hello' });
      recChannel.publish('message:new', { text: 'world' });

      const recorded = recChannel.getRecordedEvents();
      expect(recorded).toHaveLength(2);
      expect(recorded[0].event).toBe('message:new');
      expect(recorded[0].payload).toEqual({ text: 'hello' });
      expect(recorded[1].payload).toEqual({ text: 'world' });
      // 序列号单调递增
      expect(recorded[0].sequence).toBeLessThan(recorded[1].sequence);
    });

    it('should not record when replay not enabled (backward compatible)', () => {
      const plainChannel = new Channel('chat');

      plainChannel.publish('message:new', { text: 'hello' });

      expect(plainChannel.getRecordedEvents()).toHaveLength(0);
      expect(plainChannel.isReplayEnabled()).toBe(false);
    });

    it('should record events published with no listeners', () => {
      // 核心需求：无监听器时发布的事件也能被后来的订阅者回放
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      recChannel.publish('message:new', { text: 'orphan' }); // 无监听器

      expect(recChannel.getRecordedEvents()).toHaveLength(1);
      expect(recChannel.getRecordedEvents()[0].payload).toEqual({ text: 'orphan' });
    });

    it('should replay recorded events to new subscriber (replay: true)', (done) => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      recChannel.publish('message:new', { text: 'msg1' });
      recChannel.publish('message:new', { text: 'msg2' });

      const received: string[] = [];
      recChannel.subscribe('message:new', (payload: any) => {
        received.push(payload.text);
        if (received.length === 2) {
          expect(received).toEqual(['msg1', 'msg2']); // 按录制顺序回放
          done();
        }
      }, { replay: true });
    });

    it('should replay only last N events (replay: number)', (done) => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      recChannel.publish('message:new', { text: 'msg1' });
      recChannel.publish('message:new', { text: 'msg2' });
      recChannel.publish('message:new', { text: 'msg3' });

      const received: string[] = [];
      recChannel.subscribe('message:new', (payload: any) => {
        received.push(payload.text);
        if (received.length === 2) {
          expect(received).toEqual(['msg2', 'msg3']); // 仅最近 2 条
          done();
        }
      }, { replay: 2 });
    });

    it('should not replay when subscribe without replay option', (done) => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      recChannel.publish('message:new', { text: 'msg1' });

      let callCount = 0;
      recChannel.subscribe('message:new', () => {
        callCount++;
      });

      // 无 replay 选项：不回放历史事件
      setTimeout(() => {
        expect(callCount).toBe(0);
        done();
      }, 10);
    });

    it('should not replay when replay option set but channel not enabled', (done) => {
      const plainChannel = new Channel('chat'); // 无 replay 配置

      plainChannel.publish('message:new', { text: 'msg1' });

      let callCount = 0;
      plainChannel.subscribe('message:new', () => {
        callCount++;
      }, { replay: true });

      setTimeout(() => {
        expect(callCount).toBe(0); // Channel 未启用录制：不回放
        done();
      }, 10);
    });

    it('should only replay events matching subscribed event name', (done) => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      recChannel.publish('message:new', { text: 'msg1' });
      recChannel.publish('message:read', { id: '1' }); // 不同事件
      recChannel.publish('message:new', { text: 'msg2' });

      const received: string[] = [];
      recChannel.subscribe('message:new', (payload: any) => {
        received.push(payload.text);
        if (received.length === 2) {
          expect(received).toEqual(['msg1', 'msg2']); // 仅 message:new
          done();
        }
      }, { replay: true });
    });

    it('should respect filter during replay', (done) => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      recChannel.publish('message:new', { text: 'keep', important: true });
      recChannel.publish('message:new', { text: 'drop', important: false });

      const received: string[] = [];
      recChannel.subscribe('message:new', (payload: any) => {
        received.push(payload.text);
      }, {
        replay: true,
        filter: (payload: any) => payload.important === true,
      });

      setTimeout(() => {
        expect(received).toEqual(['keep']); // filter 过滤掉 drop
        done();
      }, 10);
    });

    it('should respect once during replay (auto-unsubscribe after first)', (done) => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      recChannel.publish('message:new', { text: 'msg1' });
      recChannel.publish('message:new', { text: 'msg2' });

      const received: string[] = [];
      recChannel.subscribe('message:new', (payload: any) => {
        received.push(payload.text);
      }, { replay: true, once: true });

      setTimeout(() => {
        expect(received).toEqual(['msg1']); // once：仅回放第一条即取消
        expect(recChannel.listenerCount('message:new')).toBe(0); // 已自动取消
        done();
      }, 10);
    });

    it('should not replay to unsubscribed listener (cancel before microtask)', (done) => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      recChannel.publish('message:new', { text: 'msg1' });

      let callCount = 0;
      const handler = () => { callCount++; };
      const unsubscribe = recChannel.subscribe('message:new', handler, { replay: true });

      // 微任务执行前取消订阅：回放应跳过
      unsubscribe();

      setTimeout(() => {
        expect(callCount).toBe(0);
        done();
      }, 10);
    });

    it('should not replay to handler that throws (error handled, not crash)', (done) => {
      const recChannel = new Channel('chat', {
        replay: { enabled: true },
        errorHandler: 'ignore',
      });

      recChannel.publish('message:new', { text: 'msg1' });

      recChannel.subscribe('message:new', () => {
        throw new Error('replay handler failed');
      }, { replay: true });

      // 回放处理器抛错被 handleError 处理（ignore 策略静默），不崩溃
      setTimeout(() => {
        done();
      }, 10);
    });

    it('should bound recorded events by maxSize (ring buffer)', () => {
      const recChannel = new Channel('chat', { replay: { enabled: true, maxSize: 3 } });

      for (let i = 0; i < 5; i++) {
        recChannel.publish('message:new', { text: `msg${i}` });
      }

      const recorded = recChannel.getRecordedEvents();
      expect(recorded).toHaveLength(3);
      // 环形缓冲丢弃最旧：保留 msg2/msg3/msg4
      expect(recorded[0].payload).toEqual({ text: 'msg2' });
      expect(recorded[2].payload).toEqual({ text: 'msg4' });
    });

    it('should isolate recorded payload from later mutation', () => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      const payload = { text: 'hello', nested: { value: 1 } };
      recChannel.publish('message:new', payload);

      // 修改原载荷不应影响录制快照（深拷贝隔离）
      payload.text = 'mutated';
      payload.nested.value = 99;

      const recorded = recChannel.getRecordedEvents();
      expect(recorded[0].payload).toEqual({ text: 'hello', nested: { value: 1 } });
    });

    it('should isolate getRecordedEvents result from internal buffer', () => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      recChannel.publish('message:new', { text: 'hello' });

      const recorded = recChannel.getRecordedEvents();
      recorded[0].payload.text = 'mutated'; // 修改返回副本

      expect(recChannel.getRecordedEvents()[0].payload).toEqual({ text: 'hello' }); // 内部不受影响
    });

    it('should support limit in getRecordedEvents', () => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      for (let i = 0; i < 5; i++) {
        recChannel.publish('message:new', { text: `msg${i}` });
      }

      expect(recChannel.getRecordedEvents(2)).toHaveLength(2);
      expect(recChannel.getRecordedEvents(2)[0].payload).toEqual({ text: 'msg3' }); // 最近 2 条
      expect(recChannel.getRecordedEvents()).toHaveLength(5); // 不传 limit 返回全部
    });

    it('should clear recorded events on clearRecordedEvents()', () => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      recChannel.publish('message:new', { text: 'hello' });
      expect(recChannel.getRecordedEvents()).toHaveLength(1);

      recChannel.clearRecordedEvents();
      expect(recChannel.getRecordedEvents()).toHaveLength(0);
    });

    it('should deliver both replayed and live events (mixed replay + live)', (done) => {
      const recChannel = new Channel('chat', { replay: { enabled: true } });

      recChannel.publish('message:new', { text: 'history1' });

      const received: string[] = [];
      recChannel.subscribe('message:new', (payload: any) => {
        received.push(payload.text);
        if (received.length === 2) {
          // 两条都送达（回放 + 实时），顺序不强制：
          // 实时 publish 同步执行，回放经微任务调度，故 live1 确定性先于 history1。
          // 此处用集合语义断言，避免依赖同步/异步调度细节。
          expect(new Set(received)).toEqual(new Set(['history1', 'live1']));
          done();
        }
      }, { replay: true });

      recChannel.publish('message:new', { text: 'live1' }); // 订阅后的实时事件
    });
  });

  describe('事件中间件（middleware）', () => {
    it('should execute middleware in priority order', (done) => {
      const order: string[] = [];
      const mwChannel = new Channel('auth');

      mwChannel.useMiddleware('second', (_ctx) => { order.push('second'); }, 2);
      mwChannel.useMiddleware('first', (_ctx) => { order.push('first'); }, 1);
      mwChannel.useMiddleware('third', (_ctx) => { order.push('third'); }, 3);

      mwChannel.subscribe('user:login', () => {
        expect(order).toEqual(['first', 'second', 'third']);
        done();
      });

      mwChannel.publish('user:login', { userId: '123' });
    });

    it('should transform payload via middleware', (done) => {
      const mwChannel = new Channel('auth');

      // 转换中间件：统一附加时间戳
      mwChannel.useMiddleware('timestamp', (ctx) => {
        ctx.payload = { ...ctx.payload, _ts: 'fixed' };
      });

      mwChannel.subscribe('user:login', (payload: any) => {
        expect(payload._ts).toBe('fixed'); // 监听器收到转换后的载荷
        done();
      });

      mwChannel.publish('user:login', { userId: '123' });
    });

    it('should short-circuit pipeline when stopped', (done) => {
      const received: any[] = [];
      const mwChannel = new Channel('auth');

      // 短路中间件：拦截黑名单用户
      mwChannel.useMiddleware('blacklist', (ctx) => {
        if ((ctx.payload as any).userId === 'banned') ctx.stopped = true;
      });
      mwChannel.useMiddleware('logger', (_ctx) => {
        received.push('logger-ran'); // stopped 后不应执行
      });

      mwChannel.subscribe('user:login', (_payload) => {
        received.push('handler-ran'); // stopped 后不应执行
        done.fail('handler should not run for banned user');
      });

      mwChannel.publish('user:login', { userId: 'banned' });

      // 等待微任务确认短路生效
      setTimeout(() => {
        expect(received).toEqual([]); // logger 与 handler 均未执行
        done();
      }, 10);
    });

    it('should not short-circuit non-matching events', (done) => {
      const received: any[] = [];
      const mwChannel = new Channel('auth');

      mwChannel.useMiddleware('blacklist', (ctx) => {
        if ((ctx.payload as any).userId === 'banned') ctx.stopped = true;
      });

      mwChannel.subscribe('user:login', (payload) => {
        received.push(payload.userId);
        done();
      });

      mwChannel.publish('user:login', { userId: 'normal' }); // 非黑名单：正常分发
    });

    it('should support async middleware (pause pipeline)', (done) => {
      const order: string[] = [];
      const mwChannel = new Channel('auth');

      // 异步中间件：暂停管道直至 resolve
      mwChannel.useMiddleware('async-enrich', async (ctx) => {
        await new Promise((r) => setTimeout(r, 5));
        order.push('async-done');
        ctx.payload = { ...ctx.payload, enriched: true };
      });
      mwChannel.useMiddleware('sync-after', (_ctx) => {
        order.push('sync-after'); // 应在 async-done 之后执行
      });

      mwChannel.subscribe('user:login', (payload: any) => {
        expect(order).toEqual(['async-done', 'sync-after']); // 异步中间件顺序保证
        expect(payload.enriched).toBe(true);
        done();
      });

      mwChannel.publish('user:login', { userId: '123' });
    });

    it('should register middleware via config (initial list)', (done) => {
      const order: string[] = [];
      const mwChannel = new Channel('auth', {
        middleware: [
          { name: 'a', fn: (_ctx) => { order.push('a'); }, priority: 1 },
          { name: 'b', fn: (_ctx) => { order.push('b'); }, priority: 0 },
        ],
      });

      expect(mwChannel.getMiddleware().map((m) => m.name)).toEqual(['b', 'a']); // 按优先级排序

      mwChannel.subscribe('user:login', () => {
        expect(order).toEqual(['b', 'a']);
        done();
      });

      mwChannel.publish('user:login', { userId: '123' });
    });

    it('should override same-name middleware preserving priority', () => {
      const mwChannel = new Channel('auth');

      mwChannel.useMiddleware('logger', (_ctx) => {}, 5);
      mwChannel.useMiddleware('logger', (_ctx) => {}, 99); // 同名覆盖

      const middleware = mwChannel.getMiddleware();
      expect(middleware).toHaveLength(1);
      expect(middleware[0].priority).toBe(5); // 保留原优先级
    });

    it('should remove middleware via removeMiddleware', () => {
      const mwChannel = new Channel('auth');

      mwChannel.useMiddleware('temp', (_ctx) => {});
      expect(mwChannel.getMiddleware()).toHaveLength(1);

      const removed = mwChannel.removeMiddleware('temp');
      expect(removed).toBe(true);
      expect(mwChannel.getMiddleware()).toHaveLength(0);
      expect(mwChannel.removeMiddleware('nonexistent')).toBe(false);
    });

    it('should support unsubscribe via returned function', () => {
      const mwChannel = new Channel('auth');

      const off = mwChannel.useMiddleware('temp', (_ctx) => {});
      expect(mwChannel.getMiddleware()).toHaveLength(1);

      off(); // 返回的注销函数
      expect(mwChannel.getMiddleware()).toHaveLength(0);
    });

    it('should clear all middleware via clearMiddleware', () => {
      const mwChannel = new Channel('auth');

      mwChannel.useMiddleware('a', (_ctx) => {});
      mwChannel.useMiddleware('b', (_ctx) => {});
      expect(mwChannel.getMiddleware()).toHaveLength(2);

      mwChannel.clearMiddleware();
      expect(mwChannel.getMiddleware()).toHaveLength(0);
    });

    it('should handle middleware throwing error (short-circuit + handleError)', (done) => {
      const received: any[] = [];
      const mwChannel = new Channel('auth', { errorHandler: 'ignore' });

      mwChannel.useMiddleware('bad', (_ctx) => {
        throw new Error('middleware failed');
      });
      mwChannel.useMiddleware('after-bad', (_ctx) => {
        received.push('after-bad'); // 中间件抛错后应短路
      });

      mwChannel.subscribe('user:login', () => {
        received.push('handler'); // 短路后不应执行
        done.fail('handler should not run after middleware error');
      });

      mwChannel.publish('user:login', { userId: '123' });

      setTimeout(() => {
        expect(received).toEqual([]); // after-bad 与 handler 均未执行
        done();
      }, 10);
    });

    it('should record transformed payload when replay enabled', (done) => {
      const mwChannel = new Channel('chat', { replay: { enabled: true } });

      // 转换中间件：附加前缀
      mwChannel.useMiddleware('prefix', (ctx) => {
        ctx.payload = { ...ctx.payload, text: `[prefix]${ctx.payload.text}` };
      });

      mwChannel.publish('message:new', { text: 'hello' });

      // 回放应收到转换后的载荷
      const received: string[] = [];
      mwChannel.subscribe('message:new', (payload: any) => {
        received.push(payload.text);
        if (received.length === 1) {
          expect(received).toEqual(['[prefix]hello']); // 录制的是转换后的载荷
          done();
        }
      }, { replay: true });
    });

    it('should not record stopped events (replay skips short-circuited)', (done) => {
      const mwChannel = new Channel('chat', { replay: { enabled: true } });

      mwChannel.useMiddleware('block', (ctx) => {
        ctx.stopped = true; // 短路所有事件
      });

      mwChannel.publish('message:new', { text: 'blocked' });

      // 等待录制路径执行
      setTimeout(() => {
        expect(mwChannel.getRecordedEvents()).toHaveLength(0); // stopped 事件不录制
        done();
      }, 10);
    });

    it('should preserve v0.2.x sync semantics when no middleware', (done) => {
      // 无中间件：publish 保持同步分发（不引入微任务延迟）
      const plainChannel = new Channel('auth');
      let syncCalled = false;

      plainChannel.subscribe('user:login', () => {
        syncCalled = true; // 同步路径：handler 在 publish 调用栈内被发起
      });

      plainChannel.publish('user:login', { userId: '123' });

      // 无中间件时 processListener 在 dispatch 内同步发起（await handler 前的部分同步）
      // handler 本身若为同步函数则立即执行
      expect(syncCalled).toBe(true);
      done();
    });

    it('should work with middleware + replay + filter combined', (done) => {
      const mwChannel = new Channel('chat', { replay: { enabled: true } });

      mwChannel.useMiddleware('enrich', (ctx) => {
        ctx.payload = { ...ctx.payload, enriched: true };
      });

      mwChannel.publish('message:new', { text: 'msg1', important: true });
      mwChannel.publish('message:new', { text: 'msg2', important: false });

      const received: string[] = [];
      mwChannel.subscribe('message:new', (payload: any) => {
        received.push(payload.text);
        if (received.length === 1) {
          // filter 对转换后的载荷生效：仅 important=true 的 msg1 回放
          expect(received).toEqual(['msg1']);
          done();
        }
      }, {
        replay: true,
        filter: (payload: any) => payload.important === true,
      });
    });
  });
});