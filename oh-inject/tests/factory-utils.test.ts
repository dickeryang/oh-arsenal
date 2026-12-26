import {
  decorateFactory,
  memoizeFactory,
  validateFactory,
  wrapFactoryErrors,
  type FactoryFn,
} from '../src/factory-utils';

/**
 * OH-Arsenal 工厂组合工具单元测试
 *
 * 覆盖 decorateFactory 组合顺序、memoizeFactory 记忆化、
 * validateFactory 参数校验、wrapFactoryErrors 错误包装。
 */
describe('factory-utils', () => {
  describe('decorateFactory', () => {
    it('should compose decorators outermost-first (d1(d2(base)))', () => {
      const base: FactoryFn<string> = (args) => `base:${args?.v ?? 'none'}`;
      const d1 = (next: FactoryFn<string>) => (args: any) => `[d1 ${next(args)}]`;
      const d2 = (next: FactoryFn<string>) => (args: any) => `[d2 ${next(args)}]`;

      const composed = decorateFactory(base, d1, d2);
      const result = composed({ v: 'x' });

      // d1 最外层：d1(d2(base(x)) = [d1 [d2 base:x]]
      expect(result).toBe('[d1 [d2 base:x]]');
    });

    it('should return base unchanged when no decorators', () => {
      const base: FactoryFn<string> = () => 'base';
      const composed = decorateFactory(base);

      expect(composed()).toBe('base');
    });

    it('should throw TypeError when base is not a function', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect(() => decorateFactory('not-a-function' as any)).toThrow(TypeError);
    });

    it('should throw TypeError when a decorator is not a function', () => {
      const base: FactoryFn<string> = () => 'base';
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect(() => decorateFactory(base, 'not-a-function' as any)).toThrow(TypeError);
    });

    it('should allow decorators to transform args', () => {
      const base: FactoryFn<string> = (args) => `base:${args?.v}`;
      const enrich = (next: FactoryFn<string>) => (args: any) =>
        next({ ...args, v: `${args.v}-enriched` });

      const composed = decorateFactory(base, enrich);
      expect(composed({ v: 'x' })).toBe('base:x-enriched');
    });

    it('should compose multiple decorators in correct order', () => {
      const order: string[] = [];
      const base: FactoryFn<string> = () => { order.push('base'); return 'base'; };
      const d1 = (next: FactoryFn<string>) => (args: any) => { order.push('d1'); return next(args); };
      const d2 = (next: FactoryFn<string>) => (args: any) => { order.push('d2'); return next(args); };
      const d3 = (next: FactoryFn<string>) => (args: any) => { order.push('d3'); return next(args); };

      const composed = decorateFactory(base, d1, d2, d3);
      composed();

      // 调用顺序：d1 → d2 → d3 → base（d1 最外层先执行）
      expect(order).toEqual(['d1', 'd2', 'd3', 'base']);
    });
  });

  describe('memoizeFactory', () => {
    it('should cache result by args (same args → same instance)', () => {
      let createCount = 0;
      const base: FactoryFn<{ id: number }> = (args) => ({ id: args!.id, created: ++createCount });
      const memoized = decorateFactory(base, memoizeFactory);

      const first = memoized({ id: 1 });
      const second = memoized({ id: 1 });

      expect(first).toBe(second); // 同参数返回同一实例
      expect(createCount).toBe(1); // 仅创建一次
    });

    it('should create new instance for different args', () => {
      let createCount = 0;
      const base: FactoryFn<{ id: number }> = (args) => ({ id: args!.id, created: ++createCount });
      const memoized = decorateFactory(base, memoizeFactory);

      const a = memoized({ id: 1 });
      const b = memoized({ id: 2 });

      expect(a).not.toBe(b);
      expect(createCount).toBe(2);
    });

    it('should handle undefined args as same cache key', () => {
      let createCount = 0;
      const base: FactoryFn<string> = () => `instance-${++createCount}`;
      const memoized = decorateFactory(base, memoizeFactory);

      const first = memoized();
      const second = memoized();

      expect(first).toBe(second);
      expect(createCount).toBe(1);
    });

    it('should degrade to no-cache when args not serializable', () => {
      let createCount = 0;
      const base: FactoryFn<string> = () => `instance-${++createCount}`;
      const memoized = decorateFactory(base, memoizeFactory);

      // 含循环引用的参数：JSON.stringify 抛错 → 退化为不缓存
      const circular: any = {};
      circular.self = circular;

      memoized(circular);
      memoized(circular);

      expect(createCount).toBe(2); // 每次新建（不缓存）
    });
  });

  describe('validateFactory', () => {
    it('should pass through when validator returns true', () => {
      const base: FactoryFn<string> = (args) => `base:${args?.v}`;
      const validated = decorateFactory(base, (next) =>
        validateFactory(next, (args) => !!args && typeof args.v === 'string')
      );

      expect(validated({ v: 'x' })).toBe('base:x');
    });

    it('should throw TypeError when validator returns false', () => {
      const base: FactoryFn<string> = () => 'base';
      const validated = decorateFactory(base, (next) =>
        validateFactory(next, () => false)
      );

      expect(() => validated()).toThrow(TypeError);
      expect(() => validated()).toThrow('validateFactory: arguments failed validation');
    });

    it('should not call base factory when validation fails', () => {
      let baseCalled = false;
      const base: FactoryFn<string> = () => { baseCalled = true; return 'base'; };
      const validated = decorateFactory(base, (next) =>
        validateFactory(next, () => false)
      );

      expect(() => validated()).toThrow(TypeError);
      expect(baseCalled).toBe(false); // 基础工厂未调用
    });

    it('should allow validator to inspect args', () => {
      const base: FactoryFn<number> = (args) => args!.value * 2;
      const validated = decorateFactory(base, (next) =>
        validateFactory(next, (args) => !!args && typeof args.value === 'number' && args.value > 0)
      );

      expect(validated({ value: 5 })).toBe(10);
      expect(() => validated({ value: -1 })).toThrow(TypeError); // 负数拒绝
    });
  });

  describe('wrapFactoryErrors', () => {
    it('should wrap factory error with context prefix', () => {
      const base: FactoryFn<string> = () => {
        throw new Error('original failure');
      };
      const wrapped = decorateFactory(base, (next) =>
        wrapFactoryErrors(next, 'database')
      );

      expect(() => wrapped()).toThrow('[database] Factory error: original failure');
    });

    it('should preserve original error as cause', () => {
      const original = new Error('original');
      const base: FactoryFn<string> = () => {
        throw original;
      };
      const wrapped = decorateFactory(base, (next) =>
        wrapFactoryErrors(next, 'svc')
      );

      try {
        wrapped();
        fail('should have thrown');
      } catch (error) {
        expect((error as Error & { cause?: unknown }).cause).toBe(original);
      }
    });

    it('should pass through when factory succeeds', () => {
      const base: FactoryFn<string> = () => 'success';
      const wrapped = decorateFactory(base, (next) =>
        wrapFactoryErrors(next, 'svc')
      );

      expect(wrapped()).toBe('success');
    });

    it('should wrap non-Error throws', () => {
      const base: FactoryFn<string> = () => {
        // eslint-disable-next-line no-throw-literal
        throw 'string failure';
      };
      const wrapped = decorateFactory(base, (next) =>
        wrapFactoryErrors(next, 'svc')
      );

      expect(() => wrapped()).toThrow('[svc] Factory error: string failure');
    });
  });

  describe('组合场景（端到端）', () => {
    it('should compose validation + memoization + error wrapping', () => {
      let createCount = 0;
      const base: FactoryFn<{ url: string }> = (args) => {
        createCount++;
        return { url: args!.url, created: createCount };
      };

      // 组合：错误包装（外）→ 记忆化（中）→ 校验（内）→ base
      const composed = decorateFactory(
        base,
        (next) => wrapFactoryErrors(next, 'api'),
        memoizeFactory,
        (next) => validateFactory(next, (args) => !!args && typeof args.url === 'string')
      );

      // 首次调用：校验通过 → 创建 → 缓存
      const first = composed({ url: '/v1' });
      expect(first).toEqual({ url: '/v1', created: 1 });

      // 二次调用：记忆化命中（不创建、不校验）
      const second = composed({ url: '/v1' });
      expect(second).toBe(first); // 同一实例
      expect(createCount).toBe(1);

      // 校验失败：拒绝（不创建）；wrapFactoryErrors 在外层捕获所有错误（含验证 TypeError）
      // 并包装为带上下文的 Error——装饰器链预期行为，原 TypeError 保留为 cause
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect(() => composed({ url: 123 } as any)).toThrow('[api] Factory error: validateFactory: arguments failed validation');
      expect(createCount).toBe(1); // 仍未创建

      // 不同参数：新实例
      const third = composed({ url: '/v2' });
      expect(third).not.toBe(first);
      expect(createCount).toBe(2);
    });

    it('should integrate with Container register (composed factory as provider)', () => {
      // 动态导入 Container 验证集成（避免循环导入用 require）
      const { Container } = require('../src/container');
      const container = new Container();

      // 基础工厂直接使用 factoryArgs（Container 将 factoryArgs 作为首参原样传入）
      const base: FactoryFn<{ config: any }> = (args) => ({ config: args });
      const memoized = decorateFactory(base, memoizeFactory);

      container.register('svc', memoized, 'singleton', [], { mode: 'fast' });

      const result = container.resolve('svc');
      expect(result).toEqual({ config: { mode: 'fast' } });

      // 二次 resolve：singleton 缓存命中（工厂未变，返回同一实例）
      const second = container.resolve('svc');
      expect(second).toBe(result);

      container.clear();
    });
  });
});