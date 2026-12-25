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
});