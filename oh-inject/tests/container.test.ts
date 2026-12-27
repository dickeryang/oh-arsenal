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

  describe('懒加载（registerLazy + resolveAsync）', () => {
    it('should register and resolve async singleton', async () => {
      const container = new Container();
      let createCount = 0;

      container.registerLazy('analytics', async () => {
        createCount++;
        return { name: 'analytics-instance' };
      }, 'singleton');

      const instance = await container.resolveAsync('analytics');

      expect(instance).toEqual({ name: 'analytics-instance' });
      expect(createCount).toBe(1);

      container.clear();
    });

    it('should cache singleton promise (concurrent calls share one creation)', async () => {
      const container = new Container();
      let createCount = 0;

      container.registerLazy('shared', async () => {
        createCount++;
        await new Promise((r) => setTimeout(r, 10));
        return { id: createCount };
      }, 'singleton');

      // 并发解析：应共享同一次创建
      const [a, b, c] = await Promise.all([
        container.resolveAsync('shared'),
        container.resolveAsync('shared'),
        container.resolveAsync('shared'),
      ]);

      expect(createCount).toBe(1); // 仅创建一次
      expect(a).toBe(b); // 同一实例
      expect(b).toBe(c);

      container.clear();
    });

    it('should create new instance for transient async provider', async () => {
      const container = new Container();

      container.registerLazy('transient-async', async () => ({ ts: Math.random() }), 'transient');

      const a = await container.resolveAsync('transient-async');
      const b = await container.resolveAsync('transient-async');

      expect(a).not.toBe(b); // transient：每次新实例

      container.clear();
    });

    it('should clear failed promise cache (retry on next resolve)', async () => {
      const container = new Container();
      let attempt = 0;

      container.registerLazy('flaky', async () => {
        attempt++;
        if (attempt === 1) {
          throw new Error('first attempt fails');
        }
        return { ok: true };
      }, 'singleton');

      // 第一次：失败
      await expect(container.resolveAsync('flaky')).rejects.toThrow(InjectError);

      // 第二次：重试成功（失败缓存已清除）
      const instance = await container.resolveAsync('flaky');
      expect(instance).toEqual({ ok: true });
      expect(attempt).toBe(2);

      container.clear();
    });

    it('should throw clear error when sync resolve meets async provider', async () => {
      const container = new Container();

      container.registerLazy('async-only', async () => ({ x: 1 }), 'singleton');

      // 同步 resolve 遇异步 Provider：抛明确错误引导 resolveAsync
      expect(() => container.resolve('async-only')).toThrow(InjectError);

      try {
        container.resolve('async-only');
      } catch (error) {
        expect((error as InjectError).message).toContain('resolveAsync');
      }

      container.clear();
    });

    it('should resolveAsync pass through sync providers', async () => {
      const container = new Container();

      container.register('sync-db', () => new MockDatabase(), 'singleton');

      // resolveAsync 对同步 Provider 直接解析（复用同步语义）
      const db = await container.resolveAsync('sync-db');
      expect(db).toBeInstanceOf(MockDatabase);

      // 第二次命中同步缓存
      const db2 = await container.resolveAsync('sync-db');
      expect(db2).toBe(db);

      container.clear();
    });

    it('should throw PROVIDER_NOT_FOUND for unknown key in resolveAsync', async () => {
      const container = new Container();

      await expect(container.resolveAsync('nonexistent')).rejects.toThrow(InjectError);

      container.clear();
    });

    it('should detect circular dependency in async providers', async () => {
      const container = new Container();

      // 异步循环：a 的工厂等待 b，b 的工厂等待 a
      container.registerLazy('circ-a', async () => {
        await new Promise((r) => setTimeout(r, 5));
        return container.resolveAsync('circ-b');
      }, 'singleton');
      container.registerLazy('circ-b', async () => {
        await new Promise((r) => setTimeout(r, 5));
        return container.resolveAsync('circ-a');
      }, 'singleton');

      // 循环依赖应被检测（asyncResolving 标记）
      await expect(container.resolveAsync('circ-a')).rejects.toThrow(InjectError);

      container.clear();
    });

    it('should preload trigger async singleton creation eagerly', async () => {
      const container = new Container();
      let createCount = 0;

      container.registerLazy('heavy', async () => {
        createCount++;
        await new Promise((r) => setTimeout(r, 10));
        return { heavy: true };
      }, 'singleton');

      // 预加载：触发创建但不等待
      const triggered = container.preload('heavy');
      expect(triggered).toBe(true);

      // 等待预加载完成
      await new Promise((r) => setTimeout(r, 20));
      expect(createCount).toBe(1); // 预加载已触发创建

      // resolveAsync 命中预热缓存（不再创建）
      const instance = await container.resolveAsync('heavy');
      expect(instance).toEqual({ heavy: true });
      expect(createCount).toBe(1); // 仍只创建一次

      container.clear();
    });

    it('should preload return false for non-existent or non-async-singleton', () => {
      const container = new Container();

      // 不存在的 key
      expect(container.preload('nonexistent')).toBe(false);

      // 同步 Provider
      container.register('sync', () => new MockDatabase(), 'singleton');
      expect(container.preload('sync')).toBe(false);

      // 异步 transient
      container.registerLazy('async-transient', async () => ({}), 'transient');
      expect(container.preload('async-transient')).toBe(false);

      container.clear();
    });

    it('should preload failure silent (resolveAsync retries with real error)', async () => {
      const container = new Container();
      let attempt = 0;

      container.registerLazy('preload-flaky', async () => {
        attempt++;
        if (attempt === 1) throw new Error('preload fails');
        return { ok: true };
      }, 'singleton');

      // 预加载失败：静默（不抛）
      container.preload('preload-flaky');
      await new Promise((r) => setTimeout(r, 10));

      // resolveAsync 重试：第二次成功
      const instance = await container.resolveAsync('preload-flaky');
      expect(instance).toEqual({ ok: true });

      container.clear();
    });

    it('should report async factory errors via onError', async () => {
      const reported: Array<{ error: Error; key: string }> = [];
      const container = new Container({
        onError: (error, key) => {
          reported.push({ error, key });
        },
      });

      container.registerLazy('async-broken', async () => {
        throw new Error('async factory exploded');
      }, 'singleton');

      await expect(container.resolveAsync('async-broken')).rejects.toThrow(InjectError);

      expect(reported).toHaveLength(1);
      expect(reported[0].key).toBe('async-broken');
      expect(reported[0].error.message).toBe('async factory exploded');

      container.clear();
    });

    it('should not report expected InjectError in resolveAsync', async () => {
      const reported: string[] = [];
      const container = new Container({
        onError: (_error, key) => {
          reported.push(key);
        },
      });

      // Provider 未找到属预期错误，不应上报
      await expect(container.resolveAsync('nonexistent')).rejects.toThrow(InjectError);

      expect(reported).toHaveLength(0);

      container.clear();
    });

    it('should throw on duplicate registerLazy key', () => {
      const container = new Container();

      container.registerLazy('dup', async () => ({}), 'singleton');

      expect(() => {
        container.registerLazy('dup', async () => ({}), 'singleton');
      }).toThrow(InjectError);

      container.clear();
    });

    it('should work with profiler injection (timeAsync path)', async () => {
      const timed: string[] = [];
      const container = new Container({
        profiler: {
          time<T>(operation: string, _module: string, fn: () => T): T {
            timed.push(operation);
            return fn();
          },
        },
      });

      container.registerLazy('prof-lazy', async () => ({ x: 1 }), 'singleton');
      await container.resolveAsync('prof-lazy');

      // profiler 计时 resolveAsync:<key>
      expect(timed.some((op) => op.includes('resolveAsync:prof-lazy'))).toBe(true);

      container.clear();
    });

    it('should count resolveAsync in stats', async () => {
      const container = new Container();

      container.registerLazy('counted', async () => ({ x: 1 }), 'singleton');

      const before = container.getStats().resolveCount;
      await container.resolveAsync('counted');
      const after = container.getStats().resolveCount;

      expect(after).toBe(before + 1);

      container.clear();
    });
  });

  describe('条件注入（registerConditional）', () => {
    it('should select conditional provider when predicate matches', () => {
      const container = new Container();

      container.registerConditional('storage', () => true, () => new MockDatabase(), 'singleton');

      const result = container.resolve('storage');
      expect(result).toBeInstanceOf(MockDatabase);

      container.clear();
    });

    it('should evaluate conditionals in priority order (first match wins)', () => {
      const container = new Container();
      const order: string[] = [];

      container.registerConditional('svc', () => { order.push('low'); return false; }, () => 'low', 'singleton', [], 10);
      container.registerConditional('svc', () => { order.push('high'); return true; }, () => 'high', 'singleton', [], 1);
      container.registerConditional('svc', () => { order.push('mid'); return true; }, () => 'mid', 'singleton', [], 5);

      const result = container.resolve('svc');

      expect(result).toBe('high'); // 优先级 1 最先匹配
      expect(order).toEqual(['high']); // 匹配后短路（mid/low 不评估）

      container.clear();
    });

    it('should fall back to default provider when no conditional matches', () => {
      const container = new Container();

      container.registerConditional('storage', () => false, () => 'conditional', 'singleton');
      container.register('storage', () => 'default', 'singleton');

      const result = container.resolve('storage');

      expect(result).toBe('default'); // 无条件匹配 → 默认回退

      container.clear();
    });

    it('should throw PROVIDER_NOT_FOUND when no conditional matches and no default', () => {
      const container = new Container();

      container.registerConditional('svc', () => false, () => 'x', 'singleton');

      expect(() => container.resolve('svc')).toThrow(InjectError);

      container.clear();
    });

    it('should skip conditional when when() throws (safe side, try next)', () => {
      const container = new Container();
      const errorSpy = jest.spyOn(console, 'error').mockImplementation();

      container.registerConditional('svc', () => { throw new Error('when broken'); }, () => 'bad', 'singleton', [], 0);
      container.registerConditional('svc', () => true, () => 'good', 'singleton', [], 1);

      const result = container.resolve('svc');

      expect(result).toBe('good'); // 第一个 when 抛错跳过，第二个匹配
      expect(errorSpy).toHaveBeenCalled(); // 抛错被记录

      errorSpy.mockRestore();
      container.clear();
    });

    it('should pass container reference to when() for environment-aware selection', () => {
      const container = new Container();

      // 模拟环境感知：when 接收容器引用，可查询其他 Provider
      container.register('env', () => 'production', 'singleton');
      container.registerConditional('storage',
        (c) => c.resolve('env') === 'production',
        () => 'prod-storage', 'singleton');
      container.registerConditional('storage',
        (c) => c.resolve('env') === 'development',
        () => 'dev-storage', 'singleton');

      const result = container.resolve('storage');
      expect(result).toBe('prod-storage'); // 环境为 production → 选 prod-storage

      container.clear();
    });

    it('should rebuild singleton when condition changes (factory differs)', () => {
      const container = new Container();
      let useConditional = true;

      container.registerConditional('svc', () => useConditional, () => 'conditional', 'singleton');
      container.register('svc', () => 'default', 'singleton');

      // 首次：条件匹配 → 条件实例
      const first = container.resolve('svc');
      expect(first).toBe('conditional');

      // 条件变化：切换为默认
      useConditional = false;
      const second = container.resolve('svc');
      expect(second).toBe('default'); // 工厂变化 → 重建

      // 条件稳定：命中缓存（工厂未变化）
      const third = container.resolve('svc');
      expect(third).toBe('default');

      container.clear();
    });

    it('should support transient scope (re-evaluate each resolve)', () => {
      const container = new Container();
      let callCount = 0;

      container.registerConditional('svc', () => true, () => `instance-${++callCount}`, 'transient');

      const first = container.resolve('svc');
      const second = container.resolve('svc');

      expect(first).toBe('instance-1');
      expect(second).toBe('instance-2'); // transient：每次新建
      expect(callCount).toBe(2);

      container.clear();
    });

    it('should expose getConditionalProviders for introspection', () => {
      const container = new Container();

      container.registerConditional('svc', () => true, () => 'a', 'singleton', [], 5, 'first');
      container.registerConditional('svc', () => true, () => 'b', 'transient', [], 1, 'second');

      const list = container.getConditionalProviders('svc');
      expect(list).toHaveLength(2);
      expect(list[0].name).toBe('second'); // 按优先级排序（1 < 5）
      expect(list[1].name).toBe('first');

      container.clear();
    });

    it('should return empty list for key without conditionals', () => {
      const container = new Container();
      container.register('svc', () => 'x', 'singleton');

      expect(container.getConditionalProviders('svc')).toEqual([]);

      container.clear();
    });

    it('should clear conditional providers via clearConditionalProviders', () => {
      const container = new Container();

      container.registerConditional('svc', () => true, () => 'conditional', 'singleton');
      container.register('svc', () => 'default', 'singleton');

      // 先解析产生缓存
      container.resolve('svc');

      const cleared = container.clearConditionalProviders('svc');
      expect(cleared).toBe(true);
      expect(container.getConditionalProviders('svc')).toEqual([]);

      // 条件清除后：默认回退（缓存已清除，重建）
      const result = container.resolve('svc');
      expect(result).toBe('default');

      container.clear();
    });

    it('should include conditional providers in has() check', () => {
      const container = new Container();

      container.registerConditional('svc', () => true, () => 'x', 'singleton');

      expect(container.has('svc')).toBe(true); // 条件 Provider 也算已注册

      container.clear();
    });

    it('should auto-generate names when not provided', () => {
      const container = new Container();

      container.registerConditional('svc', () => true, () => 'a', 'singleton');
      container.registerConditional('svc', () => true, () => 'b', 'singleton');

      const list = container.getConditionalProviders('svc');
      expect(list[0].name).toMatch(/^conditional-\d+$/); // 自动命名

      container.clear();
    });

    it('should work with registerLazy default fallback (async default)', async () => {
      const container = new Container();

      // 条件为同步，默认为异步（registerLazy）
      container.registerConditional('svc', () => false, () => 'sync-conditional', 'singleton');
      container.registerLazy('svc', async () => 'async-default', 'singleton');

      // 条件不匹配 → 异步默认回退（需 resolveAsync）
      const result = await container.resolveAsync('svc');
      expect(result).toBe('async-default');

      container.clear();
    });

    it('should count conditional providers in stats.providerCount', () => {
      const container = new Container();

      const before = container.getStats().providerCount;
      container.registerConditional('svc', () => true, () => 'x', 'singleton');
      const after = container.getStats().providerCount;

      expect(after).toBe(before + 1);

      container.clear();
    });
  });

  describe('工厂模式增强（factoryArgs + cachePolicy + resolveWithArgs）', () => {
    it('should pass factoryArgs to factory as first argument', () => {
      const container = new Container();
      let receivedArgs: Record<string, any> | undefined;

      container.register('api', (config: any) => {
        receivedArgs = config;
        return { url: config.url };
      }, 'singleton', [], { url: '/v1' });

      const result = container.resolve('api');

      expect(receivedArgs).toEqual({ url: '/v1' });
      expect(result).toEqual({ url: '/v1' });

      container.clear();
    });

    it('should not pass args to factory when factoryArgs not configured (backward compatible)', () => {
      const container = new Container();
      let argCount = -1;

      container.register('svc', (...args: any[]) => {
        argCount = args.length;
        return 'ok';
      }, 'singleton');

      container.resolve('svc');

      expect(argCount).toBe(0); // 无 factoryArgs：工厂无参调用

      container.clear();
    });

    it('should honor cachePolicy=no-cache (singleton creates new each time)', () => {
      const container = new Container();
      let createCount = 0;

      container.register('svc', () => `instance-${++createCount}`, 'singleton', [], undefined, 'no-cache');

      const first = container.resolve('svc');
      const second = container.resolve('svc');

      expect(first).toBe('instance-1');
      expect(second).toBe('instance-2'); // no-cache：每次新建
      expect(createCount).toBe(2);

      container.clear();
    });

    it('should honor cachePolicy=cache (singleton caches, default behavior)', () => {
      const container = new Container();
      let createCount = 0;

      container.register('svc', () => `instance-${++createCount}`, 'singleton', [], undefined, 'cache');

      const first = container.resolve('svc');
      const second = container.resolve('svc');

      expect(first).toBe('instance-1');
      expect(second).toBe('instance-1'); // cache：命中缓存
      expect(createCount).toBe(1);

      container.clear();
    });

    it('should default to cache behavior when cachePolicy not configured', () => {
      const container = new Container();
      let createCount = 0;

      container.register('svc', () => `instance-${++createCount}`, 'singleton');

      container.resolve('svc');
      container.resolve('svc');

      expect(createCount).toBe(1); // 默认缓存（与 v0.2.x 一致）

      container.clear();
    });

    it('resolveWithArgs should override factoryArgs with dynamic args', () => {
      const container = new Container();

      container.register('api', (config: any) => ({ url: config.url }), 'singleton', [], { url: '/default' });

      // 动态覆盖参数
      const result = container.resolveWithArgs('api', { url: '/dynamic' });

      expect(result).toEqual({ url: '/dynamic' }); // 动态参数覆盖静态 factoryArgs

      container.clear();
    });

    it('resolveWithArgs should always create new instance (bypass cache)', () => {
      const container = new Container();
      let createCount = 0;

      container.register('svc', () => `instance-${++createCount}`, 'singleton', [], { id: 1 });

      const first = container.resolveWithArgs('svc', { id: 1 });
      const second = container.resolveWithArgs('svc', { id: 1 });

      expect(first).toBe('instance-1');
      expect(second).toBe('instance-2'); // resolveWithArgs 不缓存
      expect(createCount).toBe(2);

      container.clear();
    });

    it('resolveWithArgs should throw for async provider', async () => {
      const container = new Container();

      container.registerLazy('svc', async () => 'async', 'singleton');

      expect(() => container.resolveWithArgs('svc', {})).toThrow(InjectError);

      container.clear();
    });

    it('resolveWithArgs should work with conditional providers', () => {
      const container = new Container();

      container.registerConditional('svc', () => true, (config: any) => ({ selected: true, ...config }), 'singleton');

      const result = container.resolveWithArgs('svc', { extra: 'data' });

      expect(result).toEqual({ selected: true, extra: 'data' });

      container.clear();
    });

    it('resolveWithArgs should throw PROVIDER_NOT_FOUND for unknown key', () => {
      const container = new Container();

      expect(() => container.resolveWithArgs('nonexistent', {})).toThrow(InjectError);

      container.clear();
    });

    it('conditional provider should support factoryArgs', () => {
      const container = new Container();

      container.registerConditional('svc', () => true,
        (config: any) => ({ configured: config.mode }), 'singleton', [], 0, 'cond', { mode: 'fast' });

      const result = container.resolve('svc');

      expect(result).toEqual({ configured: 'fast' });

      container.clear();
    });

    it('conditional provider should support cachePolicy=no-cache', () => {
      const container = new Container();
      let createCount = 0;

      container.registerConditional('svc', () => true,
        () => `instance-${++createCount}`, 'singleton', [], 0, undefined, undefined, 'no-cache');

      container.resolve('svc');
      container.resolve('svc');

      expect(createCount).toBe(2); // no-cache 生效

      container.clear();
    });
  });

  describe('动态模块加载（registerDynamic + resolveDynamic）', () => {
    /** 模拟 ModuleLoader：按 moduleId 返回预设模块 */
    function createMockLoader(modules: Record<string, any>, failIds?: string[]) {
      const loadCalls: Array<{ moduleId: string; options?: Record<string, any> }> = [];
      return {
        loadCalls,
        load: async (moduleId: string, options?: Record<string, any>) => {
          loadCalls.push({ moduleId, options });
          if (failIds?.includes(moduleId)) {
            throw new Error(`load failed: ${moduleId}`);
          }
          const mod = modules[moduleId];
          if (mod === undefined) throw new Error(`module not found: ${moduleId}`);
          return mod;
        },
      };
    }

    it('should load dynamic module via ModuleLoader', async () => {
      const loader = createMockLoader({ '@oh-arsenal/analytics': { track: () => 'tracked' } });
      const container = new Container({ dynamicModule: { loader } });

      container.registerDynamic('analytics', '@oh-arsenal/analytics', 'singleton');
      const mod = await container.resolveDynamic('analytics');

      expect(mod).toEqual({ track: expect.any(Function) });
      expect(loader.loadCalls).toHaveLength(1);
      expect(loader.loadCalls[0].moduleId).toBe('@oh-arsenal/analytics');

      container.clear();
    });

    it('should cache singleton dynamic module (concurrent calls share load)', async () => {
      const loader = createMockLoader({ '@pkg': { v: 1 } });
      const container = new Container({ dynamicModule: { loader } });

      container.registerDynamic('pkg', '@pkg', 'singleton');

      // 并发解析：共享同一次加载
      const [a, b, c] = await Promise.all([
        container.resolveDynamic('pkg'),
        container.resolveDynamic('pkg'),
        container.resolveDynamic('pkg'),
      ]);

      expect(loader.loadCalls).toHaveLength(1); // 仅加载一次
      expect(a).toBe(b); // 同一实例
      expect(b).toBe(c);

      container.clear();
    });

    it('should create new instance for transient dynamic module', async () => {
      let loadCount = 0;
      const loader = {
        load: async () => { loadCount++; return { id: loadCount }; },
      };
      const container = new Container({ dynamicModule: { loader } });

      container.registerDynamic('transient-pkg', '@pkg', 'transient');

      const a = await container.resolveDynamic('transient-pkg');
      const b = await container.resolveDynamic('transient-pkg');

      expect(a).not.toBe(b); // transient：每次新实例
      expect(loadCount).toBe(2);

      container.clear();
    });

    it('should pass moduleOptions to ModuleLoader.load', async () => {
      const loader = createMockLoader({ '@pkg': { v: 1 } });
      const container = new Container({ dynamicModule: { loader } });

      container.registerDynamic('pkg', '@pkg', 'singleton', [], { version: '2.0', fallback: '@pkg@1.0' });
      await container.resolveDynamic('pkg');

      expect(loader.loadCalls[0].options).toEqual({ version: '2.0', fallback: '@pkg@1.0' });

      container.clear();
    });

    it('should throw when loader not configured', async () => {
      const container = new Container(); // 无 dynamicModule 配置

      container.registerDynamic('pkg', '@pkg', 'singleton');

      await expect(container.resolveDynamic('pkg')).rejects.toThrow(InjectError);
      try {
        await container.resolveDynamic('pkg');
      } catch (error) {
        expect((error as InjectError).message).toContain('dynamicModule.loader');
      }

      container.clear();
    });

    it('should retry on load failure (retryCount)', async () => {
      let attempts = 0;
      const loader = {
        load: async () => {
          attempts++;
          if (attempts < 3) throw new Error('transient failure');
          return { ok: true };
        },
      };
      const container = new Container({ dynamicModule: { loader, retryCount: 2 } });

      container.registerDynamic('flaky', '@flaky', 'singleton');
      const mod = await container.resolveDynamic('flaky');

      expect(mod).toEqual({ ok: true });
      expect(attempts).toBe(3); // 首次 + 2 次重试

      container.clear();
    });

    it('should throw after all retries exhausted', async () => {
      const loader = { load: async () => { throw new Error('always fails'); } };
      const container = new Container({ dynamicModule: { loader, retryCount: 1 } });

      container.registerDynamic('broken', '@broken', 'singleton');

      await expect(container.resolveDynamic('broken')).rejects.toThrow(InjectError);

      container.clear();
    });

    it('should clear cache on failure (retry on next resolve)', async () => {
      let attempts = 0;
      const loader = {
        load: async () => {
          attempts++;
          if (attempts === 1) throw new Error('first fails');
          return { ok: true };
        },
      };
      const container = new Container({ dynamicModule: { loader, retryCount: 0 } });

      container.registerDynamic('retry-pkg', '@retry', 'singleton');

      // 首次：失败
      await expect(container.resolveDynamic('retry-pkg')).rejects.toThrow(InjectError);

      // 二次：重试成功（失败缓存已清除）
      const mod = await container.resolveDynamic('retry-pkg');
      expect(mod).toEqual({ ok: true });
      expect(attempts).toBe(2);

      container.clear();
    });

    it('should extract default export from module namespace', async () => {
      const loader = createMockLoader({
        '@ns': { default: { isDefault: true }, named: 'x' },
        '@plain': { isPlain: true },
      });
      const container = new Container({ dynamicModule: { loader } });

      container.registerDynamic('ns-pkg', '@ns', 'singleton');
      container.registerDynamic('plain-pkg', '@plain', 'singleton');

      const nsMod = await container.resolveDynamic('ns-pkg');
      const plainMod = await container.resolveDynamic('plain-pkg');

      expect(nsMod).toEqual({ isDefault: true }); // default 提取
      expect(plainMod).toEqual({ isPlain: true }); // 无 default：透传

      container.clear();
    });

    it('should support factory function mode (no ModuleLoader)', async () => {
      const container = new Container(); // 无 loader 配置

      // 工厂模式：不经 ModuleLoader，直接 await 工厂
      container.registerDynamic('factory-pkg', async () => ({ fromFactory: true }), 'singleton');
      const mod = await container.resolveDynamic('factory-pkg');

      expect(mod).toEqual({ fromFactory: true });

      container.clear();
    });

    it('should throw for sync provider via resolveDynamic', async () => {
      const container = new Container();

      container.register('sync-pkg', () => 'sync-value', 'singleton');

      await expect(container.resolveDynamic('sync-pkg')).rejects.toThrow(InjectError);

      container.clear();
    });

    it('should throw PROVIDER_NOT_FOUND for unknown key', async () => {
      const loader = createMockLoader({});
      const container = new Container({ dynamicModule: { loader } });

      await expect(container.resolveDynamic('nonexistent')).rejects.toThrow(InjectError);

      container.clear();
    });

    it('should report load errors via onError', async () => {
      const reported: Array<{ error: Error; key: string }> = [];
      const loader = { load: async () => { throw new Error('load exploded'); } };
      const container = new Container({
        dynamicModule: { loader, retryCount: 0 },
        onError: (error, key) => { reported.push({ error, key }); },
      });

      container.registerDynamic('err-pkg', '@err', 'singleton');

      await expect(container.resolveDynamic('err-pkg')).rejects.toThrow(InjectError);

      expect(reported).toHaveLength(1);
      expect(reported[0].key).toBe('err-pkg');

      container.clear();
    });

    it('should not report expected InjectError (PROVIDER_NOT_FOUND)', async () => {
      const reported: string[] = [];
      const loader = createMockLoader({});
      const container = new Container({
        dynamicModule: { loader },
        onError: (_error, key) => { reported.push(key); },
      });

      await expect(container.resolveDynamic('nonexistent')).rejects.toThrow(InjectError);

      expect(reported).toHaveLength(0); // 预期错误不上报

      container.clear();
    });

    it('should throw on duplicate registerDynamic key', () => {
      const loader = createMockLoader({});
      const container = new Container({ dynamicModule: { loader } });

      container.registerDynamic('dup', '@dup', 'singleton');

      expect(() => container.registerDynamic('dup', '@dup', 'singleton')).toThrow(InjectError);

      container.clear();
    });

    it('should count dynamic providers in stats.providerCount', async () => {
      const loader = createMockLoader({ '@pkg': {} });
      const container = new Container({ dynamicModule: { loader } });

      const before = container.getStats().providerCount;
      container.registerDynamic('pkg', '@pkg', 'singleton');
      const after = container.getStats().providerCount;

      expect(after).toBe(before + 1);

      container.clear();
    });

    it('should handle null/undefined module result (passthrough)', async () => {
      const loader = { load: async () => null };
      const container = new Container({ dynamicModule: { loader } });

      container.registerDynamic('null-pkg', '@null', 'singleton');
      const mod = await container.resolveDynamic('null-pkg');

      expect(mod).toBeNull(); // null 透传（调用方判空）

      container.clear();
    });

    it('should work with conditional + dynamic combination', async () => {
      // 动态模块 + 条件注入：条件选择不同 moduleId
      const loader = createMockLoader({
        '@pkg-prod': { env: 'production' },
        '@pkg-dev': { env: 'development' },
      });
      const container = new Container({ dynamicModule: { loader } });

      container.register('env', () => 'production', 'singleton');
      container.registerConditional('pkg',
        (c) => c.resolve('env') === 'production',
        () => loader.load('@pkg-prod'), 'singleton', [], 0);
      container.registerConditional('pkg',
        (c) => c.resolve('env') === 'development',
        () => loader.load('@pkg-dev'), 'singleton', [], 1);

      // 注：条件注入的工厂直接返回 loader.load 结果（不经 resolveDynamic 路径）
      const mod = await container.resolveAsync('pkg');
      expect(mod).toEqual({ env: 'production' });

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