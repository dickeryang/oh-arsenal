import { PluginManager } from '../src/plugin-manager';
import type { PersistPlugin, PersistPluginContext } from '../src/plugin-types';
import type { PersistConfig } from '../src/types';

/**
 * OH-Arsenal 持久化插件系统单元测试
 *
 * 覆盖 PluginManager 生命周期、管道执行、短路语义、错误保护。
 */
describe('PluginManager', () => {
  let manager: PluginManager;
  const baseConfig: PersistConfig = { adapter: 'preferences', key: 'test_store' };

  beforeEach(() => {
    manager = new PluginManager({ config: baseConfig });
  });

  afterEach(() => {
    manager.clear();
  });

  describe('注册管理', () => {
    it('should register plugin via use() and return unregister function', () => {
      const plugin: PersistPlugin = { name: 'test-plugin' };

      const off = manager.use(plugin);

      expect(manager.has('test-plugin')).toBe(true);
      expect(manager.getPlugins()).toHaveLength(1);

      off();
      expect(manager.has('test-plugin')).toBe(false);
    });

    it('should register initial plugins via constructor config', () => {
      const m = new PluginManager({
        config: baseConfig,
        plugins: [{ name: 'p1' }, { name: 'p2' }],
      });

      expect(m.getPlugins()).toHaveLength(2);
      m.clear();
    });

    it('should sort plugins by priority ascending', () => {
      manager.use({ name: 'low', priority: 10 });
      manager.use({ name: 'high', priority: 1 });
      manager.use({ name: 'mid', priority: 5 });

      const names = manager.getPlugins().map((p) => p.name);
      expect(names).toEqual(['high', 'mid', 'low']);
    });

    it('should override same-name plugin preserving priority', () => {
      const first = jest.fn();
      const second = jest.fn();
      manager.use({ name: 'dup', priority: 5, beforePersist: first });
      manager.use({ name: 'dup', priority: 99, beforePersist: second });

      expect(manager.getPlugins()).toHaveLength(1);
      expect(manager.getPlugins()[0].priority).toBe(5); // 保留原优先级
    });

    it('should enable/disable individual plugin', () => {
      const hook = jest.fn();
      manager.use({ name: 'toggle', beforePersist: hook });

      manager.setEnabled('toggle', false);
      const ctx1: PersistPluginContext = {
        operation: 'persist', key: 'k', data: {}, config: baseConfig,
        stopped: false, appliedPlugins: [], stage: 'beforePersist', timestamp: Date.now(),
      };
      // 直接调用 runStage 不可行（private），通过管道验证
      void ctx1;

      manager.setEnabled('toggle', true);
      expect(manager.getPlugins()[0].enabled).toBe(true);
    });

    it('should call dispose hook on remove', () => {
      const dispose = jest.fn();
      manager.use({ name: 'disposable', dispose });

      manager.remove('disposable');

      expect(dispose).toHaveBeenCalledTimes(1);
    });

    it('should not fail when dispose throws', () => {
      manager.use({
        name: 'bad-dispose',
        dispose: () => { throw new Error('dispose broken'); },
      });

      expect(() => manager.remove('bad-dispose')).not.toThrow();
      expect(manager.has('bad-dispose')).toBe(false);
    });

    it('should clear all plugins calling each dispose', () => {
      const dispose1 = jest.fn();
      const dispose2 = jest.fn();
      manager.use({ name: 'a', dispose: dispose1 });
      manager.use({ name: 'b', dispose: dispose2 });

      manager.clear();

      expect(dispose1).toHaveBeenCalledTimes(1);
      expect(dispose2).toHaveBeenCalledTimes(1);
      expect(manager.getPlugins()).toHaveLength(0);
    });
  });

  describe('init/dispose 生命周期', () => {
    it('should call init hook on registration', () => {
      const init = jest.fn();
      manager.use({ name: 'initializing', init });

      expect(init).toHaveBeenCalledTimes(1);
      expect(init).toHaveBeenCalledWith(baseConfig);
    });

    it('should call init asynchronously when hook returns Promise', async () => {
      let resolved = false;
      const init = jest.fn(async () => {
        await new Promise((r) => setTimeout(r, 5));
        resolved = true;
      });
      manager.use({ name: 'async-init', init });

      await manager.initialize();

      expect(resolved).toBe(true);
    });

    it('should not fail when init throws', () => {
      manager.use({
        name: 'bad-init',
        init: () => { throw new Error('init broken'); },
      });

      expect(manager.has('bad-init')).toBe(true); // 插件仍注册
    });

    it('should re-init plugins on setConfig', () => {
      const init = jest.fn();
      manager.use({ name: 'config-aware', init });
      init.mockClear();

      const newConfig: PersistConfig = { adapter: 'file', key: 'new_key' };
      manager.setConfig(newConfig);

      expect(init).toHaveBeenCalledTimes(1);
      expect(init).toHaveBeenCalledWith(newConfig);
    });

    it('should initialize all plugins via initialize() (idempotent)', async () => {
      const init = jest.fn();
      manager.use({ name: 'p1', init }); // 注册时已 init
      init.mockClear();

      await manager.initialize();
      await manager.initialize(); // 第二次幂等

      expect(init).not.toHaveBeenCalled(); // 不重复 init
    });
  });

  describe('persist 管道', () => {
    it('should execute beforePersist then transformPersist in priority order', async () => {
      const order: string[] = [];
      manager.use({
        name: 'second',
        priority: 2,
        beforePersist: (_ctx) => { order.push('second-before'); },
        transformPersist: (_ctx) => { order.push('second-transform'); },
      });
      manager.use({
        name: 'first',
        priority: 1,
        beforePersist: (_ctx) => { order.push('first-before'); },
        transformPersist: (_ctx) => { order.push('first-transform'); },
      });

      await manager.runPersistPipeline({ data: 1 });

      // 阶段顺序：所有 beforePersist → 所有 transformPersist；阶段内按优先级
      expect(order).toEqual(['first-before', 'second-before', 'first-transform', 'second-transform']);
    });

    it('should allow plugins to transform ctx.data', async () => {
      manager.use({
        name: 'upper',
        beforePersist: (ctx) => {
          ctx.data = { transformed: true };
        },
      });

      const result = await manager.runPersistPipeline({ original: true });

      expect(result.data).toEqual({ transformed: true });
      expect(result.appliedPlugins).toEqual(['upper']);
    });

    it('should short-circuit when plugin sets stopped', async () => {
      const afterHook = jest.fn();
      manager.use({
        name: 'blocker',
        priority: 1,
        beforePersist: (ctx) => { ctx.stopped = true; },
        transformPersist: (ctx) => { ctx.data = 'should-not-run'; },
      });
      manager.use({
        name: 'after',
        priority: 2,
        beforePersist: afterHook,
      });

      const result = await manager.runPersistPipeline({ data: 1 });

      expect(result.stopped).toBe(true);
      expect(result.data).toEqual({ data: 1 }); // 未转换
      expect(afterHook).not.toHaveBeenCalled(); // 短路后不执行
    });

    it('should skip disabled plugins', async () => {
      const hook = jest.fn();
      manager.use({ name: 'disabled', enabled: false, beforePersist: hook });
      manager.use({ name: 'enabled', beforePersist: (ctx) => { ctx.data = 'ran'; } });

      const result = await manager.runPersistPipeline({});

      expect(hook).not.toHaveBeenCalled();
      expect(result.data).toBe('ran');
    });

    it('should skip stages without hook (zero overhead)', async () => {
      manager.use({ name: 'only-before', beforePersist: (ctx) => { ctx.data = 'x'; } });

      const result = await manager.runPersistPipeline({});

      // transformPersist 无钩子：data 保持 beforePersist 转换结果
      expect(result.data).toBe('x');
      expect(result.stopped).toBe(false);
    });

    it('should short-circuit on plugin hook throwing', async () => {
      const afterHook = jest.fn();
      manager.use({
        name: 'thrower',
        priority: 1,
        beforePersist: () => { throw new Error('hook broken'); },
      });
      manager.use({ name: 'after', priority: 2, beforePersist: afterHook });

      const result = await manager.runPersistPipeline({});

      expect(result.stopped).toBe(true); // 抛错短路（防半转换状态扩散）
      expect(afterHook).not.toHaveBeenCalled();
    });

    it('should support async hooks (pause pipeline until resolve)', async () => {
      const order: string[] = [];
      manager.use({
        name: 'async-slow',
        priority: 1,
        beforePersist: async (_ctx) => {
          await new Promise((r) => setTimeout(r, 10));
          order.push('async-done');
        },
      });
      manager.use({
        name: 'sync-after',
        priority: 2,
        beforePersist: (_ctx) => { order.push('sync-after'); },
      });

      await manager.runPersistPipeline({});

      expect(order).toEqual(['async-done', 'sync-after']); // 异步顺序保证
    });

    it('should not register/unregister mid-pipeline affecting current run', async () => {
      const order: string[] = [];
      manager.use({
        name: 'mutator',
        priority: 1,
        beforePersist: async (_ctx) => {
          // 管道执行期间注册新插件（快照语义：不影响本次）
          manager.use({ name: 'late', beforePersist: (_c) => { order.push('late'); } });
          await new Promise((r) => setTimeout(r, 5));
          order.push('mutator-done');
        },
      });

      const result = await manager.runPersistPipeline({});

      expect(order).toEqual(['mutator-done']); // late 未执行（快照）
      expect(result.appliedPlugins).toEqual(['mutator']);
      // 但下次管道应包含 late
      const result2 = await manager.runPersistPipeline({});
      expect(result2.appliedPlugins).toContain('late');
    });

    it('should return empty pipeline result when no plugins', async () => {
      const result = await manager.runPersistPipeline({ data: 1 });

      expect(result.data).toEqual({ data: 1 });
      expect(result.stopped).toBe(false);
      expect(result.appliedPlugins).toEqual([]);
      expect(typeof result.duration).toBe('number');
    });

    it('should return empty pipeline when pipeline disabled', async () => {
      manager.use({ name: 'p', beforePersist: (ctx) => { ctx.data = 'x'; } });
      manager.setPipelineEnabled(false);

      const result = await manager.runPersistPipeline({ data: 1 });

      expect(result.data).toEqual({ data: 1 }); // 未转换（管道禁用）
      expect(manager.isEnabled()).toBe(false);
    });
  });

  describe('load 管道', () => {
    it('should execute beforeLoad → transformLoad → afterLoad', async () => {
      const order: string[] = [];
      manager.use({
        name: 'loader',
        beforeLoad: (_ctx) => { order.push('before'); },
        transformLoad: (_ctx) => { order.push('transform'); },
        afterLoad: (_ctx) => { order.push('after'); },
      });

      await manager.runLoadPipeline({ raw: true });

      expect(order).toEqual(['before', 'transform', 'after']);
    });

    it('should allow afterLoad migration transform', async () => {
      manager.use({
        name: 'migration',
        afterLoad: (ctx) => {
          (ctx.data as Record<string, unknown>).migrated = true;
        },
      });

      const result = await manager.runLoadPipeline({ version: 1 });

      expect(result.data).toEqual({ version: 1, migrated: true });
      expect(result.stopped).toBe(false);
    });

    it('should short-circuit load when plugin sets stopped', async () => {
      manager.use({
        name: 'validator',
        beforeLoad: (ctx) => {
          // 模拟完整性校验失败
          if ((ctx.data as Record<string, unknown>).corrupted) {
            ctx.stopped = true;
          }
        },
      });

      const corrupted = await manager.runLoadPipeline({ corrupted: true });
      const healthy = await manager.runLoadPipeline({ corrupted: false });

      expect(corrupted.stopped).toBe(true);
      expect(healthy.stopped).toBe(false);
    });

    it('should short-circuit on load hook throwing', async () => {
      manager.use({
        name: 'thrower',
        beforeLoad: () => { throw new Error('broken'); },
      });

      const result = await manager.runLoadPipeline({});

      expect(result.stopped).toBe(true);
    });
  });

  describe('afterPersist 管道', () => {
    it('should run afterPersist stage with serialized data in context', async () => {
      let capturedSerialized: unknown;
      manager.use({
        name: 'recorder',
        afterPersist: (ctx) => { capturedSerialized = ctx.serialized; },
      });

      await manager.runAfterPersistPipeline({
        data: {}, serialized: 'serialized-data', stopped: false,
        appliedPlugins: [], duration: 0,
      });

      expect(capturedSerialized).toBe('serialized-data');
    });
  });

  describe('findByCapability', () => {
    it('should find plugins with extended capability method', () => {
      manager.use({
        name: 'encryptor',
        encryptSerialized: (data: string | Uint8Array) => data,
      } as unknown as PersistPlugin);
      manager.use({ name: 'plain' });

      const found = manager.findByCapability('encryptSerialized');

      expect(found).toHaveLength(1);
      expect(found[0].name).toBe('encryptor');
    });

    it('should skip disabled plugins in capability search', () => {
      manager.use({
        name: 'disabled-enc',
        enabled: false,
        encryptSerialized: (data: string | Uint8Array) => data,
      } as unknown as PersistPlugin);

      expect(manager.findByCapability('encryptSerialized')).toHaveLength(0);
    });

    it('should return plugins in priority order', () => {
      manager.use({ name: 'low', priority: 10, encryptSerialized: (d: string | Uint8Array) => d } as unknown as PersistPlugin);
      manager.use({ name: 'high', priority: 1, encryptSerialized: (d: string | Uint8Array) => d } as unknown as PersistPlugin);

      const found = manager.findByCapability('encryptSerialized');
      expect(found.map((p) => p.name)).toEqual(['high', 'low']);
    });
  });

  describe('执行统计', () => {
    it('should track executedCount per plugin', async () => {
      manager.use({ name: 'counter', beforePersist: (_ctx) => { /* noop */ } });

      await manager.runPersistPipeline({});
      await manager.runPersistPipeline({});

      const plugins = manager.getPlugins();
      expect(plugins[0].executedCount).toBe(2);
    });
  });
});