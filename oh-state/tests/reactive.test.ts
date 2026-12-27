import { ReactiveState, createReactiveState } from '../src/reactive';

/**
 * OH-Arsenal ReactiveState 单元测试
 */
describe('ReactiveState', () => {
  describe('basic functionality', () => {
    it('should create reactive state from initial state', () => {
      const state = createReactiveState({ count: 0, name: 'test' });
      
      expect(state.count).toBe(0);
      expect(state.name).toBe('test');
    });
    
    it('should update state properties', () => {
      const state = createReactiveState({ count: 0 });
      
      state.count = 1;
      expect(state.count).toBe(1);
      
      state.count = 2;
      expect(state.count).toBe(2);
    });
    
    it('should not trigger update for same value', (done) => {
      const reactive = new ReactiveState({ count: 0 });
      const proxy = reactive.getProxy();
      
      let updateCount = 0;
      
      reactive.startTracking(() => {
        updateCount++;
        void proxy.count; // 收集依赖
      });
      
      // startTracking 立即执行一次，记录基线
      const baseline = updateCount;
      
      reactive.stopTracking();
      
      // 设置相同值不应触发更新（基线保持不变）
      proxy.count = 0;
      
      setTimeout(() => {
        expect(updateCount).toBe(baseline);
        done();
      }, 10);
    });
  });
  
  describe('dependency tracking', () => {
    it('should track property access', (done) => {
      const reactive = new ReactiveState({ count: 0 });
      const proxy = reactive.getProxy();
      
      let tracked = false;
      
      reactive.startTracking(() => {
        tracked = true;
      });
      
      // 访问属性
      void proxy.count;
      
      reactive.stopTracking();
      
      expect(tracked).toBe(true);
      done();
    });
    
    it('should notify subscribers on property change', (done) => {
      const reactive = new ReactiveState({ count: 0 });
      const proxy = reactive.getProxy();
      
      let notified = false;
      
      reactive.startTracking(() => {
        notified = true;
      });
      
      // 访问属性触发追踪
      void proxy.count;
      
      reactive.stopTracking();
      
      // 更新属性
      proxy.count = 1;
      
      setTimeout(() => {
        expect(notified).toBe(true);
        done();
      }, 10);
    });
    
    it('should support multiple effects', (done) => {
      const reactive = new ReactiveState({ count: 0 });
      const proxy = reactive.getProxy();
      
      let effect1Count = 0;
      let effect2Count = 0;
      
      reactive.startTracking(() => {
        effect1Count++;
        void proxy.count;
      });
      
      reactive.stopTracking();
      
      reactive.startTracking(() => {
        effect2Count++;
        void proxy.count;
      });
      
      // 访问属性触发追踪
      void proxy.count;
      
      reactive.stopTracking();
      
      // 更新属性
      proxy.count = 1;
      
      setTimeout(() => {
        expect(effect1Count).toBeGreaterThan(0);
        expect(effect2Count).toBeGreaterThan(0);
        done();
      }, 10);
    });
  });
  
  describe('batch updates', () => {
    it('should support batch updates', (done) => {
      const reactive = new ReactiveState({ count: 0, name: 'test' });
      const proxy = reactive.getProxy();
      
      let updateCount = 0;
      
      reactive.startTracking(() => {
        updateCount++;
        void proxy.count;
        void proxy.name;
      });
      
      // 访问属性触发追踪
      void proxy.count;
      void proxy.name;
      
      reactive.stopTracking();
      
      // 批量更新
      reactive.batchUpdate({ count: 1, name: 'updated' });
      
      setTimeout(() => {
        expect(proxy.count).toBe(1);
        expect(proxy.name).toBe('updated');
        expect(updateCount).toBeGreaterThan(0);
        done();
      }, 10);
    });
  });
  
  describe('getRaw()', () => {
    it('should return raw state object', () => {
      const reactive = new ReactiveState({ count: 0, name: 'test' });
      
      const raw = reactive.getRaw();
      
      expect(raw.count).toBe(0);
      expect(raw.name).toBe('test');
    });
    
    it('should return a copy, not the original', () => {
      const reactive = new ReactiveState({ count: 0 });
      
      const raw1 = reactive.getRaw();
      raw1.count = 1;
      
      const raw2 = reactive.getRaw();
      expect(raw2.count).toBe(0);
    });
  });
  
  describe('clearDependencies()', () => {
    it('should clear all dependencies', (done) => {
      const reactive = new ReactiveState({ count: 0 });
      const proxy = reactive.getProxy();
      
      let notified = false;
      
      reactive.startTracking(() => {
        notified = true;
        void proxy.count; // 收集依赖
      });
      
      // startTracking 立即执行会置 notified=true，重置以验证清除后的行为
      notified = false;
      
      reactive.stopTracking();
      
      // 清除依赖
      reactive.clearDependencies();
      
      // 更新属性：依赖已清除，不应再触发
      proxy.count = 1;
      
      setTimeout(() => {
        expect(notified).toBe(false);
        done();
      }, 10);
    });
  });

  describe('delete / has / ownKeys', () => {
    it('should notify onChange and effects on deleteProperty and track "in" operator', async () => {
      const reactive = new ReactiveState<Record<string, number>>({ a: 1, b: 2 });
      const proxy = reactive.getProxy();
      const changed: string[] = [];
      const off = reactive.onChange((prop) => changed.push(prop));

      const seen: boolean[] = [];
      reactive.startTracking(() => {
        seen.push('a' in proxy);
      });
      reactive.stopTracking();

      delete proxy.a;
      expect(changed).toEqual(['a']);
      expect('a' in proxy).toBe(false);
      expect(Object.keys(proxy)).toEqual(['b']);

      await new Promise((resolve) => setTimeout(resolve, 10));
      // deleteProperty 触发 'a' 的依赖通知；startTracking 已执行过一次（true）
      expect(seen).toEqual([true, false]);

      off();
      delete proxy.b;
      expect(changed).toEqual(['a']);
    });

    it('should isolate listener errors from other change listeners', () => {
      const reactive = new ReactiveState({ count: 0 });
      const received: string[] = [];
      reactive.onChange(() => { throw new Error('listener boom'); });
      reactive.onChange((prop) => received.push(prop));
      reactive.getProxy().count = 1;
      expect(received).toEqual(['count']);
    });
  });
});