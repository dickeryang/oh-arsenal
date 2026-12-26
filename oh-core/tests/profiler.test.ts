import { ProfilerImpl } from '../src/profiler';
import type { ProfilerAlert, ProfilerStat } from '../src/profiler-types';

/**
 * OH-Arsenal Profiler 单元测试
 */
describe('Profiler', () => {
  let profiler: ProfilerImpl;

  beforeEach(() => {
    profiler = new ProfilerImpl({ enabled: true, maxRecords: 10, maxAlerts: 5 });
  });

  afterEach(() => {
    profiler.dispose();
  });

  describe('time() - 同步计时', () => {
    it('should record duration and return fn result', () => {
      const result = profiler.time('op:sync', 'test', () => 42);

      expect(result).toBe(42);
      const stats = profiler.getStats();
      expect(stats).toHaveLength(1);
      expect(stats[0].operation).toBe('op:sync');
      expect(stats[0].module).toBe('test');
      expect(stats[0].count).toBe(1);
      expect(stats[0].avgDuration).toBeGreaterThanOrEqual(0);
    });

    it('should record even when fn throws', () => {
      expect(() => {
        profiler.time('op:throw', 'test', () => {
          throw new Error('failed');
        });
      }).toThrow('failed');

      const stats = profiler.getStats();
      expect(stats).toHaveLength(1);
      expect(stats[0].count).toBe(1);
    });

    it('should bypass timing when disabled', () => {
      profiler.configure({ enabled: false });

      const result = profiler.time('op:disabled', 'test', () => 'ok');

      expect(result).toBe('ok');
      expect(profiler.getStats()).toHaveLength(0);
    });
  });

  describe('timeAsync() - 异步计时', () => {
    it('should await and record duration', async () => {
      const result = await profiler.timeAsync('op:async', 'test', async () => {
        await new Promise((r) => setTimeout(r, 5));
        return 'done';
      });

      expect(result).toBe('done');
      const stat = profiler.getStat('op:async');
      expect(stat).toBeDefined();
      expect(stat!.count).toBe(1);
      expect(stat!.avgDuration).toBeGreaterThanOrEqual(4);
    });

    it('should record even when async fn rejects', async () => {
      await expect(
        profiler.timeAsync('op:reject', 'test', async () => {
          throw new Error('async failed');
        })
      ).rejects.toThrow('async failed');

      expect(profiler.getStat('op:reject')!.count).toBe(1);
    });
  });

  describe('start()/stop() - 手动计时', () => {
    it('should record duration between start and stop', () => {
      const token = profiler.start('op:manual', 'test');
      // 模拟一些工作
      const start = Date.now();
      while (Date.now() - start < 3) { /* busy wait ~3ms */ }
      profiler.stop(token);

      const stat = profiler.getStat('op:manual');
      expect(stat).toBeDefined();
      expect(stat!.count).toBe(1);
      expect(stat!.avgDuration).toBeGreaterThanOrEqual(2);
    });

    it('should ignore stop with unknown token', () => {
      expect(() => profiler.stop('unknown::token')).not.toThrow();
      expect(profiler.getStats()).toHaveLength(0);
    });

    it('should not record when disabled', () => {
      profiler.configure({ enabled: false });
      const token = profiler.start('op:off', 'test');
      profiler.stop(token);

      expect(profiler.getStats()).toHaveLength(0);
    });
  });

  describe('聚合统计', () => {
    it('should accumulate count/total/avg/min/max', () => {
      profiler.time('op:multi', 'test', () => undefined);
      profiler.time('op:multi', 'test', () => undefined);
      profiler.time('op:multi', 'test', () => undefined);

      const stat = profiler.getStat('op:multi')!;
      expect(stat.count).toBe(3);
      expect(stat.totalDuration).toBeGreaterThanOrEqual(0);
      expect(stat.avgDuration).toBe(stat.totalDuration / 3);
      expect(stat.minDuration).toBeLessThanOrEqual(stat.maxDuration);
      expect(stat.lastTimestamp).toBeGreaterThan(0);
    });

    it('should compute p95/p99 with multiple samples', () => {
      // 注入确定性时间源；时钟在被计时函数内部推进（time() 包裹期间）
      let fakeNow = 1000;
      const deterministicProfiler = new ProfilerImpl({
        enabled: true,
        maxRecords: 200,
        timeSource: () => fakeNow,
      });

      try {
        // 99 个 ~1ms 采样：函数执行期间时钟 +1
        for (let i = 0; i < 99; i++) {
          deterministicProfiler.time('op:percentile', 'test', () => {
            fakeNow += 1;
          });
        }
        // 1 个 ~50ms 长尾采样
        deterministicProfiler.time('op:percentile', 'test', () => {
          fakeNow += 50;
        });

        const stat = deterministicProfiler.getStat('op:percentile')!;
        expect(stat.count).toBe(100);
        // 耗时数组：99 个 1 + 1 个 50（升序：[1×99, 50]）
        // 线性插值：rank=0.95*99=94.05 → sorted[94]=1, sorted[95]=1 → P95=1
        expect(stat.p95Duration).toBe(1);
        // rank=0.99*99=98.01 → sorted[98]=1, sorted[99]=50 → P99 = 1 + 0.01*(50-1) = 1.49
        expect(stat.p99Duration).toBeCloseTo(1.49, 1);
        expect(stat.minDuration).toBe(1);
        expect(stat.maxDuration).toBe(50);
        expect(stat.avgDuration).toBeCloseTo((99 * 1 + 50) / 100, 1);
      } finally {
        deterministicProfiler.dispose();
      }
    });

    it('should sort stats by avgDuration descending', () => {
      profiler.time('op:fast', 'test', () => undefined);
      profiler.time('op:slow', 'test', () => {
        const s = Date.now();
        while (Date.now() - s < 10) { /* ~10ms */ }
      });

      const stats = profiler.getStats();
      expect(stats).toHaveLength(2);
      expect(stats[0].operation).toBe('op:slow');
      expect(stats[1].operation).toBe('op:fast');
    });

    it('should filter stats by module and operation', () => {
      profiler.time('op:a', 'mod1', () => undefined);
      profiler.time('op:b', 'mod2', () => undefined);
      profiler.time('op:ab', 'mod1', () => undefined);

      expect(profiler.getStats({ module: 'mod1' })).toHaveLength(2);
      expect(profiler.getStats({ operation: 'op:a' })).toHaveLength(2); // op:a + op:ab
      expect(profiler.getStats({ module: 'mod2', operation: 'op:b' })).toHaveLength(1);
    });
  });

  describe('阈值告警', () => {
    it('should alert when duration exceeds default threshold', () => {
      const alerts: ProfilerAlert[] = [];
      profiler.configure({
        defaultThreshold: 5,
        onAlert: (a) => alerts.push(a),
      });

      profiler.time('op:slow', 'test', () => {
        const s = Date.now();
        while (Date.now() - s < 20) { /* ~20ms > 5ms 阈值 */ }
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0].operation).toBe('op:slow');
      expect(alerts[0].threshold).toBe(5);
      expect(alerts[0].excessRatio).toBeGreaterThan(3);
      expect(profiler.getStat('op:slow')!.exceededCount).toBe(1);
    });

    it('should use per-operation threshold over default', () => {
      const alerts: ProfilerAlert[] = [];
      profiler.configure({
        defaultThreshold: 100,
        thresholds: { 'op:strict': 2 },
        onAlert: (a) => alerts.push(a),
      });

      // op:strict 阈值 2ms，~5ms 操作应告警（尽管全局阈值 100）
      profiler.time('op:strict', 'test', () => {
        const s = Date.now();
        while (Date.now() - s < 5) { /* ~5ms */ }
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0].threshold).toBe(2);
    });

    it('should not alert when threshold is 0 (disabled)', () => {
      const alerts: ProfilerAlert[] = [];
      profiler.configure({ defaultThreshold: 0, onAlert: (a) => alerts.push(a) });

      profiler.time('op:noalert', 'test', () => {
        const s = Date.now();
        while (Date.now() - s < 10) { /* ~10ms */ }
      });

      expect(alerts).toHaveLength(0);
      expect(profiler.getStat('op:noalert')!.exceededCount).toBe(0);
    });

    it('should debounce alerts within cooldown period', () => {
      const alerts: ProfilerAlert[] = [];
      profiler.configure({ defaultThreshold: 1, onAlert: (a) => alerts.push(a) });

      // 冷却期（1s）内连续 3 次超阈值：只告警 1 次
      for (let i = 0; i < 3; i++) {
        profiler.time('op:debounce', 'test', () => {
          const s = Date.now();
          while (Date.now() - s < 5) { /* ~5ms */ }
        });
      }

      expect(alerts).toHaveLength(1);
      expect(profiler.getAlerts()).toHaveLength(1);
      // 但 exceededCount 记录每次超阈值
      expect(profiler.getStat('op:debounce')!.exceededCount).toBe(3);
    });

    it('should not let onAlert errors break timing', () => {
      profiler.configure({
        defaultThreshold: 1,
        onAlert: () => {
          throw new Error('alert callback broken');
        },
      });

      expect(() => {
        profiler.time('op:badalert', 'test', () => {
          const s = Date.now();
          while (Date.now() - s < 5) { /* ~5ms */ }
        });
      }).not.toThrow();

      expect(profiler.getStat('op:badalert')!.count).toBe(1);
    });
  });

  describe('环形缓冲', () => {
    it('should drop oldest records beyond maxRecords', () => {
      profiler.configure({ maxRecords: 3 });

      for (let i = 0; i < 5; i++) {
        profiler.time(`op:${i}`, 'test', () => undefined);
      }

      expect(profiler.getRecords()).toHaveLength(3);
      expect(profiler.getRecords()[0].operation).toBe('op:2');
      expect(profiler.getRecords()[2].operation).toBe('op:4');
    });

    it('should drop oldest alerts beyond maxAlerts', () => {
      profiler.configure({ defaultThreshold: 1, maxAlerts: 2 });

      // 每次间隔超过冷却期需要不同 operation（冷却按 operation 去重）
      for (let i = 0; i < 4; i++) {
        profiler.time(`op:alert${i}`, 'test', () => {
          const s = Date.now();
          while (Date.now() - s < 5) { /* ~5ms */ }
        });
      }

      expect(profiler.getAlerts()).toHaveLength(2);
    });

    it('should skip detail records when recordDetail=false', () => {
      profiler.configure({ recordDetail: false });

      profiler.time('op:nodetail', 'test', () => undefined);

      expect(profiler.getRecords()).toHaveLength(0);
      // 但聚合统计仍工作
      expect(profiler.getStat('op:nodetail')!.count).toBe(1);
    });
  });

  describe('告警管理', () => {
    it('should mark alerts handled', () => {
      profiler.configure({ defaultThreshold: 1 });

      profiler.time('op:mark', 'test', () => {
        const s = Date.now();
        while (Date.now() - s < 5) { /* ~5ms */ }
      });

      expect(profiler.getAlerts(true)).toHaveLength(1); // unhandled
      profiler.markAlertHandled('op:mark');
      expect(profiler.getAlerts(true)).toHaveLength(0); // 已处理
      expect(profiler.getAlerts()).toHaveLength(1);     // 全部仍在
    });
  });

  describe('snapshot()', () => {
    it('should return complete snapshot for DevTools', () => {
      profiler.time('op:snap', 'test', () => undefined);
      profiler.configure({ defaultThreshold: 1 });
      profiler.time('op:snap-slow', 'test', () => {
        const s = Date.now();
        while (Date.now() - s < 5) { /* ~5ms */ }
      });

      const snap = profiler.snapshot();

      expect(snap.enabled).toBe(true);
      expect(snap.totalRecords).toBe(2);
      expect(snap.stats.length).toBeGreaterThanOrEqual(2);
      expect(snap.alerts.length).toBeGreaterThanOrEqual(1);
      expect(snap.timestamp).toBeGreaterThan(0);
    });
  });

  describe('reset() / dispose()', () => {
    it('should reset data but keep config', () => {
      profiler.configure({ defaultThreshold: 5 });
      profiler.time('op:reset', 'test', () => undefined);

      profiler.reset();

      expect(profiler.getStats()).toHaveLength(0);
      expect(profiler.getRecords()).toHaveLength(0);
      expect(profiler.getAlerts()).toHaveLength(0);
      expect(profiler.isEnabled()).toBe(true); // 配置保留
    });

    it('should dispose: reset and disable', () => {
      profiler.time('op:dispose', 'test', () => undefined);

      profiler.dispose();

      expect(profiler.isEnabled()).toBe(false);
      expect(profiler.getStats()).toHaveLength(0);

      // dispose 后 time 直接透传
      const result = profiler.time('op:after', 'test', () => 'passthrough');
      expect(result).toBe('passthrough');
      expect(profiler.getStats()).toHaveLength(0);
    });
  });
});