import { ProfilerImpl } from '../src/profiler';

/**
 * OH-Arsenal Profiler 健壮性边界测试
 *
 * 覆盖异常 timeSource（NaN/Infinity/时钟回拨）、统计初始化、
 * 环形缓冲边界、token 失效、分位数等值场景。
 */
describe('Profiler boundary', () => {
  let profiler: ProfilerImpl;

  beforeEach(() => {
    profiler = new ProfilerImpl({ enabled: true, maxRecords: 5, maxAlerts: 3 });
  });

  afterEach(() => {
    profiler.dispose();
  });

  describe('异常 timeSource 防护', () => {
    it('should clamp NaN duration to 0 (no statistics poisoning)', () => {
      const bad = new ProfilerImpl({ enabled: true, timeSource: () => NaN });

      bad.time('op:nan', 'test', () => undefined);

      const stat = bad.getStat('op:nan')!;
      expect(stat.count).toBe(1);
      expect(stat.avgDuration).toBe(0);
      expect(stat.minDuration).toBe(0);
      expect(stat.maxDuration).toBe(0);
      expect(Number.isFinite(stat.avgDuration)).toBe(true);

      bad.dispose();
    });

    it('should clamp Infinity duration to 0', () => {
      const bad = new ProfilerImpl({ enabled: true, timeSource: (() => {
        let first = true;
        return () => {
          if (first) { first = false; return 0; }
          return Infinity;
        };
      })() });

      bad.time('op:inf', 'test', () => undefined);

      const stat = bad.getStat('op:inf')!;
      expect(stat.avgDuration).toBe(0);
      expect(Number.isFinite(stat.minDuration)).toBe(true);
      expect(Number.isFinite(stat.maxDuration)).toBe(true);

      bad.dispose();
    });

    it('should clamp negative duration (clock rewind) to 0', () => {
      let now = 1000;
      const rewind = new ProfilerImpl({ enabled: true, timeSource: () => now });

      const token = rewind.start('op:rewind', 'test');
      now = 900; // 时钟回拨 100ms
      rewind.stop(token);

      const stat = rewind.getStat('op:rewind')!;
      expect(stat.avgDuration).toBe(0);
      expect(stat.minDuration).toBe(0);

      rewind.dispose();
    });

    it('should keep valid durations while clamping invalid ones in mixed sequence', () => {
      let now = 0;
      const mixed = new ProfilerImpl({ enabled: true, timeSource: () => now });

      // 有效：10ms
      now = 0;
      const t1 = mixed.start('op:mixed', 'test');
      now = 10;
      mixed.stop(t1);

      // 无效：时钟回拨
      const t2 = mixed.start('op:mixed', 'test');
      now = 5; // 回拨
      mixed.stop(t2);

      // 有效：又 10ms
      const t3 = mixed.start('op:mixed', 'test');
      now = 15;
      mixed.stop(t3);

      const stat = mixed.getStat('op:mixed')!;
      expect(stat.count).toBe(3);
      // total = 10 + 0 + 10 = 20, avg = 6.67
      expect(stat.avgDuration).toBeCloseTo(20 / 3, 2);
      expect(stat.minDuration).toBe(0);
      expect(stat.maxDuration).toBe(10);

      mixed.dispose();
    });
  });

  describe('minDuration 初始化健壮性', () => {
    it('should never expose Infinity in serialized stats', () => {
      profiler.time('op:ser', 'test', () => undefined);

      const stat = profiler.getStat('op:ser')!;
      // JSON 序列化不应产生 Infinity/NaN（会被转为 null）
      const json = JSON.stringify(stat);
      expect(json).not.toContain('null');
      expect(Number.isFinite(stat.minDuration)).toBe(true);
      expect(Number.isFinite(stat.maxDuration)).toBe(true);
      expect(Number.isFinite(stat.avgDuration)).toBe(true);
    });

    it('should not create stat entry for invalid-only sequence beyond clamp', () => {
      // NaN timeSource：记录被钳制为 0，stat 仍创建（count 累加）但数值全 0
      const bad = new ProfilerImpl({ enabled: true, timeSource: () => NaN });
      bad.time('op:only-nan', 'test', () => undefined);

      const stat = bad.getStat('op:only-nan')!;
      expect(stat).toBeDefined();
      expect(stat.count).toBe(1);
      expect(stat.minDuration).toBe(0);

      bad.dispose();
    });
  });

  describe('token 生命周期', () => {
    it('should invalidate pending tokens after reset()', () => {
      const token = profiler.start('op:reset', 'test');
      profiler.reset();

      // reset 后旧 token 的 stop 不应记录（pendingTimers 已清空）
      expect(() => profiler.stop(token)).not.toThrow();
      expect(profiler.getStats()).toHaveLength(0);
    });

    it('should not record stop() for unknown token', () => {
      expect(() => profiler.stop('unknown::token::123::abc')).not.toThrow();
      expect(profiler.getStats()).toHaveLength(0);
    });

    it('should handle double stop() on same token idempotently', () => {
      const token = profiler.start('op:double', 'test');
      profiler.stop(token);
      const countAfterFirst = profiler.getStat('op:double')!.count;

      profiler.stop(token); // 第二次：token 已删除，不应重复记录
      expect(profiler.getStat('op:double')!.count).toBe(countAfterFirst);
    });
  });

  describe('分位数边界', () => {
    it('should return equal values for p95/p99 on single sample', () => {
      let now = 0;
      const fixed = new ProfilerImpl({ enabled: true, timeSource: () => now });

      now = 0;
      const t = fixed.start('op:single', 'test');
      now = 7;
      fixed.stop(t);

      const stat = fixed.getStat('op:single')!;
      expect(stat.count).toBe(1);
      expect(stat.p95Duration).toBe(7);
      expect(stat.p99Duration).toBe(7);
      expect(stat.minDuration).toBe(7);
      expect(stat.maxDuration).toBe(7);

      fixed.dispose();
    });

    it('should interpolate correctly for p99 on two-element array', () => {
      // 构造 durations: [1, 49]（第二次 start 时 now 已为 1，stop 时 50 → 49）
      // p95 rank = 0.95 * 1 = 0.95 → sorted[0]*0.05 + sorted[1]*0.95 = 1*0.05 + 49*0.95 = 46.6
      // p99 rank = 0.99 * 1 = 0.99 → sorted[0]*0.01 + sorted[1]*0.99 = 1*0.01 + 49*0.99 = 48.52
      let now = 0;
      const fixed = new ProfilerImpl({ enabled: true, timeSource: () => now });

      now = 0;
      const t1 = fixed.start('op:interp', 'test');
      now = 1;
      fixed.stop(t1);

      const t2 = fixed.start('op:interp', 'test'); // start 时 now=1
      now = 50;
      fixed.stop(t2); // duration = 50 - 1 = 49

      const stat = fixed.getStat('op:interp')!;
      expect(stat.count).toBe(2);
      expect(stat.minDuration).toBe(1);
      expect(stat.maxDuration).toBe(49);
      expect(stat.p95Duration).toBeCloseTo(1 * 0.05 + 49 * 0.95, 1); // 46.6
      expect(stat.p99Duration).toBeCloseTo(1 * 0.01 + 49 * 0.99, 1); // 48.52

      fixed.dispose();
    });

    it('should handle all-equal durations without interpolation artifacts', () => {
      let now = 0;
      const fixed = new ProfilerImpl({ enabled: true, timeSource: () => now });

      for (let i = 0; i < 5; i++) {
        now = i * 10;
        const t = fixed.start('op:equal', 'test');
        now = i * 10 + 10;
        fixed.stop(t);
      }

      const stat = fixed.getStat('op:equal')!;
      expect(stat.count).toBe(5);
      expect(stat.p95Duration).toBe(10);
      expect(stat.p99Duration).toBe(10);
      expect(stat.minDuration).toBe(10);
      expect(stat.maxDuration).toBe(10);

      fixed.dispose();
    });
  });

  describe('环形缓冲边界', () => {
    it('should bound durations array by maxRecords (percentile stability)', () => {
      const small = new ProfilerImpl({ enabled: true, maxRecords: 3, timeSource: (() => {
        let n = 0;
        return () => (n += 1);
      })() });

      // 推入 10 条记录（maxRecords=3）
      for (let i = 0; i < 10; i++) {
        small.time('op:bound', 'test', () => undefined);
      }

      // records 与 durations 均受 maxRecords 限制
      expect(small.getRecords().length).toBeLessThanOrEqual(3);
      const stat = small.getStat('op:bound')!;
      expect(stat.count).toBe(10); // count 累计所有
      // 分位数基于最近 3 条（durations 数组上限 3）
      expect(Number.isFinite(stat.p95Duration)).toBe(true);

      small.dispose();
    });

    it('should bound alerts by maxAlerts', () => {
      const alerting = new ProfilerImpl({
        enabled: true,
        maxAlerts: 2,
        defaultThreshold: 1,
        timeSource: (() => {
          let n = 0;
          return () => (n += 100); // 每次 100ms > 阈值 1ms
        })(),
      });

      // 不同 operation 绕过冷却防抖，触发多次告警
      for (let i = 0; i < 5; i++) {
        alerting.time(`op:alert${i}`, 'test', () => undefined);
      }

      expect(alerting.getAlerts().length).toBeLessThanOrEqual(2);

      alerting.dispose();
    });
  });

  describe('阈值告警边界', () => {
    it('should not alert when threshold is negative (disabled semantics)', () => {
      let alertCount = 0;
      const neg = new ProfilerImpl({
        enabled: true,
        defaultThreshold: -5,
        onAlert: () => { alertCount++; },
        timeSource: (() => { let n = 0; return () => (n += 100); })(),
      });

      neg.time('op:neg-threshold', 'test', () => undefined);

      // threshold=-5 → threshold > 0 为 false → 不告警
      expect(alertCount).toBe(0);
      expect(neg.getStat('op:neg-threshold')!.exceededCount).toBe(0);

      neg.dispose();
    });

    it('should not alert when duration exactly equals threshold (strict greater)', () => {
      let alertCount = 0;
      const exact = new ProfilerImpl({
        enabled: true,
        defaultThreshold: 10,
        onAlert: () => { alertCount++; },
        timeSource: (() => { let n = 0; return () => (n += 10); })(), // duration 恰好 10
      });

      exact.time('op:exact', 'test', () => undefined);

      // duration(10) > threshold(10) 为 false → 不告警（严格大于语义）
      expect(alertCount).toBe(0);

      exact.dispose();
    });

    it('should alert when duration strictly exceeds threshold', () => {
      let alertCount = 0;
      // 固定时间源：start=0, 函数内推进到 11 → duration=11 > threshold=10
      let now = 0;
      const over = new ProfilerImpl({
        enabled: true,
        defaultThreshold: 10,
        onAlert: () => { alertCount++; },
        timeSource: () => now,
      });

      const token = over.start('op:over', 'test'); // start 时 now=0
      now = 11; // 推进 11ms
      over.stop(token); // duration = 11 - 0 = 11 > 10 → 告警

      expect(alertCount).toBe(1);
      expect(over.getStat('op:over')!.exceededCount).toBe(1);
      const alert = over.getAlerts()[0];
      expect(alert.excessRatio).toBeCloseTo(1.1, 2);

      over.dispose();
    });
  });

  describe('reset/dispose 边界', () => {
    it('should clear all internal maps on reset()', () => {
      profiler.time('op:clear', 'test', () => undefined);
      expect(profiler.getStats()).toHaveLength(1);

      profiler.reset();

      expect(profiler.getStats()).toHaveLength(0);
      expect(profiler.getRecords()).toHaveLength(0);
      expect(profiler.getAlerts()).toHaveLength(0);
      expect(profiler.getStat('op:clear')).toBeUndefined();
    });

    it('should remain usable after reset (config preserved)', () => {
      profiler.configure({ defaultThreshold: 5 });
      profiler.reset();

      // reset 后仍可正常计时
      profiler.time('op:after-reset', 'test', () => undefined);
      expect(profiler.getStat('op:after-reset')).toBeDefined();
      expect(profiler.isEnabled()).toBe(true);
    });

    it('should not record after dispose (disabled)', () => {
      profiler.dispose();

      profiler.time('op:disposed', 'test', () => undefined);

      expect(profiler.getStats()).toHaveLength(0);
      expect(profiler.isEnabled()).toBe(false);
    });
  });
});