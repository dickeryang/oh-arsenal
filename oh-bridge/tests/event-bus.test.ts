import { EventBus, createEventBus } from '../src/event-bus';

/**
 * OH-Arsenal EventBus 单元测试
 */
describe('EventBus', () => {
  let eventBus: EventBus;
  
  beforeEach(() => {
    eventBus = createEventBus();
  });
  
  afterEach(() => {
    eventBus.clear();
  });
  
  describe('createEventBus()', () => {
    it('should create EventBus instance', () => {
      expect(eventBus).toBeInstanceOf(EventBus);
    });
    
    it('should create EventBus with custom config', () => {
      const customBus = createEventBus({ debug: true });
      
      expect(customBus).toBeInstanceOf(EventBus);
      customBus.clear();
    });
  });
  
  describe('channel()', () => {
    it('should create new channel', () => {
      const channel = eventBus.channel('auth');
      
      expect(channel).toBeDefined();
      expect(channel.name).toBe('auth');
      expect(eventBus.hasChannel('auth')).toBe(true);
    });
    
    it('should return existing channel', () => {
      const channel1 = eventBus.channel('auth');
      const channel2 = eventBus.channel('auth');
      
      expect(channel1).toBe(channel2);
    });
    
    it('should create multiple channels', () => {
      const authChannel = eventBus.channel('auth');
      const cartChannel = eventBus.channel('cart');
      
      expect(authChannel).not.toBe(cartChannel);
      expect(eventBus.getChannelNames()).toEqual(['auth', 'cart']);
    });
    
    it('should pass config to channel', () => {
      const channel = eventBus.channel('auth', { maxListeners: 10 });
      
      expect(channel).toBeDefined();
    });
  });
  
  describe('getChannel()', () => {
    it('should return channel by name', () => {
      const channel = eventBus.channel('auth');
      const retrieved = eventBus.getChannel('auth');
      
      expect(retrieved).toBe(channel);
    });
    
    it('should return undefined for non-existent channel', () => {
      const retrieved = eventBus.getChannel('nonexistent');
      
      expect(retrieved).toBeUndefined();
    });
  });
  
  describe('hasChannel()', () => {
    it('should return true for existing channel', () => {
      eventBus.channel('auth');
      
      expect(eventBus.hasChannel('auth')).toBe(true);
    });
    
    it('should return false for non-existent channel', () => {
      expect(eventBus.hasChannel('nonexistent')).toBe(false);
    });
  });
  
  describe('removeChannel()', () => {
    it('should remove existing channel', () => {
      eventBus.channel('auth');
      
      const removed = eventBus.removeChannel('auth');
      
      expect(removed).toBe(true);
      expect(eventBus.hasChannel('auth')).toBe(false);
    });
    
    it('should return false for non-existent channel', () => {
      const removed = eventBus.removeChannel('nonexistent');
      
      expect(removed).toBe(false);
    });
    
    it('should clear channel listeners when removing', () => {
      const channel = eventBus.channel('auth');
      channel.subscribe('user:login', () => {});
      
      expect(channel.listenerCount()).toBe(1);
      
      eventBus.removeChannel('auth');
      
      expect(channel.listenerCount()).toBe(0);
    });
  });
  
  describe('getChannelNames()', () => {
    it('should return all channel names', () => {
      eventBus.channel('auth');
      eventBus.channel('cart');
      eventBus.channel('order');
      
      const names = eventBus.getChannelNames();
      
      expect(names).toHaveLength(3);
      expect(names).toContain('auth');
      expect(names).toContain('cart');
      expect(names).toContain('order');
    });
    
    it('should return empty array when no channels', () => {
      const names = eventBus.getChannelNames();
      
      expect(names).toHaveLength(0);
    });
  });
  
  describe('clear()', () => {
    it('should clear all channels', () => {
      const channel1 = eventBus.channel('auth');
      const channel2 = eventBus.channel('cart');
      
      channel1.subscribe('user:login', () => {});
      channel2.subscribe('cart:updated', () => {});
      
      eventBus.clear();
      
      expect(eventBus.getChannelNames()).toHaveLength(0);
      expect(channel1.listenerCount()).toBe(0);
      expect(channel2.listenerCount()).toBe(0);
    });
  });
  
  describe('getStats()', () => {
    it('should return correct statistics', () => {
      const authChannel = eventBus.channel('auth');
      const cartChannel = eventBus.channel('cart');
      
      authChannel.subscribe('user:login', () => {});
      cartChannel.subscribe('cart:updated', () => {});
      
      authChannel.publish('user:login', { userId: '123' });
      cartChannel.publish('cart:updated', { itemCount: 5 });
      
      const stats = eventBus.getStats();
      
      expect(stats.channelCount).toBe(2);
      expect(stats.publishCount).toBe(2);
      expect(stats.subscribeCount).toBe(2);
    });
    
    it('should return zero stats when no channels', () => {
      const stats = eventBus.getStats();
      
      expect(stats.channelCount).toBe(0);
      expect(stats.publishCount).toBe(0);
      expect(stats.subscribeCount).toBe(0);
    });
  });
  
  describe('integration', () => {
    it('should support cross-channel communication pattern', (done) => {
      const authChannel = eventBus.channel<{ 'user:login': { userId: string } }>('auth');
      const cartChannel = eventBus.channel<{ 'cart:updated': { itemCount: number } }>('cart');
      
      // 监听 auth 事件，发布 cart 事件
      authChannel.subscribe('user:login', (payload) => {
        expect(payload.userId).toBe('123');
        cartChannel.publish('cart:updated', { itemCount: 5 });
      });
      
      // 监听 cart 事件
      cartChannel.subscribe('cart:updated', (payload) => {
        expect(payload.itemCount).toBe(5);
        done();
      });
      
      // 触发 auth 事件
      authChannel.publish('user:login', { userId: '123' });
    });
    
    it('should isolate channels from each other', () => {
      const authChannel = eventBus.channel('auth');
      const cartChannel = eventBus.channel('cart');
      
      authChannel.subscribe('user:login', () => {});
      cartChannel.subscribe('cart:updated', () => {});
      
      // auth channel 不应收到 cart 事件
      expect(authChannel.hasListeners('cart:updated')).toBe(false);
      expect(cartChannel.hasListeners('user:login')).toBe(false);
    });
  });
});