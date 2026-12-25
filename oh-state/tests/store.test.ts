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
});