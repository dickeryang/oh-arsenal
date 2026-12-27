import { ABTestManager, createABTestManager } from '../src/abtest';
import type { ExperimentDefinition, ABTestConfig } from '../src/abtest-types';

/**
 * OH-Arsenal A/B 测试单元测试
 *
 * 覆盖：实验定义管理、生命周期转换、流量分配（稳定哈希/权重归一化）、
 * 指标收集（白名单/环形缓冲/批量）、显著性检验（z-test/置信区间/lift）、
 * 报告生成、FeatureFlag 集成上下文、统计与生命周期。
 */
describe('ABTestManager', () => {
  /** 标准实验定义：50/50 分流 */
  const checkoutExperiment: ExperimentDefinition = {
    key: 'checkout-redesign',
    name: '结账页重设计',
    variants: [
      { value: 'control', weight: 50, description: '原结账页' },
      { value: 'treatment', weight: 50, description: '新结账页', config: { layout: 'v2' } },
    ],
    metrics: ['conversion-rate', 'avg-order-value'],
    minSampleSize: 100,
  };

  describe('实验定义管理', () => {
    it('should register experiments from config', () => {
      const abtest = new ABTestManager({ experiments: [checkoutExperiment] });

      expect(abtest.hasExperiment('checkout-redesign')).toBe(true);
      expect(abtest.hasExperiment('nonexistent')).toBe(false);
      expect(abtest.listExperiments()).toEqual(['checkout-redesign']);

      abtest.dispose();
    });

    it('should define/remove experiment dynamically', () => {
      const abtest = new ABTestManager();

      abtest.defineExperiment(checkoutExperiment);
      expect(abtest.hasExperiment('checkout-redesign')).toBe(true);

      abtest.removeExperiment('checkout-redesign');
      expect(abtest.hasExperiment('checkout-redesign')).toBe(false);
      expect(abtest.removeExperiment('nonexistent')).toBe(false);

      abtest.dispose();
    });

    it('should throw on invalid experiment definition', () => {
      const abtest = new ABTestManager();

      expect(() => abtest.defineExperiment({ key: '', variants: [{ value: 'a', weight: 1 }, { value: 'b', weight: 1 }] })).toThrow();
      expect(() => abtest.defineExperiment({ key: 'x', variants: [{ value: 'a', weight: 1 }] })).toThrow(); // < 2 variants
      expect(() => abtest.defineExperiment({ key: 'y', variants: [{ value: 'a', weight: -1 }, { value: 'b', weight: 1 }] })).toThrow(); // negative weight

      abtest.dispose();
    });

    it('should get experiment definition as copy (no mutation)', () => {
      const abtest = new ABTestManager({ experiments: [checkoutExperiment] });

      const definition = abtest.getExperiment('checkout-redesign');
      expect(definition).toBeDefined();
      expect(definition!.variants).toHaveLength(2);

      // 修改副本不影响内部
      definition!.variants[0].value = 'hacked';
      expect(abtest.getExperiment('checkout-redesign')!.variants[0].value).toBe('control');

      abtest.dispose();
    });

    it('should return undefined for unknown experiment', () => {
      const abtest = new ABTestManager();
      expect(abtest.getExperiment('nonexistent')).toBeUndefined();
      abtest.dispose();
    });

    it('should filter experiments by status and tag', () => {
      const abtest = new ABTestManager({
        experiments: [
          { ...checkoutExperiment, key: 'exp-a', tags: ['beta'] },
          { ...checkoutExperiment, key: 'exp-b', tags: ['internal'] },
          { ...checkoutExperiment, key: 'exp-c' },
        ],
      });
      abtest.start('exp-a');

      expect(abtest.listExperimentsByStatus('running')).toEqual(['exp-a']);
      expect(abtest.listExperimentsByStatus('draft')).toEqual(['exp-b', 'exp-c']);
      expect(abtest.listExperimentsByTag('beta')).toEqual(['exp-a']);
      expect(abtest.listExperimentsByTag('internal')).toEqual(['exp-b']);

      abtest.dispose();
    });

    it('should preserve status on same-key redefine', () => {
      const abtest = new ABTestManager({ experiments: [checkoutExperiment] });
      abtest.start('checkout-redesign');

      // 同 key 覆盖定义：保留 running 状态
      abtest.defineExperiment({ ...checkoutExperiment, name: 'updated name' });

      expect(abtest.getStatus('checkout-redesign')).toBe('running');
      expect(abtest.getExperiment('checkout-redesign')!.name).toBe('updated name');

      abtest.dispose();
    });
  });

  describe('实验生命周期', () => {
    let abtest: ABTestManager;

    beforeEach(() => {
      abtest = new ABTestManager({ experiments: [checkoutExperiment] });
    });

    afterEach(() => {
      abtest.dispose();
    });

    it('should start experiment (draft → running)', () => {
      expect(abtest.getStatus('checkout-redesign')).toBe('draft');
      expect(abtest.start('checkout-redesign')).toBe(true);
      expect(abtest.getStatus('checkout-redesign')).toBe('running');
    });

    it('should pause/resume experiment', () => {
      abtest.start('checkout-redesign');
      expect(abtest.pause('checkout-redesign')).toBe(true);
      expect(abtest.getStatus('checkout-redesign')).toBe('paused');

      // paused → running（恢复）
      expect(abtest.start('checkout-redesign')).toBe(true);
      expect(abtest.getStatus('checkout-redesign')).toBe('running');
    });

    it('should complete experiment (running → completed)', () => {
      abtest.start('checkout-redesign');
      expect(abtest.complete('checkout-redesign')).toBe(true);
      expect(abtest.getStatus('checkout-redesign')).toBe('completed');
    });

    it('should archive experiment (terminal state)', () => {
      abtest.start('checkout-redesign');
      expect(abtest.archive('checkout-redesign')).toBe(true);
      expect(abtest.getStatus('checkout-redesign')).toBe('archived');

      // archived 终态：不可转换
      expect(abtest.start('checkout-redesign')).toBe(false);
      expect(abtest.pause('checkout-redesign')).toBe(false);
      expect(abtest.complete('checkout-redesign')).toBe(false);
      expect(abtest.archive('checkout-redesign')).toBe(true); // 幂等
    });

    it('should reject invalid transitions', () => {
      // draft → paused（非法：draft 只能 → running）
      expect(abtest.pause('checkout-redesign')).toBe(false);
      // draft → completed（非法）
      expect(abtest.complete('checkout-redesign')).toBe(false);
      // draft → archived（非法）
      expect(abtest.archive('checkout-redesign')).toBe(false);
      // completed → running（非法：completed 只能 → archived）
      abtest.start('checkout-redesign');
      abtest.complete('checkout-redesign');
      expect(abtest.start('checkout-redesign')).toBe(false);
    });

    it('should be idempotent on same-status transition', () => {
      abtest.start('checkout-redesign');
      expect(abtest.start('checkout-redesign')).toBe(true); // 已 running：幂等
      expect(abtest.getStatus('checkout-redesign')).toBe('running');
    });

    it('should return false for unknown experiment', () => {
      expect(abtest.start('nonexistent')).toBe(false);
      expect(abtest.pause('nonexistent')).toBe(false);
    });

    it('should fire onStatusChange callback', () => {
      const changes: Array<{ experiment: string; from: string; to: string }> = [];
      const m = new ABTestManager({
        experiments: [checkoutExperiment],
        onStatusChange: (exp, from, to) => changes.push({ experiment: exp, from, to }),
      });

      m.start('checkout-redesign');
      m.pause('checkout-redesign');
      m.complete('checkout-redesign');

      expect(changes).toEqual([
        { experiment: 'checkout-redesign', from: 'draft', to: 'running' },
        { experiment: 'checkout-redesign', from: 'running', to: 'paused' },
        { experiment: 'checkout-redesign', from: 'paused', to: 'completed' },
      ]);

      m.dispose();
    });

    it('should not break when onStatusChange throws', () => {
      const m = new ABTestManager({
        experiments: [checkoutExperiment],
        onStatusChange: () => { throw new Error('callback broken'); },
      });

      expect(() => m.start('checkout-redesign')).not.toThrow();
      expect(m.getStatus('checkout-redesign')).toBe('running'); // 状态仍转换

      m.dispose();
    });

    it('should record startedAt/endedAt', () => {
      abtest.start('checkout-redesign');
      const started = abtest.getExperiment('checkout-redesign')!.startedAt;
      expect(started).toBeGreaterThan(0);

      abtest.complete('checkout-redesign');
      const ended = abtest.getExperiment('checkout-redesign')!.endedAt;
      expect(ended).toBeGreaterThan(0);
      expect(ended!).toBeGreaterThanOrEqual(started!);
    });
  });

  describe('流量分配', () => {
    let abtest: ABTestManager;

    beforeEach(() => {
      abtest = new ABTestManager({ experiments: [checkoutExperiment] });
      abtest.start('checkout-redesign');
    });

    afterEach(() => {
      abtest.dispose();
    });

    it('should assign variant stably for same userId', () => {
      const first = abtest.getVariant('checkout-redesign', 'user-123');
      expect(first).toBeDefined();
      expect(first!.participating).toBe(true);
      expect(['control', 'treatment']).toContain(first!.variant);

      // 同 userId 多次分配：恒定（缓存 + 稳定哈希）
      for (let i = 0; i < 10; i++) {
        expect(abtest.getVariant('checkout-redesign', 'user-123')!.variant).toBe(first!.variant);
      }
    });

    it('should distribute roughly 50/50 across users (50/50 weight)', () => {
      let controlCount = 0;
      let treatmentCount = 0;
      for (let i = 0; i < 1000; i++) {
        const assignment = abtest.getVariant('checkout-redesign', `user-${i}`);
        if (assignment!.variant === 'control') controlCount++;
        else treatmentCount++;
      }
      // 宽松区间 40%-60%（哈希分布偏差防御）
      expect(controlCount).toBeGreaterThan(400);
      expect(controlCount).toBeLessThan(600);
      expect(treatmentCount).toBeGreaterThan(400);
      expect(treatmentCount).toBeLessThan(600);
      expect(controlCount + treatmentCount).toBe(1000);
    });

    it('should respect unequal weights (90/10)', () => {
      const m = new ABTestManager({
        experiments: [{
          key: 'unequal',
          variants: [
            { value: 'control', weight: 90 },
            { value: 'treatment', weight: 10 },
          ],
        }],
      });
      m.start('unequal');

      let controlCount = 0;
      for (let i = 0; i < 1000; i++) {
        if (m.getVariant('unequal', `user-${i}`)!.variant === 'control') controlCount++;
      }
      // 90% 权重：约 900（宽松 80%-95%）
      expect(controlCount).toBeGreaterThan(800);
      expect(controlCount).toBeLessThan(950);

      m.dispose();
    });

    it('should not allocate for non-running experiments', () => {
      const m = new ABTestManager({ experiments: [checkoutExperiment] }); // draft 状态

      const assignment = m.getVariant('checkout-redesign', 'user-123');
      expect(assignment!.participating).toBe(false); // draft：不参与
      expect(assignment!.variant).toBe(''); // 无分支

      m.start('checkout-redesign');
      const running = m.getVariant('checkout-redesign', 'user-123');
      expect(running!.participating).toBe(true);

      m.dispose();
    });

    it('should return cached assignment with participating=false for paused', () => {
      const running = abtest.getVariant('checkout-redesign', 'user-123');
      abtest.pause('checkout-redesign');

      const paused = abtest.getVariant('checkout-redesign', 'user-123');
      expect(paused!.participating).toBe(false); // paused：不参与新分配
      expect(paused!.variant).toBe(running!.variant); // 但返回缓存分组（历史一致）
    });

    it('should return undefined for unknown experiment', () => {
      expect(abtest.getVariant('nonexistent', 'user-123')).toBeUndefined();
    });

    it('should handle userId-less assignment (random, non-deterministic)', () => {
      // 无 userId：随机哈希，多次可能不同（不稳定是预期行为）
      const results = new Set<string>();
      for (let i = 0; i < 20; i++) {
        const assignment = abtest.getVariant('checkout-redesign');
        expect(assignment!.participating).toBe(true);
        results.add(assignment!.variant);
      }
      expect(results.size).toBeGreaterThan(0); // 至少一种结果
    });

    it('should report normalized weight percentage', () => {
      const assignment = abtest.getVariant('checkout-redesign', 'user-123');
      // 50/50：weight 归一化为 50%
      expect(assignment!.weight).toBe(50);
    });

    it('should use custom hashFn', () => {
      // 自定义哈希：固定返回 0.9 → 落入 treatment（50/50 的 >0.5 区间）
      const m = new ABTestManager({
        hashFn: () => 0.9,
        experiments: [checkoutExperiment],
      });
      m.start('checkout-redesign');

      expect(m.getVariant('checkout-redesign', 'any-user')!.variant).toBe('treatment'); // 0.9 * 100 = 90 > 50 → treatment

      m.dispose();
    });
  });

  describe('变体配置与 FeatureFlag 集成', () => {
    let abtest: ABTestManager;

    beforeEach(() => {
      abtest = new ABTestManager({ experiments: [checkoutExperiment] });
      abtest.start('checkout-redesign');
    });

    afterEach(() => {
      abtest.dispose();
    });

    it('should return variant config for assigned variant', () => {
      const assignment = abtest.getVariant('checkout-redesign', 'user-123');
      const config = abtest.getVariantConfig('checkout-redesign', 'user-123');

      if (assignment!.variant === 'treatment') {
        expect(config).toEqual({ layout: 'v2' }); // treatment 分支有 config
      } else {
        expect(config).toBeUndefined(); // control 分支无 config
      }
    });

    it('should return undefined config for non-participating', () => {
      const m = new ABTestManager({ experiments: [checkoutExperiment] }); // draft

      expect(m.getVariantConfig('checkout-redesign', 'user-123')).toBeUndefined(); // 未参与
      m.dispose();
    });

    it('should provide FeatureFlag integration context', () => {
      const assignment = abtest.getVariant('checkout-redesign', 'user-123');
      const flagContext = abtest.getFlagContext('checkout-redesign', 'user-123');

      expect(flagContext).toBeDefined();
      expect(flagContext!.attributes['checkout-redesign']).toBe(assignment!.variant);
      // 可合并到 FeatureFlag 评估 context：
      // flags.isEnabled('new-checkout', { ...baseContext, ...flagContext });
    });

    it('should return undefined flag context for non-participating', () => {
      const m = new ABTestManager({ experiments: [checkoutExperiment] }); // draft
      expect(m.getFlagContext('checkout-redesign', 'user-123')).toBeUndefined();
      m.dispose();
    });
  });

  describe('指标收集', () => {
    let abtest: ABTestManager;

    beforeEach(() => {
      abtest = new ABTestManager({ experiments: [checkoutExperiment] });
      abtest.start('checkout-redesign');
    });

    afterEach(() => {
      abtest.dispose();
    });

    it('should collect metric observations for running experiment', () => {
      abtest.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', 1);
      abtest.trackMetric('checkout-redesign', 'user-2', 'conversion-rate', 0);

      const report = abtest.getReport('checkout-redesign');
      expect(report!.totalObservations).toBe(2);
      expect(report!.totalUsers).toBe(2);
    });

    it('should not collect for non-running experiment', () => {
      const m = new ABTestManager({ experiments: [checkoutExperiment] }); // draft

      m.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', 1);
      const report = m.getReport('checkout-redesign');
      expect(report!.totalObservations).toBe(0); // draft：不收集

      m.dispose();
    });

    it('should not collect for unknown experiment', () => {
      abtest.trackMetric('nonexistent', 'user-1', 'conversion-rate', 1);
      // 透传不记录（不抛错）
      expect(abtest.getStats().observationCount).toBe(0);
    });

    it('should respect metrics whitelist', () => {
      // checkoutExperiment.metrics = ['conversion-rate', 'avg-order-value']
      abtest.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', 1); // 白名单内：收集
      abtest.trackMetric('checkout-redesign', 'user-1', 'unlisted-metric', 1); // 白名单外：不收集

      const report = abtest.getReport('checkout-redesign');
      expect(report!.totalObservations).toBe(1); // 仅白名单内
    });

    it('should collect any metric when metrics not specified', () => {
      const m = new ABTestManager({
        experiments: [{ key: 'no-metrics', variants: [{ value: 'a', weight: 1 }, { value: 'b', weight: 1 }] }],
      });
      m.start('no-metrics');

      m.trackMetric('no-metrics', 'user-1', 'any-metric', 1);
      m.trackMetric('no-metrics', 'user-2', 'another-metric', 2);

      const report = m.getReport('no-metrics');
      expect(report!.totalObservations).toBe(2); // 无白名单：任意指标收集

      m.dispose();
    });

    it('should not collect non-finite values', () => {
      abtest.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', NaN);
      abtest.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', Infinity);
      abtest.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', 1); // valid

      const report = abtest.getReport('checkout-redesign');
      expect(report!.totalObservations).toBe(1); // 仅有效值
    });

    it('should collect batch metrics', () => {
      abtest.trackMetricBatch('checkout-redesign', 'conversion-rate', [
        { userId: 'user-1', value: 1 },
        { userId: 'user-2', value: 0 },
        { userId: 'user-3', value: 1 },
      ]);

      const report = abtest.getReport('checkout-redesign');
      expect(report!.totalObservations).toBe(3);
      expect(report!.totalUsers).toBe(3);
    });

    it('should fire onObservation callback', () => {
      const observations: Array<{ metric: string; value: number }> = [];
      const m = new ABTestManager({
        experiments: [checkoutExperiment],
        onObservation: (obs) => observations.push({ metric: obs.metric, value: obs.value }),
      });
      m.start('checkout-redesign');

      m.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', 1);

      expect(observations).toHaveLength(1);
      expect(observations[0]).toEqual({ metric: 'conversion-rate', value: 1 });

      m.dispose();
    });

    it('should not break when onObservation throws', () => {
      const m = new ABTestManager({
        experiments: [checkoutExperiment],
        onObservation: () => { throw new Error('callback broken'); },
      });
      m.start('checkout-redesign');

      expect(() => m.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', 1)).not.toThrow();
      expect(m.getStats().observationCount).toBe(1); // 仍记录

      m.dispose();
    });

    it('should not collect when enableMetrics=false', () => {
      const m = new ABTestManager({
        experiments: [checkoutExperiment],
        enableMetrics: false,
      });
      m.start('checkout-redesign');

      m.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', 1);
      expect(m.getStats().observationCount).toBe(0); // 禁用：不收集

      m.dispose();
    });

    it('should respect maxObservations ring buffer', () => {
      const m = new ABTestManager({
        experiments: [{ key: 'ring', variants: [{ value: 'a', weight: 1 }, { value: 'b', weight: 1 }], metrics: ['m'] }],
        maxObservations: 5,
      });
      m.start('ring');

      for (let i = 0; i < 10; i++) {
        m.trackMetric('ring', `user-${i}`, 'm', i);
      }

      expect(m.getStats().observationCount).toBe(5); // 环形缓冲上限 5

      m.dispose();
    });

    it('should clear observations', () => {
      abtest.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', 1);
      expect(abtest.getStats().observationCount).toBe(1);

      abtest.clearObservations();
      expect(abtest.getStats().observationCount).toBe(0);
    });

    it('should attribute observation to correct variant', () => {
      // 找到 control 分支的 user 和 treatment 分支的 user
      let controlUser = '';
      let treatmentUser = '';
      for (let i = 0; i < 100; i++) {
        const assignment = abtest.getVariant('checkout-redesign', `user-${i}`);
        if (assignment!.variant === 'control' && !controlUser) controlUser = `user-${i}`;
        if (assignment!.variant === 'treatment' && !treatmentUser) treatmentUser = `user-${i}`;
        if (controlUser && treatmentUser) break;
      }

      abtest.trackMetric('checkout-redesign', controlUser, 'conversion-rate', 1);
      abtest.trackMetric('checkout-redesign', treatmentUser, 'conversion-rate', 0);

      const report = abtest.getReport('checkout-redesign');
      // 验证观测归到正确分支
      const controlStats = report!.variantStats.control['conversion-rate'];
      const treatmentStats = report!.variantStats.treatment['conversion-rate'];
      expect(controlStats.count).toBe(1);
      expect(controlStats.mean).toBe(1);
      expect(treatmentStats.count).toBe(1);
      expect(treatmentStats.mean).toBe(0);
    });
  });

  describe('显著性检验（z-test）', () => {
    it('should detect significant difference with large sample + clear effect', () => {
      const m = new ABTestManager({
        experiments: [{
          key: 'clear-effect',
          variants: [{ value: 'control', weight: 50 }, { value: 'treatment', weight: 50 }],
          metrics: ['conversion'],
          minSampleSize: 100,
        }],
      });
      m.start('clear-effect');

      // control: 100 用户，20% 转化（mean=0.2）—— 显式 variant 归因
      for (let i = 0; i < 100; i++) {
        m.trackMetric('clear-effect', `c-${i}`, 'conversion', i < 20 ? 1 : 0, 'control');
      }
      // treatment: 100 用户，60% 转化（mean=0.6，显著差异）
      for (let i = 0; i < 100; i++) {
        m.trackMetric('clear-effect', `t-${i}`, 'conversion', i < 60 ? 1 : 0, 'treatment');
      }

      const report = m.getReport('clear-effect');
      const sig = report!.significance[0];

      expect(sig.significant).toBe(true); // p < 0.05
      expect(sig.pValue).toBeLessThan(0.05);
      expect(Math.abs(sig.zScore)).toBeGreaterThan(1.96);
      expect(sig.sampleSufficient).toBe(true); // 两分支均 ≥ 100
      expect(sig.lift).toBeCloseTo(2, 1); // (0.6-0.2)/0.2 = 2（200% 提升）
      expect(sig.confidenceInterval[0]).toBeGreaterThan(0); // CI 下界 > 0（显著正向）

      m.dispose();
    });

    it('should not detect significance with no real difference', () => {
      const m = new ABTestManager({
        experiments: [{
          key: 'no-diff',
          variants: [{ value: 'control', weight: 50 }, { value: 'treatment', weight: 50 }],
          metrics: ['conversion'],
          minSampleSize: 100,
        }],
      });
      m.start('no-diff');

      // 两分支相同分布（50% 转化，交替赋值保证确定性）—— 显式 variant 归因
      for (let i = 0; i < 200; i++) {
        const variant = i < 100 ? 'control' : 'treatment';
        const value = i % 2; // 交替 0/1 → 两分支均值均 ~0.5
        m.trackMetric('no-diff', `user-${i}`, 'conversion', value, variant);
      }

      const report = m.getReport('no-diff');
      const sig = report!.significance[0];

      expect(sig.significant).toBe(false); // 无显著差异
      expect(sig.pValue).toBeGreaterThan(0.05);
      expect(sig.sampleSufficient).toBe(true);

      m.dispose();
    });

    it('should mark sampleSufficient=false when below minSampleSize', () => {
      const m = new ABTestManager({
        experiments: [{
          key: 'small-sample',
          variants: [{ value: 'control', weight: 50 }, { value: 'treatment', weight: 50 }],
          metrics: ['conversion'],
          minSampleSize: 1000, // 大样本要求
        }],
      });
      m.start('small-sample');

      // 仅 10 用户每分支（远低于 1000）
      for (let i = 0; i < 10; i++) {
        m.trackMetric('small-sample', `c-${i}`, 'conversion', i < 2 ? 1 : 0);
        m.trackMetric('small-sample', `t-${i}`, 'conversion', i < 8 ? 1 : 0);
      }

      const report = m.getReport('small-sample');
      const sig = report!.significance[0];

      expect(sig.sampleSufficient).toBe(false); // 样本不足
      // 注：z/p 仍计算供参考，但标注不足

      m.dispose();
    });

    it('should compute confidence interval and lift correctly', () => {
      const m = new ABTestManager({
        experiments: [{
          key: 'ci-test',
          variants: [{ value: 'control', weight: 50 }, { value: 'treatment', weight: 50 }],
          metrics: ['revenue'],
          minSampleSize: 10,
        }],
      });
      m.start('ci-test');

      // control: revenue [10, 20]（mean=15）—— 显式 variant 归因
      for (let i = 0; i < 20; i++) {
        m.trackMetric('ci-test', `c-${i}`, 'revenue', 10 + (i % 11), 'control');
      }
      // treatment: revenue [20, 30]（mean=25）
      for (let i = 0; i < 20; i++) {
        m.trackMetric('ci-test', `t-${i}`, 'revenue', 20 + (i % 11), 'treatment');
      }

      const report = m.getReport('ci-test');
      const sig = report!.significance[0];

      expect(sig.confidenceInterval).toHaveLength(2);
      expect(sig.confidenceInterval[0]).toBeLessThan(sig.confidenceInterval[1]); // lower < upper
      // lift = (25-15)/15 ≈ 0.667
      expect(sig.lift).toBeCloseTo(0.667, 1);
      expect(sig.controlCount).toBe(20);
      expect(sig.treatmentCount).toBe(20);

      m.dispose();
    });

    it('should handle zero control mean (lift = Infinity)', () => {
      const m = new ABTestManager({
        experiments: [{
          key: 'zero-control',
          variants: [{ value: 'control', weight: 50 }, { value: 'treatment', weight: 50 }],
          metrics: ['conversion'],
          minSampleSize: 5,
        }],
      });
      m.start('zero-control');

      // control 全 0（mean=0），treatment 有转化 —— 显式 variant 归因
      for (let i = 0; i < 10; i++) {
        m.trackMetric('zero-control', `c-${i}`, 'conversion', 0, 'control');
        m.trackMetric('zero-control', `t-${i}`, 'conversion', i < 5 ? 1 : 0, 'treatment');
      }

      const report = m.getReport('zero-control');
      const sig = report!.significance[0];

      // control mean=0 → lift = Infinity（diff > 0）
      expect(sig.lift).toBe(Infinity);

      m.dispose();
    });

    it('should test multiple treatment variants against control', () => {
      const m = new ABTestManager({
        experiments: [{
          key: 'multi-variant',
          variants: [
            { value: 'control', weight: 33 },
            { value: 'treatment-a', weight: 33 },
            { value: 'treatment-b', weight: 34 },
          ],
          metrics: ['conversion'],
          minSampleSize: 10,
        }],
      });
      m.start('multi-variant');

      for (let i = 0; i < 30; i++) {
        m.trackMetric('multi-variant', `c-${i}`, 'conversion', 0);
        m.trackMetric('multi-variant', `a-${i}`, 'conversion', 1);
        m.trackMetric('multi-variant', `b-${i}`, 'conversion', i < 15 ? 1 : 0);
      }

      const report = m.getReport('multi-variant');
      // control vs treatment-a + control vs treatment-b = 2 个检验
      expect(report!.significance).toHaveLength(2);
      expect(report!.significance[0].treatment).toBe('treatment-a');
      expect(report!.significance[1].treatment).toBe('treatment-b');

      m.dispose();
    });

    it('should respect custom significanceLevel', () => {
      const m = new ABTestManager({
        significanceLevel: 0.001, // 严格（99.9% 置信度）
        experiments: [{
          key: 'strict',
          variants: [{ value: 'control', weight: 50 }, { value: 'treatment', weight: 50 }],
          metrics: ['conversion'],
          minSampleSize: 10,
        }],
      });
      m.start('strict');

      // 中等差异（可能 0.05 显著但 0.001 不显著）
      for (let i = 0; i < 50; i++) {
        m.trackMetric('strict', `c-${i}`, 'conversion', i < 10 ? 1 : 0);
        m.trackMetric('strict', `t-${i}`, 'conversion', i < 20 ? 1 : 0);
      }

      const report = m.getReport('strict');
      const sig = report!.significance[0];
      expect(sig.significanceLevel).toBe(0.001);
      // 注：具体显著性取决于实际 z/p，此处验证配置传递

      m.dispose();
    });
  });

  describe('实验报告', () => {
    let abtest: ABTestManager;

    beforeEach(() => {
      abtest = new ABTestManager({ experiments: [checkoutExperiment] });
      abtest.start('checkout-redesign');
    });

    afterEach(() => {
      abtest.dispose();
    });

    it('should generate complete report with variant stats', () => {
      abtest.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', 1);
      abtest.trackMetric('checkout-redesign', 'user-2', 'conversion-rate', 0);
      abtest.trackMetric('checkout-redesign', 'user-3', 'avg-order-value', 99.5);

      const report = abtest.getReport('checkout-redesign');
      expect(report).toBeDefined();
      expect(report!.experiment).toBe('checkout-redesign');
      expect(report!.name).toBe('结账页重设计');
      expect(report!.status).toBe('running');
      expect(report!.totalObservations).toBe(3);
      expect(report!.generatedAt).toBeGreaterThan(0);
    });

    it('should compute variant stats correctly (count/mean/variance)', () => {
      // control 分支：3 个观测 [1, 0, 1]（mean=0.667）
      // 需找到分配到 control 的用户
      let controlUsers: string[] = [];
      for (let i = 0; i < 100 && controlUsers.length < 3; i++) {
        if (abtest.getVariant('checkout-redesign', `user-${i}`)!.variant === 'control') {
          controlUsers.push(`user-${i}`);
        }
      }

      abtest.trackMetric('checkout-redesign', controlUsers[0], 'conversion-rate', 1);
      abtest.trackMetric('checkout-redesign', controlUsers[1], 'conversion-rate', 0);
      abtest.trackMetric('checkout-redesign', controlUsers[2], 'conversion-rate', 1);

      const report = abtest.getReport('checkout-redesign');
      const stats = report!.variantStats.control['conversion-rate'];

      expect(stats.count).toBe(3);
      expect(stats.sum).toBe(2);
      expect(stats.mean).toBeCloseTo(0.667, 2);
      // 样本方差 [1,0,1] mean=0.667: ((1-0.667)²+(0-0.667)²+(1-0.667)²)/2 = (0.111+0.444+0.111)/2 = 0.333
      expect(stats.variance).toBeCloseTo(0.333, 2);
      expect(stats.stdDev).toBeCloseTo(Math.sqrt(0.333), 2);
      expect(stats.min).toBe(0);
      expect(stats.max).toBe(1);
    });

    it('should return empty stats for metrics with no observations', () => {
      const report = abtest.getReport('checkout-redesign');
      // avg-order-value 无观测：空统计
      const stats = report!.variantStats.control['avg-order-value'];
      expect(stats.count).toBe(0);
      expect(stats.mean).toBe(0);
      expect(stats.variance).toBe(0);
    });

    it('should include all defined metrics in variantStats', () => {
      const report = abtest.getReport('checkout-redesign');
      // checkoutExperiment.metrics = ['conversion-rate', 'avg-order-value']
      expect(Object.keys(report!.variantStats.control)).toContain('conversion-rate');
      expect(Object.keys(report!.variantStats.control)).toContain('avg-order-value');
      expect(Object.keys(report!.variantStats.treatment)).toContain('conversion-rate');
    });

    it('should count total users (deduped)', () => {
      abtest.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', 1);
      abtest.trackMetric('checkout-redesign', 'user-1', 'avg-order-value', 50); // 同用户二次观测
      abtest.trackMetric('checkout-redesign', 'user-2', 'conversion-rate', 0);

      const report = abtest.getReport('checkout-redesign');
      expect(report!.totalObservations).toBe(3);
      expect(report!.totalUsers).toBe(2); // user-1/user-2 去重
    });

    it('should return undefined for unknown experiment', () => {
      expect(abtest.getReport('nonexistent')).toBeUndefined();
    });

    it('should generate all reports', () => {
      const m = new ABTestManager({
        experiments: [
          { ...checkoutExperiment, key: 'exp-1' },
          { ...checkoutExperiment, key: 'exp-2' },
        ],
      });
      m.start('exp-1');
      m.start('exp-2');

      const reports = m.getAllReports();
      expect(Object.keys(reports)).toHaveLength(2);
      expect(reports['exp-1']).toBeDefined();
      expect(reports['exp-2']).toBeDefined();

      m.dispose();
    });
  });

  describe('统计与生命周期', () => {
    it('should report stats correctly', () => {
      const m = new ABTestManager({
        experiments: [
          { ...checkoutExperiment, key: 'exp-1' },
          { ...checkoutExperiment, key: 'exp-2' },
        ],
      });
      m.start('exp-1'); // running
      // exp-2 draft

      m.trackMetric('exp-1', 'user-1', 'conversion-rate', 1);

      const stats = m.getStats();
      expect(stats.experimentCount).toBe(2);
      expect(stats.runningCount).toBe(1);
      expect(stats.observationCount).toBe(1);
      expect(stats.userCount).toBe(1);
      expect(stats.metricsEnabled).toBe(true);

      m.dispose();
    });

    it('should dispose cleanly', () => {
      const m = new ABTestManager({ experiments: [checkoutExperiment] });
      m.start('checkout-redesign');
      m.trackMetric('checkout-redesign', 'user-1', 'conversion-rate', 1);
      m.dispose();

      expect(m.hasExperiment('checkout-redesign')).toBe(false);
      expect(m.getStats().observationCount).toBe(0);
      expect(() => m.dispose()).not.toThrow(); // 幂等
    });

    it('should create via factory function', () => {
      const m = createABTestManager({ experiments: [checkoutExperiment] });
      expect(m.hasExperiment('checkout-redesign')).toBe(true);
      m.dispose();
    });

    it('should not operate after dispose', () => {
      const m = new ABTestManager({ experiments: [checkoutExperiment] });
      m.dispose();

      // dispose 后操作透传（不抛错）
      m.defineExperiment(checkoutExperiment);
      expect(m.hasExperiment('checkout-redesign')).toBe(false); // 未注册
      m.start('checkout-redesign');
      expect(m.getStatus('checkout-redesign')).toBe('draft'); // 未转换（disposed）
    });
  });
});