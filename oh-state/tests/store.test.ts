import { defineStore, StoreImpl } from '../src/store';
import { StateError, StateErrorCode } from '../src/types';

/**
 * OH-Arsenal Store 单元测试
 */
describe('Store', () => {
  describe('defineStore()', () => {
    it('should create a store with basic state', () => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 })
      });
      
      expect(store).toBeInstanceOf(StoreImpl);
      expect(store.name).toBe('counter');
      expect(store.state.count).toBe(0);
    });
    
    it('should create a store with actions', () => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        actions: {
          increment(this: any) {
            this.state.count++;
          },
          decrement(this: any) {
            this.state.count--;
          }
        }
      });
      
      expect(store.getActions()).toEqual(['increment', 'decrement']);
      
      store.callAction('increment');
      expect(store.state.count).toBe(1);
      
      store.callAction('decrement');
      expect(store.state.count).toBe(0);
    });
    
    it('should create a store with getters', () => {
      const store = defineStore('counter', {
        state: () => ({ count: 5 }),
        getters: {
          doubleCount(this: any) {
            return this.state.count * 2;
          },
          isPositive(this: any) {
            return this.state.count > 0;
          }
        }
      });
      
      expect(store.getGetters()).toEqual(['doubleCount', 'isPositive']);
      expect(store.getGetter('doubleCount')).toBe(10);
      expect(store.getGetter('isPositive')).toBe(true);
    });
    
    it('should throw error when calling non-existent action', () => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 })
      });
      
      expect(() => {
        store.callAction('nonexistent');
      }).toThrow(StateError);
      
      try {
        store.callAction('nonexistent');
      } catch (error) {
        expect((error as StateError).code).toBe(StateErrorCode.ACTION_NOT_FOUND);
      }
    });
    
    it('should throw error when accessing non-existent getter', () => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 })
      });
      
      expect(() => {
        store.getGetter('nonexistent');
      }).toThrow(StateError);
      
      try {
        store.getGetter('nonexistent');
      } catch (error) {
        expect((error as StateError).code).toBe(StateErrorCode.GETTER_NOT_FOUND);
      }
    });
  });
  
  describe('state management', () => {
    it('should update state reactively', (done) => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 })
      });
      
      // 订阅状态变化
      store.subscribe((state) => {
        expect(state.count).toBe(1);
        done();
      });
      
      // 更新状态
      (store.state as any).count = 1;
    });
    
    it('should reset state to initial value', () => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 })
      });
      
      (store.state as any).count = 10;
      expect(store.state.count).toBe(10);
      
      store.reset();
      expect(store.state.count).toBe(0);
    });
    
    it('should support multiple subscribers', (done) => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 })
      });
      
      let callCount = 0;
      
      store.subscribe(() => {
        callCount++;
        if (callCount === 2) done();
      });
      
      store.subscribe(() => {
        callCount++;
        if (callCount === 2) done();
      });
      
      (store.state as any).count = 1;
    });
    
    it('should support unsubscribe', (done) => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 })
      });
      
      let callCount = 0;
      const unsubscribe = store.subscribe(() => {
        callCount++;
      });
      
      (store.state as any).count = 1;
      // 等待微任务队列执行
      setTimeout(() => {
        expect(callCount).toBe(1);
        
        unsubscribe();
        (store.state as any).count = 2;
        
        setTimeout(() => {
          expect(callCount).toBe(1); // 不再触发
          done();
        }, 10);
      }, 10);
    });
    
    it('should support immediate subscription', () => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 })
      });
      
      let immediateCall = false;
      
      store.subscribe((state) => {
        immediateCall = true;
        expect(state.count).toBe(0);
      }, { immediate: true });
      
      expect(immediateCall).toBe(true);
    });
  });
  
  describe('actions', () => {
    it('should support synchronous actions', () => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        actions: {
          increment(this: any) {
            this.state.count++;
          }
        }
      });
      
      store.callAction('increment');
      expect(store.state.count).toBe(1);
      
      store.callAction('increment');
      expect(store.state.count).toBe(2);
    });
    
    it('should support async actions', async () => {
      const store = defineStore('counter', {
        state: () => ({ count: 0, loading: false }),
        actions: {
          async incrementAsync(this: any) {
            this.state.loading = true;
            await new Promise(resolve => setTimeout(resolve, 10));
            this.state.count++;
            this.state.loading = false;
          }
        }
      });
      
      await store.callAction('incrementAsync');
      expect(store.state.count).toBe(1);
      expect(store.state.loading).toBe(false);
    });
    
    it('should support actions with arguments', () => {
      const store = defineStore('todo', {
        state: () => ({ items: [] as string[] }),
        actions: {
          addItem(this: any, item: string) {
            this.state.items.push(item);
          },
          removeItem(this: any, index: number) {
            this.state.items.splice(index, 1);
          }
        }
      });
      
      store.callAction('addItem', 'Task 1');
      store.callAction('addItem', 'Task 2');
      expect(store.state.items).toEqual(['Task 1', 'Task 2']);
      
      store.callAction('removeItem', 0);
      expect(store.state.items).toEqual(['Task 2']);
    });
  });
  
  describe('getters', () => {
    it('should support computed getters', () => {
      const store = defineStore('cart', {
        state: () => ({
          items: [
            { price: 10, quantity: 2 },
            { price: 20, quantity: 1 }
          ]
        }),
        getters: {
          totalPrice(this: any) {
            return this.state.items.reduce((sum: number, item: any) => 
              sum + item.price * item.quantity, 0
            );
          },
          itemCount(this: any) {
            return this.state.items.length;
          }
        }
      });
      
      expect(store.getGetter('totalPrice')).toBe(40);
      expect(store.getGetter('itemCount')).toBe(2);
    });
    
    it('should support chained getters', () => {
      const store = defineStore('math', {
        state: () => ({ x: 2, y: 3 }),
        getters: {
          sum(this: any) {
            return this.state.x + this.state.y;
          },
          product(this: any) {
            return this.state.x * this.state.y;
          },
          combined(this: any) {
            return this.getGetter('sum') + this.getGetter('product');
          }
        }
      });
      
      expect(store.getGetter('sum')).toBe(5);
      expect(store.getGetter('product')).toBe(6);
      expect(store.getGetter('combined')).toBe(11);
    });
  });

  describe('profiler 注入', () => {
    it('should time callAction when profiler injected', () => {
      const timed: Array<{ operation: string; module: string }> = [];
      const mockProfiler = {
        time<T>(operation: string, module: string, fn: () => T): T {
          timed.push({ operation, module });
          return fn();
        },
      };

      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        actions: {
          increment(this: any) {
            this.state.count++;
          },
        },
        profiler: mockProfiler,
      });

      store.callAction('increment');

      expect(store.state.count).toBe(1);
      expect(timed).toHaveLength(1);
      expect(timed[0].operation).toBe('callAction:increment');
      expect(timed[0].module).toBe('state');
    });

    it('should not time when profiler not injected (backward compatible)', () => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        actions: {
          increment(this: any) {
            this.state.count++;
          },
        },
      });

      store.callAction('increment');

      expect(store.state.count).toBe(1);
      // 无 profiler：正常执行，无计时调用（行为与 v0.1.x 一致）
    });

    it('should record even when action throws (profiler time uses finally)', () => {
      const timed: string[] = [];
      const mockProfiler = {
        time<T>(operation: string, _module: string, fn: () => T): T {
          try {
            return fn();
          } finally {
            timed.push(operation);
          }
        },
      };

      const store = defineStore('broken', {
        state: () => ({ count: 0 }),
        actions: {
          fail() {
            throw new Error('action failed');
          },
        },
        profiler: mockProfiler,
      });

      expect(() => store.callAction('fail')).toThrow('action failed');
      expect(timed).toEqual(['callAction:fail']);
    });
  });

  describe('onError 注入', () => {
    it('should report action errors via onError callback', () => {
      const reported: Array<{ error: Error; actionName: string }> = [];

      const store = defineStore('broken', {
        state: () => ({ count: 0 }),
        actions: {
          fail() {
            throw new Error('action exploded');
          },
        },
        onError: (error, actionName) => {
          reported.push({ error, actionName });
        },
      });

      expect(() => store.callAction('fail')).toThrow('action exploded');

      expect(reported).toHaveLength(1);
      expect(reported[0].actionName).toBe('fail');
      expect(reported[0].error.message).toBe('action exploded');
    });

    it('should not report expected StateError (action not found)', () => {
      const reported: string[] = [];

      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        actions: {
          increment(this: any) {
            this.state.count++;
          },
        },
        onError: (_error, actionName) => {
          reported.push(actionName);
        },
      });

      // action 未找到属预期错误（StateError 在 callAction 入口拦截），不应上报
      expect(() => store.callAction('nonexistent')).toThrow(StateError);

      expect(reported).toHaveLength(0);
    });

    it('should not break callAction when onError callback throws', () => {
      const store = defineStore('broken', {
        state: () => ({ count: 0 }),
        actions: {
          fail() {
            throw new Error('action failed');
          },
        },
        onError: () => {
          throw new Error('reporter broken');
        },
      });

      // onError 抛错被静默，callAction 仍正常抛出原始错误
      expect(() => store.callAction('fail')).toThrow('action failed');
    });

    it('should wrap non-Error throws before reporting', () => {
      const reported: Error[] = [];

      const store = defineStore('string-thrower', {
        state: () => ({ count: 0 }),
        actions: {
          fail() {
            // eslint-disable-next-line no-throw-literal
            throw 'string failure';
          },
        },
        onError: (error) => {
          reported.push(error);
        },
      });

      expect(() => store.callAction('fail')).toThrow();

      expect(reported).toHaveLength(1);
      expect(reported[0]).toBeInstanceOf(Error);
      expect(reported[0].message).toBe('string failure');
    });

    it('should work with both profiler and onError injected', () => {
      const timed: string[] = [];
      const reported: string[] = [];

      const store = defineStore('combo', {
        state: () => ({ count: 0 }),
        actions: {
          fail() {
            throw new Error('combo failure');
          },
        },
        profiler: {
          time<T>(operation: string, _module: string, fn: () => T): T {
            try {
              return fn();
            } finally {
              timed.push(operation);
            }
          },
        },
        onError: (_error, actionName) => {
          reported.push(actionName);
        },
      });

      expect(() => store.callAction('fail')).toThrow('combo failure');

      // profiler 计时 + onError 上报同时生效
      expect(timed).toEqual(['callAction:fail']);
      expect(reported).toEqual(['fail']);
    });
  });

  describe('persistor 委托注入', () => {
    /**
     * Mock Persistor（模拟 oh-persist Persistor 的 PersistorLike 接口）
     */
    class MockPersistor {
      public store: Map<string, any> = new Map();
      public persistCalls: Array<{ state: any; immediate?: boolean }> = [];
      public loadCalls = 0;
      public clearCalls = 0;
      public failOn: 'none' | 'persist' | 'load' | 'clear' = 'none';

      async persist(state: any, immediate?: boolean): Promise<void> {
        this.persistCalls.push({ state, immediate });
        if (this.failOn === 'persist') throw new Error('persist failed');
        this.store.set('__last__', state);
      }

      async load<T>(): Promise<T | null> {
        this.loadCalls++;
        if (this.failOn === 'load') throw new Error('load failed');
        return (this.store.get('__last__') as T) ?? null;
      }

      async clear(): Promise<void> {
        this.clearCalls++;
        if (this.failOn === 'clear') throw new Error('clear failed');
        this.store.clear();
      }
    }

    it('should delegate persist to injected persistor', async () => {
      const mock = new MockPersistor();
      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        persist: {
          adapter: 'preferences',
          key: 'counter_store',
          persistor: () => mock,
        },
      });

      // 通过 state 修改触发 getPersistState（无 actions 定义，直接改状态后 persist）
      (store.state as any).count = 5;
      await store.persist();

      expect(mock.persistCalls).toHaveLength(1);
      expect(mock.persistCalls[0].state).toEqual({ count: 5 });
      expect(mock.persistCalls[0].immediate).toBe(true);
    });

    it('should delegate load to injected persistor and restore state', async () => {
      const mock = new MockPersistor();
      mock.store.set('__last__', { count: 42 });

      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        persist: {
          adapter: 'preferences',
          key: 'counter_store',
          persistor: () => mock,
        },
      });

      await store.load();

      expect(mock.loadCalls).toBe(1);
      expect((store.state as any).count).toBe(42); // 状态已还原
    });

    it('should notify subscribers on load restore (without history push)', async () => {
      const mock = new MockPersistor();
      mock.store.set('__last__', { count: 99 });

      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        history: { maxSize: 10 }, // 启用历史验证 load 不推入
        persist: {
          adapter: 'preferences',
          key: 'counter_store',
          persistor: () => mock,
        },
      });

      const states: number[] = [];
      store.subscribe((s: any) => states.push(s.count));

      await store.load();
      await new Promise((r) => setTimeout(r, 10)); // 等待微任务调度

      expect((store.state as any).count).toBe(99);
      expect(states).toContain(99); // 订阅者收到还原通知
      // load 不推入历史（historyCount 仍为初始 1）
      expect(store.historyCount()).toBe(1);
    });

    it('should delegate clear to injected persistor', async () => {
      const mock = new MockPersistor();
      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        persist: {
          adapter: 'preferences',
          key: 'counter_store',
          persistor: () => mock,
        },
      });

      await store.clear();

      expect(mock.clearCalls).toBe(1);
    });

    it('should not fail on clear when persistor throws (silent)', async () => {
      const mock = new MockPersistor();
      mock.failOn = 'clear';
      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        persist: {
          adapter: 'preferences',
          key: 'counter_store',
          persistor: () => mock,
        },
      });

      // clear 静默失败（与 v0.2.x 语义一致）
      await expect(store.clear()).resolves.toBeUndefined();
    });

    it('should throw StateError when persistor.persist fails', async () => {
      const mock = new MockPersistor();
      mock.failOn = 'persist';
      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        persist: {
          adapter: 'preferences',
          key: 'counter_store',
          persistor: () => mock,
        },
      });

      await expect(store.persist()).rejects.toThrow(StateError);
    });

    it('should throw StateError when persistor.load fails', async () => {
      const mock = new MockPersistor();
      mock.failOn = 'load';
      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        persist: {
          adapter: 'preferences',
          key: 'counter_store',
          persistor: () => mock,
        },
      });

      await expect(store.load()).rejects.toThrow(StateError);
    });

    it('should throw StateError when persist not configured', async () => {
      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        // 无 persist 配置
      });

      await expect(store.persist()).rejects.toThrow(StateError);
      await expect(store.load()).rejects.toThrow(StateError);
    });

    it('should use built-in simplified path when no persistor injected', async () => {
      // 有 persist 配置但无 persistor 工厂：内置简化路径（仅日志，不委托）
      const store = defineStore('counter', {
        state: () => ({ count: 0 }),
        persist: {
          adapter: 'preferences',
          key: 'counter_store',
          // 无 persistor
        },
      });

      // persist/load 正常完成（内置路径仅日志）
      await expect(store.persist()).resolves.toBeUndefined();
      await expect(store.load()).resolves.toBeUndefined();
      // 状态未变（内置路径不还原）
      expect((store.state as any).count).toBe(0);
    });

    it('should pass pick-filtered state to persistor (getPersistState integration)', async () => {
      const mock = new MockPersistor();
      const store = defineStore('user', {
        state: () => ({ token: 'secret', theme: 'dark', language: 'zh' }),
        persist: {
          adapter: 'preferences',
          key: 'user_store',
          pick: ['theme', 'language'], // 仅持久化指定字段
          persistor: () => mock,
        },
      });

      await store.persist();

      expect(mock.persistCalls).toHaveLength(1);
      // getPersistState 按 pick 过滤：仅 theme/language 传给 persistor
      expect(mock.persistCalls[0].state).toEqual({ theme: 'dark', language: 'zh' });
      expect(mock.persistCalls[0].state).not.toHaveProperty('token');
    });
  });
});