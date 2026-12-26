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
});