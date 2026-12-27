import { FeatureFlagCenter, createFeatureFlagCenter } from '../src/feature-flag';
import type { FeatureFlagDefinition, FlagContext } from '../src/feature-flag-types';

/**
 * OH-Arsenal 功能开关单元测试
 *
 * 覆盖：开关定义管理、规则评估（environment/attribute/percent/custom）、
 * 条件组合（all/any/none）、百分比灰度稳定性、评估缓存、批量评估、统计与生命周期。
 */
describe('FeatureFlagCenter', () => {
  describe('开关定义管理', () => {
    it('should register flags from config', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          { key: 'flag-a', defaultValue: true },
          { key: 'flag-b', defaultValue: false },
        ],
      });

      expect(flags.hasFlag('flag-a')).toBe(true);
      expect(flags.hasFlag('flag-b')).toBe(true);
      expect(flags.hasFlag('flag-c')).toBe(false);
      expect(flags.listFlags()).toEqual(['flag-a', 'flag-b']);

      flags.dispose();
    });

    it('should define/remove flag dynamically', () => {
      const flags = new FeatureFlagCenter();

      flags.defineFlag({ key: 'dynamic', defaultValue: true });
      expect(flags.isEnabled('dynamic')).toBe(true);

      flags.removeFlag('dynamic');
      expect(flags.hasFlag('dynamic')).toBe(false);
      expect(() => flags.isEnabled('dynamic')).toThrow(); // 移除后评估抛错

      flags.dispose();
    });

    it('should override same-key flag via defineFlag', () => {
      const flags = new FeatureFlagCenter({
        flags: [{ key: 'dup', defaultValue: false }],
      });

      flags.defineFlag({ key: 'dup', defaultValue: true }); // 同 key 覆盖

      expect(flags.isEnabled('dup')).toBe(true); // 新定义生效
      expect(flags.listFlags()).toEqual(['dup']); // 仍 1 个

      flags.dispose();
    });

    it('should throw on invalid flag definition', () => {
      const flags = new FeatureFlagCenter();

      expect(() => flags.defineFlag({ key: '', defaultValue: true })).toThrow();
      expect(() => flags.defineFlag({ key: 'x', defaultValue: 'not-boolean' as any })).toThrow();

      flags.dispose();
    });

    it('should get flag definition as copy (no mutation)', () => {
      const flags = new FeatureFlagCenter({
        flags: [{ key: 'copy-test', defaultValue: false, tags: ['beta'] }],
      });

      const definition = flags.getFlag('copy-test');
      expect(definition).toBeDefined();
      expect(definition!.tags).toEqual(['beta']);

      // 修改副本不影响内部
      definition!.tags!.push('hacked');
      expect(flags.getFlag('copy-test')!.tags).toEqual(['beta']);

      flags.dispose();
    });

    it('should return undefined for unknown flag', () => {
      const flags = new FeatureFlagCenter();
      expect(flags.getFlag('nonexistent')).toBeUndefined();
      flags.dispose();
    });

    it('should filter flags by tag', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          { key: 'beta-1', defaultValue: false, tags: ['beta'] },
          { key: 'beta-2', defaultValue: false, tags: ['beta', 'internal'] },
          { key: 'stable', defaultValue: true, tags: ['stable'] },
        ],
      });

      expect(flags.listFlagsByTag('beta')).toEqual(['beta-1', 'beta-2']);
      expect(flags.listFlagsByTag('internal')).toEqual(['beta-2']);
      expect(flags.listFlagsByTag('unknown')).toEqual([]);

      flags.dispose();
    });
  });

  describe('规则评估：environment 条件', () => {
    it('should match environment condition (exact)', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'telemetry',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'environment', values: ['production'] }], value: true }],
          },
        ],
      });

      expect(flags.isEnabled('telemetry', { environment: 'production' })).toBe(true);
      expect(flags.isEnabled('telemetry', { environment: 'development' })).toBe(false); // defaultValue
      expect(flags.isEnabled('telemetry')).toBe(false); // 无 environment

      flags.dispose();
    });

    it('should match environment in values list', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'multi-env',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'environment', values: ['production', 'staging'] }], value: true }],
          },
        ],
      });

      expect(flags.isEnabled('multi-env', { environment: 'production' })).toBe(true);
      expect(flags.isEnabled('multi-env', { environment: 'staging' })).toBe(true);
      expect(flags.isEnabled('multi-env', { environment: 'development' })).toBe(false);

      flags.dispose();
    });
  });

  describe('规则评估：attribute 条件', () => {
    const makeFlags = (operator: any, value: any) =>
      new FeatureFlagCenter({
        flags: [
          {
            key: 'attr-flag',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'attribute', key: 'tenant', operator, value }], value: true }],
          },
        ],
      });

    it('should match eq operator', () => {
      const flags = makeFlags('eq', 'acme');
      expect(flags.isEnabled('attr-flag', { attributes: { tenant: 'acme' } })).toBe(true);
      expect(flags.isEnabled('attr-flag', { attributes: { tenant: 'other' } })).toBe(false);
      expect(flags.isEnabled('attr-flag', { attributes: {} })).toBe(false); // 属性不存在
      flags.dispose();
    });

    it('should match neq operator', () => {
      const flags = makeFlags('neq', 'blocked');
      expect(flags.isEnabled('attr-flag', { attributes: { tenant: 'acme' } })).toBe(true);
      expect(flags.isEnabled('attr-flag', { attributes: { tenant: 'blocked' } })).toBe(false);
      flags.dispose();
    });

    it('should match in operator', () => {
      const flags = makeFlags('in', ['acme', 'beta-corp']);
      expect(flags.isEnabled('attr-flag', { attributes: { tenant: 'acme' } })).toBe(true);
      expect(flags.isEnabled('attr-flag', { attributes: { tenant: 'beta-corp' } })).toBe(true);
      expect(flags.isEnabled('attr-flag', { attributes: { tenant: 'unknown' } })).toBe(false);
      flags.dispose();
    });

    it('should match gt/lt operators (numeric)', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'age-flag',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'attribute', key: 'age', operator: 'gt', value: 18 }], value: true }],
          },
        ],
      });

      expect(flags.isEnabled('age-flag', { attributes: { age: 25 } })).toBe(true);
      expect(flags.isEnabled('age-flag', { attributes: { age: 12 } })).toBe(false);
      expect(flags.isEnabled('age-flag', { attributes: { age: 'not-number' } })).toBe(false); // 非数值不匹配
      flags.dispose();
    });
  });

  describe('规则评估：percent 灰度', () => {
    it('should be stable for same userId (deterministic hash)', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'rollout',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'percent', percentage: 50 }], value: true }],
          },
        ],
      });

      // 同一 userId 多次评估结果一致（哈希稳定）
      const first = flags.isEnabled('rollout', { userId: 'user-123' });
      for (let i = 0; i < 10; i++) {
        expect(flags.isEnabled('rollout', { userId: 'user-123' })).toBe(first);
      }

      flags.dispose();
    });

    it('should respect 0% (never) and 100% (always)', () => {
      const never = new FeatureFlagCenter({
        flags: [{ key: 'never', defaultValue: false, rules: [{ conditions: [{ type: 'percent', percentage: 0 }], value: true }] }],
      });
      const always = new FeatureFlagCenter({
        flags: [{ key: 'always', defaultValue: false, rules: [{ conditions: [{ type: 'percent', percentage: 100 }], value: true }] }],
      });

      for (let i = 0; i < 5; i++) {
        expect(never.isEnabled('never', { userId: `u${i}` })).toBe(false);
        expect(always.isEnabled('always', { userId: `u${i}` })).toBe(true);
      }

      never.dispose();
      always.dispose();
    });

    it('should distribute roughly proportionally across users', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'thirty',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'percent', percentage: 30 }], value: true }],
          },
        ],
      });

      // 1000 个用户：约 30% 启用（宽松区间 15%-45% 防哈希偏差）
      let enabledCount = 0;
      for (let i = 0; i < 1000; i++) {
        if (flags.isEnabled('thirty', { userId: `user-${i}` })) enabledCount++;
      }
      expect(enabledCount).toBeGreaterThan(150);
      expect(enabledCount).toBeLessThan(450);

      flags.dispose();
    });

    it('should use random hash when no userId (non-deterministic)', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'anon',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'percent', percentage: 50 }], value: true }],
          },
        ],
      });

      // 无 userId：随机哈希，多次评估可能不同（不稳定性是预期行为）
      // 仅验证不抛错且返回布尔
      const results = new Set<boolean>();
      for (let i = 0; i < 20; i++) {
        results.add(flags.isEnabled('anon'));
      }
      expect(results.size).toBeGreaterThan(0); // 至少有一种结果

      flags.dispose();
    });

    it('should support custom hashFn (consistent hashing)', () => {
      // 自定义哈希：固定返回 10（10% 灰度下 userId 'x' 恒启用）
      const flags = new FeatureFlagCenter({
        hashFn: () => 10,
        flags: [
          {
            key: 'fixed',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'percent', percentage: 20 }], value: true }],
          },
        ],
      });

      expect(flags.isEnabled('fixed', { userId: 'any' })).toBe(true); // 10 < 20

      flags.dispose();
    });

    it('should support hashKey prefix (different flags different grouping)', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          { key: 'group-a', defaultValue: false, rules: [{ conditions: [{ type: 'percent', percentage: 50, hashKey: 'a' }], value: true }] },
          { key: 'group-b', defaultValue: false, rules: [{ conditions: [{ type: 'percent', percentage: 50, hashKey: 'b' }], value: true }] },
        ],
      });

      // 同一 userId 在不同 hashKey 下可能不同分组（独立灰度）
      // 仅验证不抛错且稳定（同 flag 同 userId 多次一致）
      const a1 = flags.isEnabled('group-a', { userId: 'u1' });
      const a2 = flags.isEnabled('group-a', { userId: 'u1' });
      expect(a1).toBe(a2);

      flags.dispose();
    });
  });

  describe('规则评估：custom 条件与组合', () => {
    it('should evaluate custom predicate', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'custom',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'custom', predicate: (ctx) => ctx.environment === 'prod' }], value: true }],
          },
        ],
      });

      expect(flags.isEnabled('custom', { environment: 'prod' })).toBe(true);
      expect(flags.isEnabled('custom', { environment: 'dev' })).toBe(false);

      flags.dispose();
    });

    it('should treat custom predicate throw as no-match', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'bad-custom',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'custom', predicate: () => { throw new Error('broken'); } }], value: true }],
          },
        ],
      });

      expect(flags.isEnabled('bad-custom')).toBe(false); // 抛错视为不匹配 → defaultValue

      flags.dispose();
    });

    it('should combine conditions with all (AND, default)', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'and-flag',
            defaultValue: false,
            rules: [{
              conditions: [
                { type: 'environment', values: ['production'] },
                { type: 'attribute', key: 'tenant', operator: 'eq', value: 'acme' },
              ],
              combinator: 'all',
              value: true,
            }],
          },
        ],
      });

      // 两条件都满足才启用
      expect(flags.isEnabled('and-flag', { environment: 'production', attributes: { tenant: 'acme' } })).toBe(true);
      expect(flags.isEnabled('and-flag', { environment: 'production', attributes: { tenant: 'other' } })).toBe(false);
      expect(flags.isEnabled('and-flag', { environment: 'dev', attributes: { tenant: 'acme' } })).toBe(false);

      flags.dispose();
    });

    it('should combine conditions with any (OR)', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'or-flag',
            defaultValue: false,
            rules: [{
              conditions: [
                { type: 'environment', values: ['production'] },
                { type: 'attribute', key: 'tenant', operator: 'eq', value: 'acme' },
              ],
              combinator: 'any',
              value: true,
            }],
          },
        ],
      });

      // 任一条件满足即启用
      expect(flags.isEnabled('or-flag', { environment: 'production', attributes: { tenant: 'other' } })).toBe(true);
      expect(flags.isEnabled('or-flag', { environment: 'dev', attributes: { tenant: 'acme' } })).toBe(true);
      expect(flags.isEnabled('or-flag', { environment: 'dev', attributes: { tenant: 'other' } })).toBe(false);

      flags.dispose();
    });

    it('should combine conditions with none (NAND)', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'none-flag',
            defaultValue: false,
            rules: [{
              conditions: [
                { type: 'environment', values: ['blocked-env'] },
              ],
              combinator: 'none',
              value: true,
            }],
          },
        ],
      });

      // 所有条件不满足才启用（blocked-env 被排除）
      expect(flags.isEnabled('none-flag', { environment: 'production' })).toBe(true); // 不在 blocked 列表
      expect(flags.isEnabled('none-flag', { environment: 'blocked-env' })).toBe(false); // 在 blocked 列表 → 规则不匹配 → defaultValue

      flags.dispose();
    });

    it('should match rule with empty conditions (marker rule)', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'marker',
            defaultValue: false,
            rules: [{ conditions: [], value: true }], // 无条件恒匹配
          },
        ],
      });

      expect(flags.isEnabled('marker')).toBe(true); // 恒匹配 → value: true

      flags.dispose();
    });

    it('should short-circuit on first matching rule', () => {
      const callOrder: number[] = [];
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'multi-rule',
            defaultValue: false,
            rules: [
              { name: 'r1', conditions: [{ type: 'custom', predicate: () => { callOrder.push(1); return false; } }] },
              { name: 'r2', conditions: [{ type: 'custom', predicate: () => { callOrder.push(2); return true; } }], value: true },
              { name: 'r3', conditions: [{ type: 'custom', predicate: () => { callOrder.push(3); return true; } }], value: false },
            ],
          },
        ],
      });

      const result = flags.evaluate('multi-rule');
      expect(result.value).toBe(true); // r2 匹配（首个）
      expect(result.matchedRule).toBe('r2');
      expect(callOrder).toEqual([1, 2]); // r3 未评估（短路）

      flags.dispose();
    });
  });

  describe('开关状态与默认值', () => {
    it('should return defaultValue when no rule matches', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'no-match',
            defaultValue: true,
            rules: [{ conditions: [{ type: 'environment', values: ['never'] }], value: false }],
          },
        ],
      });

      expect(flags.isEnabled('no-match')).toBe(true); // defaultValue（规则不匹配）

      flags.dispose();
    });

    it('should return defaultValue for disabled flag (skip rules)', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'disabled',
            defaultValue: false,
            enabled: false, // 禁用
            rules: [{ conditions: [], value: true }], // 恒匹配但禁用跳过
          },
        ],
      });

      expect(flags.isEnabled('disabled')).toBe(false); // 禁用 → defaultValue

      flags.dispose();
    });

    it('should use rule value when specified, else defaultValue', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'no-value-rule',
            defaultValue: true,
            rules: [{ conditions: [{ type: 'environment', values: ['prod'] }] }], // 无 value → defaultValue
          },
        ],
      });

      expect(flags.isEnabled('no-value-rule', { environment: 'prod' })).toBe(true); // 规则匹配但无 value → defaultValue

      flags.dispose();
    });
  });

  describe('评估详情与批量', () => {
    it('should return evaluation detail (matchedRule/duration)', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'detail',
            defaultValue: false,
            rules: [{ name: 'prod-rule', conditions: [{ type: 'environment', values: ['production'] }], value: true }],
          },
        ],
      });

      const evaluation = flags.evaluate('detail', { environment: 'production' });
      expect(evaluation.key).toBe('detail');
      expect(evaluation.value).toBe(true);
      expect(evaluation.matchedRule).toBe('prod-rule');
      expect(evaluation.duration).toBeGreaterThanOrEqual(0);
      expect(evaluation.timestamp).toBeGreaterThan(0);

      flags.dispose();
    });

    it('should report undefined matchedRule for defaultValue', () => {
      const flags = new FeatureFlagCenter({
        flags: [{ key: 'plain', defaultValue: true }], // 无规则
      });

      const evaluation = flags.evaluate('plain');
      expect(evaluation.value).toBe(true);
      expect(evaluation.matchedRule).toBeUndefined();

      flags.dispose();
    });

    it('should evaluate batch with shared context', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          { key: 'batch-a', defaultValue: false, rules: [{ conditions: [{ type: 'environment', values: ['prod'] }], value: true }] },
          { key: 'batch-b', defaultValue: true },
        ],
      });

      const results = flags.evaluateBatch(['batch-a', 'batch-b', 'nonexistent'], { environment: 'prod' });

      expect(results['batch-a'].value).toBe(true);
      expect(results['batch-b'].value).toBe(true);
      expect(results['nonexistent']).toBeUndefined(); // 未注册跳过（容错）

      flags.dispose();
    });

    it('should throw for undefined flag in single evaluate', () => {
      const flags = new FeatureFlagCenter();
      expect(() => flags.evaluate('nonexistent')).toThrow();
      flags.dispose();
    });
  });

  describe('评估缓存', () => {
    it('should cache evaluations when enableCache', () => {
      let evalCount = 0;
      const flags = new FeatureFlagCenter({
        enableCache: true,
        flags: [
          {
            key: 'cached',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'custom', predicate: () => { evalCount++; return true; } }], value: true }],
          },
        ],
      });

      // 首次评估：规则执行
      expect(flags.isEnabled('cached')).toBe(true);
      expect(evalCount).toBe(1);

      // 二次评估（同上下文）：缓存命中，规则不执行
      expect(flags.isEnabled('cached')).toBe(true);
      expect(evalCount).toBe(1); // 未增加

      expect(flags.getStats().cacheHitCount).toBe(1);

      flags.dispose();
    });

    it('should invalidate cache on defineFlag (same key)', () => {
      const flags = new FeatureFlagCenter({
        enableCache: true,
        flags: [{ key: 'inv', defaultValue: false }],
      });

      expect(flags.isEnabled('inv')).toBe(false); // 缓存写入

      flags.defineFlag({ key: 'inv', defaultValue: true }); // 定义变更 → 缓存清除

      expect(flags.isEnabled('inv')).toBe(true); // 重新评估（新定义）

      flags.dispose();
    });

    it('should invalidate cache on removeFlag', () => {
      const flags = new FeatureFlagCenter({ enableCache: true });
      flags.defineFlag({ key: 'rm', defaultValue: true });

      expect(flags.isEnabled('rm')).toBe(true); // 缓存写入
      flags.removeFlag('rm');

      expect(() => flags.isEnabled('rm')).toThrow(); // 移除后抛错（缓存已清）

      flags.dispose();
    });

    it('should differentiate cache by context (userId)', () => {
      let evalCount = 0;
      const flags = new FeatureFlagCenter({
        enableCache: true,
        flags: [
          {
            key: 'ctx-cache',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'custom', predicate: () => { evalCount++; return true; } }], value: true }],
          },
        ],
      });

      flags.isEnabled('ctx-cache', { userId: 'u1' }); // 评估 1
      flags.isEnabled('ctx-cache', { userId: 'u2' }); // 评估 2（不同 userId → 不同缓存键）
      expect(evalCount).toBe(2);

      flags.isEnabled('ctx-cache', { userId: 'u1' }); // 缓存命中（u1 已评估）
      expect(evalCount).toBe(2); // 未增加

      flags.dispose();
    });

    it('should not cache when enableCache=false (default)', () => {
      let evalCount = 0;
      const flags = new FeatureFlagCenter({
        flags: [
          {
            key: 'no-cache',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'custom', predicate: () => { evalCount++; return true; } }], value: true }],
          },
        ],
      });

      flags.isEnabled('no-cache');
      flags.isEnabled('no-cache');
      expect(evalCount).toBe(2); // 无缓存：每次评估

      expect(flags.getStats().cacheHitCount).toBe(0);

      flags.dispose();
    });

    it('should clearCache manually', () => {
      let evalCount = 0;
      const flags = new FeatureFlagCenter({
        enableCache: true,
        flags: [
          {
            key: 'manual-clear',
            defaultValue: false,
            rules: [{ conditions: [{ type: 'custom', predicate: () => { evalCount++; return true; } }], value: true }],
          },
        ],
      });

      flags.isEnabled('manual-clear'); // 评估 1 + 缓存
      flags.clearCache(); // 手动清除
      flags.isEnabled('manual-clear'); // 重新评估
      expect(evalCount).toBe(2);

      flags.dispose();
    });
  });

  describe('defaultContext', () => {
    it('should apply defaultContext when no context passed', () => {
      const flags = new FeatureFlagCenter({
        defaultContext: { environment: 'production' },
        flags: [
          { key: 'dc', defaultValue: false, rules: [{ conditions: [{ type: 'environment', values: ['production'] }], value: true }] },
        ],
      });

      expect(flags.isEnabled('dc')).toBe(true); // defaultContext.environment=production

      flags.dispose();
    });

    it('should override defaultContext with explicit context', () => {
      const flags = new FeatureFlagCenter({
        defaultContext: { environment: 'production' },
        flags: [
          { key: 'dc-override', defaultValue: false, rules: [{ conditions: [{ type: 'environment', values: ['development'] }], value: true }] },
        ],
      });

      expect(flags.isEnabled('dc-override', { environment: 'development' })).toBe(true); // 显式覆盖

      flags.dispose();
    });
  });

  describe('统计与生命周期', () => {
    it('should report stats correctly', () => {
      const flags = new FeatureFlagCenter({
        flags: [
          { key: 's1', defaultValue: true },
          { key: 's2', defaultValue: false, enabled: false },
          { key: 's3', defaultValue: false },
        ],
      });

      flags.isEnabled('s1');
      flags.isEnabled('s3');

      const stats = flags.getStats();
      expect(stats.flagCount).toBe(3);
      expect(stats.evaluationCount).toBe(2);
      expect(stats.enabledFlagCount).toBe(2); // s1 + s3（s2 禁用）

      flags.dispose();
    });

    it('should dispose cleanly', () => {
      const flags = new FeatureFlagCenter({ flags: [{ key: 'd', defaultValue: true }] });
      flags.dispose();

      expect(flags.hasFlag('d')).toBe(false);
      expect(() => flags.isEnabled('d')).toThrow(); // dispose 后评估抛错（未注册）
      expect(() => flags.dispose()).not.toThrow(); // 二次 dispose 静默
    });

    it('should create via factory function', () => {
      const flags = createFeatureFlagCenter({ flags: [{ key: 'f', defaultValue: true }] });
      expect(flags.isEnabled('f')).toBe(true);
      flags.dispose();
    });
  });

  describe('ConfigCenter 协同（开关值远程下发场景）', () => {
    it('should work with external config source (manual sync pattern)', () => {
      // 模拟远程下发开关定义：外部配置源 → defineFlag 同步
      const flags = new FeatureFlagCenter();

      // 远程配置（模拟 ConfigCenter 下发）
      const remoteFlags: FeatureFlagDefinition[] = [
        { key: 'remote-1', defaultValue: false, rules: [{ conditions: [{ type: 'percent', percentage: 100 }], value: true }] },
        { key: 'remote-2', defaultValue: true },
      ];

      // 同步到开关中心（应用层模式）
      remoteFlags.forEach((f) => flags.defineFlag(f));

      expect(flags.isEnabled('remote-1')).toBe(true); // 100% 灰度
      expect(flags.isEnabled('remote-2')).toBe(true); // defaultValue

      flags.dispose();
    });
  });
});