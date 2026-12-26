import { Container } from '../src/container';
import { InjectError, InjectErrorCode } from '../src/types';
import { Logger, LogLevel } from '../../oh-core/src';

/**
 * OH-Arsenal Container 单元测试
 */
describe('Container', () => {
  let container: Container;
  
  beforeEach(() => {
    container = new Container();
  });
  
  afterEach(() => {
    container.clear();
  });
  
  describe('register()', () => {
    it('should register a provider successfully', () => {
      container.register('database', () => new MockDatabase(), 'singleton');
      
      expect(container.has('database')).toBe(true);
      expect(container.getStats().providerCount).toBe(1);
    });
    
    it('should throw error when provider already exists', () => {
      container.register('database', () => new MockDatabase());
      
      expect(() => {
        container.register('database', () => new MockDatabase());
      }).toThrow(InjectError);
    });
    
    it('should register with dependencies', () => {
      container.register('config', () => new MockConfig());
      container.register('database', () => new MockDatabase(), 'transient', ['config']);
      
      expect(container.has('database')).toBe(true);
    });
    
    it('should use transient scope by default', () => {
      container.register('service', () => new MockService());
      
      const service1 = container.resolve('service');
      const service2 = container.resolve('service');
      
      expect(service1).not.toBe(service2);
    });
  });
  
  describe('resolve()', () => {
    it('should resolve a registered provider', () => {
      container.register('database', () => new MockDatabase(), 'singleton');
      
      const db = container.resolve<MockDatabase>('database');
      
      expect(db).toBeInstanceOf(MockDatabase);
    });
    
    it('should throw error when provider not found', () => {
      expect(() => {
        container.resolve('nonexistent');
      }).toThrow(InjectError);
      
      try {
        container.resolve('nonexistent');
      } catch (error) {
        expect(error).toBeInstanceOf(InjectError);
        expect((error as InjectError).code).toBe(InjectErrorCode.PROVIDER_NOT_FOUND);
      }
    });
    
    it('should return same instance for singleton scope', () => {
      container.register('database', () => new MockDatabase(), 'singleton');
      
      const db1 = container.resolve<MockDatabase>('database');
      const db2 = container.resolve<MockDatabase>('database');
      
      expect(db1).toBe(db2);
      expect(container.getStats().instanceCount).toBe(1);
    });
    
    it('should return new instance for transient scope', () => {
      container.register('service', () => new MockService(), 'transient');
      
      const service1 = container.resolve<MockService>('service');
      const service2 = container.resolve<MockService>('service');
      
      expect(service1).not.toBe(service2);
      expect(container.getStats().instanceCount).toBe(0);
    });
    
    it('should detect circular dependency', () => {
      container.register('a', () => {
        return container.resolve('b');
      });
      container.register('b', () => {
        return container.resolve('a');
      });
      
      expect(() => {
        container.resolve('a');
      }).toThrow(InjectError);
      
      try {
        container.resolve('a');
      } catch (error) {
        expect((error as InjectError).code).toBe(InjectErrorCode.CIRCULAR_DEPENDENCY);
      }
    });
    
    it('should wrap factory errors', () => {
      container.register('failing', () => {
        throw new Error('Factory failed');
      });
      
      try {
        container.resolve('failing');
      } catch (error) {
        expect(error).toBeInstanceOf(InjectError);
        expect((error as InjectError).code).toBe(InjectErrorCode.FACTORY_ERROR);
      }
    });
    
    it('should update stats correctly', () => {
      container.register('database', () => new MockDatabase(), 'singleton');
      
      container.resolve('database');
      container.resolve('database');
      
      const stats = container.getStats();
      expect(stats.resolveCount).toBe(2);
      expect(stats.cacheHitRate).toBe(0.5); // 1 cache hit out of 2 resolves
    });
  });
  
  describe('resolveBatch()', () => {
    it('should resolve multiple providers', () => {
      container.register('config', () => new MockConfig());
      container.register('database', () => new MockDatabase());
      container.register('service', () => new MockService());
      
      const results = container.resolveBatch(['config', 'database', 'service']);
      
      expect(results).toHaveLength(3);
      expect(results[0]).toBeInstanceOf(MockConfig);
      expect(results[1]).toBeInstanceOf(MockDatabase);
      expect(results[2]).toBeInstanceOf(MockService);
    });
  });
  
  describe('has()', () => {
    it('should return true for registered provider', () => {
      container.register('database', () => new MockDatabase());
      
      expect(container.has('database')).toBe(true);
    });
    
    it('should return false for unregistered provider', () => {
      expect(container.has('nonexistent')).toBe(false);
    });
  });
  
  describe('unregister()', () => {
    it('should unregister a provider', () => {
      container.register('database', () => new MockDatabase());
      
      const removed = container.unregister('database');
      
      expect(removed).toBe(true);
      expect(container.has('database')).toBe(false);
      expect(container.getStats().providerCount).toBe(0);
    });
    
    it('should return false for unregistered provider', () => {
      const removed = container.unregister('nonexistent');
      
      expect(removed).toBe(false);
    });
    
    it('should clear cached instances when unregistering', () => {
      container.register('database', () => new MockDatabase(), 'singleton');
      container.resolve('database');
      
      expect(container.getStats().instanceCount).toBe(1);
      
      container.unregister('database');
      
      expect(container.getStats().instanceCount).toBe(0);
    });
  });
  
  describe('clear()', () => {
    it('should clear all providers and instances', () => {
      container.register('database', () => new MockDatabase(), 'singleton');
      container.register('service', () => new MockService());
      container.resolve('database');
      
      container.clear();
      
      expect(container.has('database')).toBe(false);
      expect(container.has('service')).toBe(false);
      expect(container.getStats().providerCount).toBe(0);
      expect(container.getStats().instanceCount).toBe(0);
    });
  });
  
  describe('debug mode', () => {
    it('should log when debug mode is enabled', () => {
      // Logger 迁移后 debug 级日志走 console.debug，需显式调低级别
      const prevLevel = Logger.getLevel();
      Logger.setLevel(LogLevel.debug);

      const consoleSpy = jest.spyOn(console, 'debug').mockImplementation();

      const debugContainer = new Container({ enableDebug: true });
      debugContainer.register('database', () => new MockDatabase());
      debugContainer.resolve('database');

      expect(consoleSpy).toHaveBeenCalled();

      consoleSpy.mockRestore();
      Logger.setLevel(prevLevel);
      debugContainer.clear();
    });
  });

  describe('profiler 注入', () => {
    it('should time factory execution when profiler injected', () => {
      const timed: Array<{ operation: string; module: string }> = [];
      const mockProfiler = {
        time<T>(operation: string, module: string, fn: () => T): T {
          timed.push({ operation, module });
          return fn();
        },
      };

      const container = new Container({ profiler: mockProfiler });
      container.register('database', () => new MockDatabase());
      const result = container.resolve('database');

      expect(result).toBeInstanceOf(MockDatabase);
      expect(timed).toHaveLength(1);
      expect(timed[0].operation).toBe('resolve:database');
      expect(timed[0].module).toBe('inject');

      container.clear();
    });

    it('should record even when factory throws (time uses finally)', () => {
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

      const container = new Container({ profiler: mockProfiler });
      container.register('broken', () => {
        throw new Error('factory failed');
      });

      expect(() => container.resolve('broken')).toThrow(InjectError);
      expect(timed).toEqual(['resolve:broken']);

      container.clear();
    });

    it('should not invoke profiler when not injected (backward compatible)', () => {
      const container = new Container();
      container.register('database', () => new MockDatabase());

      // 无 profiler 注入：resolve 正常，无任何计时调用
      const result = container.resolve('database');
      expect(result).toBeInstanceOf(MockDatabase);

      container.clear();
    });

    it('should not time singleton cache hit (only factory)', () => {
      const timed: string[] = [];
      const mockProfiler = {
        time<T>(operation: string, _module: string, fn: () => T): T {
          timed.push(operation);
          return fn();
        },
      };

      const container = new Container({ profiler: mockProfiler });
      container.register('db', () => new MockDatabase(), 'singleton');

      container.resolve('db'); // 首次：调用工厂 → 计时
      container.resolve('db'); // 二次：缓存命中 → 不计时

      expect(timed).toHaveLength(1); // 仅首次工厂调用被计时

      container.clear();
    });
  });

  describe('onError 注入', () => {
    it('should report factory errors via onError callback', () => {
      const reported: Array<{ error: Error; key: string }> = [];
      const container = new Container({
        onError: (error, key) => {
          reported.push({ error, key });
        },
      });

      container.register('broken', () => {
        throw new Error('factory exploded');
      });

      expect(() => container.resolve('broken')).toThrow(InjectError);

      expect(reported).toHaveLength(1);
      expect(reported[0].key).toBe('broken');
      expect(reported[0].error.message).toBe('factory exploded');

      container.clear();
    });

    it('should not report expected InjectError (PROVIDER_NOT_FOUND)', () => {
      const reported: string[] = [];
      const container = new Container({
        onError: (_error, key) => {
          reported.push(key);
        },
      });

      // Provider 未找到属预期错误，不应上报
      expect(() => container.resolve('nonexistent')).toThrow(InjectError);

      expect(reported).toHaveLength(0);

      container.clear();
    });

    it('should not report circular dependency errors', () => {
      const reported: string[] = [];
      const container = new Container({
        onError: (_error, key) => {
          reported.push(key);
        },
      });

      container.register('a', () => container.resolve('b'));
      container.register('b', () => container.resolve('a'));

      // 循环依赖属预期错误，不应上报
      expect(() => container.resolve('a')).toThrow(InjectError);

      expect(reported).toHaveLength(0);

      container.clear();
    });

    it('should not break resolve when onError callback throws', () => {
      const container = new Container({
        onError: () => {
          throw new Error('reporter broken');
        },
      });

      container.register('broken', () => {
        throw new Error('factory failed');
      });

      // onError 抛错被静默，resolve 仍正常抛出 InjectError
      expect(() => container.resolve('broken')).toThrow(InjectError);

      container.clear();
    });

    it('should wrap non-Error throws before reporting', () => {
      const reported: Error[] = [];
      const container = new Container({
        onError: (error) => {
          reported.push(error);
        },
      });

      container.register('string-thrower', () => {
        // eslint-disable-next-line no-throw-literal
        throw 'string failure';
      });

      expect(() => container.resolve('string-thrower')).toThrow(InjectError);

      expect(reported).toHaveLength(1);
      expect(reported[0]).toBeInstanceOf(Error);
      expect(reported[0].message).toBe('string failure');

      container.clear();
    });
  });
});

/**
 * Mock 类用于测试
 */
class MockDatabase {
  public connected: boolean = false;
}

class MockConfig {
  public settings: Record<string, any> = {};
}

class MockService {
  public name: string = 'mock-service';
}