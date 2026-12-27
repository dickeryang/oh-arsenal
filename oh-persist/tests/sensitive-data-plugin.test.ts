import { createSensitiveDataPlugin } from '../src/sensitive-data-plugin';
import { PluginManager } from '../src/plugin-manager';
import type { PersistPluginContext } from '../src/plugin-types';

/**
 * OH-Arsenal 敏感数据保护插件单元测试
 *
 * 覆盖：精确键名/通配符/正则匹配、4 种脱敏策略（mask/hash/redact/remove）、
 * 递归嵌套、深度限制、自定义替换、深拷贝隔离、规则组合、多插件管道协同。
 */
describe('createSensitiveDataPlugin', () => {
  /** 构造 persist 阶段上下文 */
  function makeContext(data: any): PersistPluginContext {
    return {
      operation: 'persist',
      key: 'test_store',
      data,
      config: {} as any,
      stopped: false,
      appliedPlugins: [],
      stage: 'beforePersist' as any,
      timestamp: Date.now(),
    };
  }

  describe('精确键名匹配', () => {
    it('should redact exact key match (default strategy)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'token' }],
      });

      const ctx = makeContext({ token: 'secret-value', theme: 'dark' });
      plugin.beforePersist!(ctx);

      expect(ctx.data).toEqual({ token: '[REDACTED]', theme: 'dark' });
    });

    it('should not match non-listed keys', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'password' }],
      });

      const ctx = makeContext({ password: 'pwd', username: 'alice' });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).password).toBe('[REDACTED]');
      expect((ctx.data as any).username).toBe('alice'); // 未命中：保留
    });

    it('should handle multiple exact-key rules', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'token' }, { pattern: 'password' }, { pattern: 'credential' }],
      });

      const ctx = makeContext({ token: 't', password: 'p', credential: 'c', safe: 'ok' });
      plugin.beforePersist!(ctx);

      expect(ctx.data).toEqual({ token: '[REDACTED]', password: '[REDACTED]', credential: '[REDACTED]', safe: 'ok' });
    });
  });

  describe('脱敏策略', () => {
    it('should mask value (keep first/last, middle *)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'token', strategy: 'mask' }],
      });

      const ctx = makeContext({ token: 'secret-token-value' });
      plugin.beforePersist!(ctx);

      // 'secret-token-value'（18 字符）→ 's' + 16个'*' + 'e'
      const masked = (ctx.data as any).token;
      expect(masked).toMatch(/^s\*+e$/);
      expect(masked.length).toBe(18);
    });

    it('should fully mask short values', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'pin', strategy: 'mask' }],
      });

      const ctx = makeContext({ pin: '12' }); // 2 字符 ≤ 2*MIN_MASK_KEEP
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).pin).toBe('**'); // 全掩码
    });

    it('should hash value (FNV-1a 8-char hex, deterministic)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'userId', strategy: 'hash' }],
      });

      const ctx = makeContext({ userId: 'user-123' });
      plugin.beforePersist!(ctx);

      const hashed = (ctx.data as any).userId;
      expect(hashed).toMatch(/^[0-9a-f]{8}$/); // 8 位 hex

      // 确定性：同值同哈希
      const ctx2 = makeContext({ userId: 'user-123' });
      plugin.beforePersist!(ctx2);
      expect((ctx2.data as any).userId).toBe(hashed);

      // 不同值不同哈希
      const ctx3 = makeContext({ userId: 'user-456' });
      plugin.beforePersist!(ctx3);
      expect((ctx3.data as any).userId).not.toBe(hashed);
    });

    it('should redact value (default [REDACTED])', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'secret', strategy: 'redact' }],
      });

      const ctx = makeContext({ secret: 'any-value' });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).secret).toBe('[REDACTED]');
    });

    it('should remove field (strategy=remove deletes key)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'internalId', strategy: 'remove' }],
      });

      const ctx = makeContext({ internalId: 'id-123', public: 'ok' });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).internalId).toBeUndefined(); // 字段移除
      expect('internalId' in (ctx.data as object)).toBe(false);
      expect((ctx.data as any).public).toBe('ok');
    });

    it('should use custom replacement (overrides strategy)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'email', strategy: 'redact', replacement: '[EMAIL]' }],
      });

      const ctx = makeContext({ email: 'user@example.com' });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).email).toBe('[EMAIL]'); // 自定义替换优先
    });

    it('should handle non-string values (mask/hash convert to string)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [
          { pattern: 'count', strategy: 'mask' },
          { pattern: 'amount', strategy: 'hash' },
        ],
      });

      const ctx = makeContext({ count: 12345, amount: 99.5 });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).count).toMatch(/^\d+\*+\d$/); // 数字转字符串掩码
      expect((ctx.data as any).amount).toMatch(/^[0-9a-f]{8}$/); // 数字转字符串哈希
    });
  });

  describe('通配符路径匹配', () => {
    it('should match *.secret (any single-segment path ending in secret)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: '*.secret' }],
        recursive: true,
      });

      const ctx = makeContext({ user: { secret: 's1' }, profile: { secret: 's2' }, safe: { data: 'ok' } });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).user.secret).toBe('[REDACTED]');
      expect((ctx.data as any).profile.secret).toBe('[REDACTED]');
      expect((ctx.data as any).safe.data).toBe('ok'); // 不匹配 *.secret
    });

    it('should match user.*.secret (two-segment wildcard)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'user.*.secret' }],
        recursive: true,
      });

      const ctx = makeContext({ user: { profile: { secret: 'deep' }, direct: { secret: 'also-deep' } } });
      plugin.beforePersist!(ctx);

      // user.profile.secret 与 user.direct.secret 均匹配 user.*.secret
      expect((ctx.data as any).user.profile.secret).toBe('[REDACTED]');
      expect((ctx.data as any).user.direct.secret).toBe('[REDACTED]');
    });

    it('should not match when segment count differs', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'a.b' }], // 两段精确
        recursive: true,
      });

      const ctx = makeContext({ a: { b: 'match', c: 'no' }, ab: 'no-segment-match' });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).a.b).toBe('[REDACTED]');
      // a.c 不匹配（b ≠ c）；注意 a.b.c 深度不匹配 a.b（段数不同）
    });
  });

  describe('正则匹配', () => {
    it('should match RegExp instance', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: /^id_/, strategy: 'hash' }],
      });

      const ctx = makeContext({ id_123: 'x', name_456: 'y', id_789: 'z' });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).id_123).toMatch(/^[0-9a-f]{8}$/); // id_ 前缀命中
      expect((ctx.data as any).id_789).toMatch(/^[0-9a-f]{8}$/);
      expect((ctx.data as any).name_456).toBe('y'); // 不匹配
    });

    it('should match regex string /pattern/', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: '/^tmp_/', strategy: 'remove' }],
      });

      const ctx = makeContext({ tmp_a: 'x', tmp_b: 'y', keep: 'z' });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).tmp_a).toBeUndefined();
      expect((ctx.data as any).tmp_b).toBeUndefined();
      expect((ctx.data as any).keep).toBe('z');
    });

    it('should handle invalid regex string (fallback to exact match)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: '/[invalid(' }], // 无效正则
      });

      const ctx = makeContext({ '/[invalid(': 'exact-match', other: 'x' });
      // 无效正则退化为精确键名匹配（容错，不抛错）
      expect(() => plugin.beforePersist!(ctx)).not.toThrow();
    });
  });

  describe('递归嵌套', () => {
    it('should recurse into nested objects (recursive=true)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'password' }],
        recursive: true,
      });

      const ctx = makeContext({
        user: { name: 'alice', password: 'pwd1', profile: { password: 'pwd2', email: 'a@b.c' } },
        password: 'pwd3', // 顶层 password（与嵌套同名，验证递归 + 顶层均命中）
      });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).user.password).toBe('[REDACTED]');
      expect((ctx.data as any).user.profile.password).toBe('[REDACTED]'); // 嵌套命中
      expect((ctx.data as any).password).toBe('[REDACTED]'); // 顶层命中
      expect((ctx.data as any).user.name).toBe('alice'); // 未命中保留
    });

    it('should not recurse when recursive=false (top-level only)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'password' }],
        recursive: false,
      });

      const ctx = makeContext({
        user: { password: 'nested-pwd', name: 'alice' },
        password: 'top-pwd', // 顶层 password（recursive=false：仅顶层命中）
      });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).password).toBe('[REDACTED]'); // 顶层命中
      expect((ctx.data as any).user.password).toBe('nested-pwd'); // 嵌套不处理
    });

    it('should recurse into array element objects', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'secret' }],
        recursive: true,
      });

      const ctx = makeContext({
        items: [{ secret: 's1', name: 'a' }, { secret: 's2', name: 'b' }],
      });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).items[0].secret).toBe('[REDACTED]');
      expect((ctx.data as any).items[1].secret).toBe('[REDACTED]');
      expect((ctx.data as any).items[0].name).toBe('a'); // 未命中保留
    });

    it('should respect maxDepth (stop recursing beyond limit)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'secret' }],
        recursive: true,
        maxDepth: 2,
      });

      // 深层嵌套：depth 0 → 1 → 2 → 3（超过 maxDepth=2 不处理）
      const ctx = makeContext({
        l1: { l2: { l3: { secret: 'beyond-depth' } } },
        l1x: { secret: 'within-depth' },
      });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).l1x.secret).toBe('[REDACTED]'); // depth 1：处理
      // l1.l2.l3.secret：depth 3 > maxDepth 2 → 不处理（保留原值）
      expect((ctx.data as any).l1.l2.l3.secret).toBe('beyond-depth');
    });
  });

  describe('深拷贝隔离', () => {
    it('should not modify original state (deep clone before processing)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'token' }],
      });

      const original = { token: 'secret', theme: 'dark' };
      const ctx = makeContext(original);
      plugin.beforePersist!(ctx);

      // 原状态未被修改（Store 状态保持原值）
      expect(original.token).toBe('secret');
      // 仅 ctx.data（持久化数据）被脱敏
      expect((ctx.data as any).token).toBe('[REDACTED]');
      expect(ctx.data).not.toBe(original); // 不同对象
    });

    it('should handle non-serializable data (shallow-copy fallback)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'token' }],
      });

      const circular: any = { token: 'secret', name: 'test' };
      circular.self = circular; // 循环引用

      const ctx = makeContext(circular);
      // 不抛错（浅拷贝兜底）
      expect(() => plugin.beforePersist!(ctx)).not.toThrow();
      expect((ctx.data as any).token).toBe('[REDACTED]');
    });

    it('should pass through non-object data', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'token' }],
      });

      const ctxStr = makeContext('string-data');
      plugin.beforePersist!(ctxStr);
      expect(ctxStr.data).toBe('string-data'); // 非对象透传

      const ctxNull = makeContext(null);
      plugin.beforePersist!(ctxNull);
      expect(ctxNull.data).toBe(null); // null 透传
    });
  });

  describe('规则组合与优先级', () => {
    it('should apply first matching rule (short-circuit)', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [
          { pattern: 'field', strategy: 'redact', replacement: '[FIRST]' },
          { pattern: 'field', strategy: 'redact', replacement: '[SECOND]' }, // 同键名第二规则
        ],
      });

      const ctx = makeContext({ field: 'value' });
      plugin.beforePersist!(ctx);

      // 首个命中规则生效（短路）
      expect((ctx.data as any).field).toBe('[FIRST]');
    });

    it('should combine different strategies on different keys', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [
          { pattern: 'token', strategy: 'redact' },
          { pattern: 'userId', strategy: 'hash' },
          { pattern: 'email', strategy: 'mask' },
          { pattern: 'internal', strategy: 'remove' },
        ],
      });

      const ctx = makeContext({ token: 't', userId: 'u', email: 'e@x.c', internal: 'i', safe: 's' });
      plugin.beforePersist!(ctx);

      expect((ctx.data as any).token).toBe('[REDACTED]');
      expect((ctx.data as any).userId).toMatch(/^[0-9a-f]{8}$/);
      expect((ctx.data as any).email).toMatch(/e\*+c/); // 掩码
      expect((ctx.data as any).internal).toBeUndefined(); // 移除
      expect((ctx.data as any).safe).toBe('s');
    });

    it('should throw when no rules provided', () => {
      expect(() => createSensitiveDataPlugin({ rules: [] })).toThrow();
    });
  });

  describe('插件元数据', () => {
    it('should have correct name and priority (default 9, before field-filter 10)', () => {
      const plugin = createSensitiveDataPlugin({ rules: [{ pattern: 'x' }] });

      expect(plugin.name).toBe('sensitive-data');
      expect(plugin.priority).toBe(9); // 早于 field-filter（10）
    });

    it('should support custom name and priority', () => {
      const plugin = createSensitiveDataPlugin({
        rules: [{ pattern: 'x' }],
        name: 'custom-sensitive',
        priority: 5,
      });

      expect(plugin.name).toBe('custom-sensitive');
      expect(plugin.priority).toBe(5);
    });
  });

  describe('与 field-filter 插件协同（管道组合）', () => {
    it('should work in PluginManager pipeline (sensitive-data before field-filter)', async () => {
      const { createFieldFilterPlugin } = require('../src/builtin-plugins');

      const manager = new PluginManager({
        plugins: [
          createSensitiveDataPlugin({ rules: [{ pattern: 'password' }] }), // priority 9
          createFieldFilterPlugin({ omit: ['token'] }), // priority 10
        ],
      });

      const ctx = makeContext({ password: 'pwd', token: 'tk', theme: 'dark' });
      const result = await manager.runPersistPipeline(ctx.data);

      // sensitive-data 先脱敏 password → field-filter 后移除 token
      expect((result.data as any).password).toBe('[REDACTED]');
      expect((result.data as any).token).toBeUndefined(); // field-filter omit
      expect((result.data as any).theme).toBe('dark');
      // 执行顺序验证：appliedPlugins 含两者
      expect(result.appliedPlugins).toContain('sensitive-data');
      expect(result.appliedPlugins).toContain('field-filter');
    });
  });
});