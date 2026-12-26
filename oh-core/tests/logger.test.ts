import { Logger, LoggerImpl } from '../src/logger';
import { LogLevel } from '../src/types';

/**
 * OH-Arsenal Logger 单元测试
 *
 * 注意：Logger 是全局单例，每个用例前重置配置避免相互污染
 */
describe('Logger', () => {
  beforeEach(() => {
    // 重置为默认配置：info 级别、不输出 console、清空历史
    Logger.configure({ level: LogLevel.info, prefix: '[OH-Arsenal]', console: false, maxHistory: 100 });
    Logger.clearHistory();
  });

  afterEach(() => {
    Logger.clearHistory();
  });

  describe('configure() / setLevel()', () => {
    it('should apply level from configure', () => {
      Logger.configure({ level: LogLevel.debug });
      expect(Logger.getLevel()).toBe(LogLevel.debug);
    });

    it('should support setLevel shortcut', () => {
      Logger.setLevel(LogLevel.warn);
      expect(Logger.getLevel()).toBe(LogLevel.warn);
    });

    it('should apply prefix and console flag', () => {
      const consoleSpy = jest.spyOn(console, 'info').mockImplementation();
      Logger.configure({ level: LogLevel.info, prefix: '[TEST]', console: true });

      Logger.info('state', 'hello');

      expect(consoleSpy).toHaveBeenCalled();
      const firstCall = consoleSpy.mock.calls[0];
      expect(String(firstCall[0])).toContain('[TEST][state]');
      consoleSpy.mockRestore();
    });

    it('should suppress console output when console=false', () => {
      const consoleSpy = jest.spyOn(console, 'info').mockImplementation();
      Logger.configure({ console: false });

      Logger.info('state', 'hidden');

      expect(consoleSpy).not.toHaveBeenCalled();
      consoleSpy.mockRestore();
      // 历史仍应记录
      expect(Logger.getHistory()).toHaveLength(1);
    });
  });

  describe('级别过滤', () => {
    it('should not output below current level', () => {
      const consoleSpy = jest.spyOn(console, 'debug').mockImplementation();
      Logger.configure({ level: LogLevel.info, console: true });

      Logger.debug('bridge', 'too verbose');

      expect(consoleSpy).not.toHaveBeenCalled();
      // 但历史仍记录（供事后诊断）
      expect(Logger.getHistory()).toHaveLength(1);
      expect(Logger.getHistory()[0].level).toBe(LogLevel.debug);
      consoleSpy.mockRestore();
    });

    it('should output at or above current level', () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
      const errorSpy = jest.spyOn(console, 'error').mockImplementation();
      Logger.configure({ level: LogLevel.warn, console: true });

      Logger.warn('persist', 'caution');
      Logger.error('persist', 'failure');

      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    });

    it('should output everything at debug level', () => {
      const spies = {
        debug: jest.spyOn(console, 'debug').mockImplementation(),
        info: jest.spyOn(console, 'info').mockImplementation(),
        warn: jest.spyOn(console, 'warn').mockImplementation(),
        error: jest.spyOn(console, 'error').mockImplementation(),
      };
      Logger.configure({ level: LogLevel.debug, console: true });
      Logger.clearHistory();

      Logger.debug('core', 'd');
      Logger.info('core', 'i');
      Logger.warn('core', 'w');
      Logger.error('core', 'e');

      expect(spies.debug).toHaveBeenCalledTimes(1);
      expect(spies.info).toHaveBeenCalledTimes(1);
      expect(spies.warn).toHaveBeenCalledTimes(1);
      expect(spies.error).toHaveBeenCalledTimes(1);

      Object.values(spies).forEach((s) => s.mockRestore());
    });

    it('should suppress all output at silent level but still record history', () => {
      const consoleSpy = jest.spyOn(console, 'error').mockImplementation();
      Logger.configure({ level: LogLevel.silent, console: true });
      Logger.clearHistory();

      Logger.error('inject', 'silent failure');

      expect(consoleSpy).not.toHaveBeenCalled();
      // silent 下历史仍记录（含 error），供事后诊断
      const history = Logger.getHistory({ minLevel: LogLevel.error });
      expect(history).toHaveLength(1);
      expect(history[0].message).toBe('silent failure');
      consoleSpy.mockRestore();
    });
  });

  describe('历史管理', () => {
    it('should record entries with module/message/timestamp', () => {
      Logger.info('state', 'Store created', ['counter']);

      const entries = Logger.getHistory();
      expect(entries).toHaveLength(1);
      expect(entries[0].module).toBe('state');
      expect(entries[0].message).toBe('Store created');
      expect(entries[0].data).toEqual([['counter']]);
      expect(typeof entries[0].timestamp).toBe('number');
    });

    it('should omit data field when no extra data', () => {
      Logger.info('core', 'no data');

      expect(Logger.getHistory()[0].data).toBeUndefined();
    });

    it('should drop oldest entries beyond maxHistory', () => {
      Logger.configure({ maxHistory: 3 });

      for (let i = 0; i < 5; i++) {
        Logger.info('core', `msg ${i}`);
      }

      const entries = Logger.getHistory();
      expect(entries).toHaveLength(3);
      expect(entries[0].message).toBe('msg 2');
      expect(entries[2].message).toBe('msg 4');
    });

    it('should filter history by module', () => {
      Logger.info('state', 's1');
      Logger.info('bridge', 'b1');
      Logger.info('state', 's2');

      expect(Logger.getHistory({ module: 'state' })).toHaveLength(2);
      expect(Logger.getHistory({ module: 'bridge' })).toHaveLength(1);
      expect(Logger.getHistory({ module: 'nonexistent' as 'core' })).toHaveLength(0);
    });

    it('should filter history by minLevel', () => {
      Logger.clearHistory();
      Logger.debug('core', 'd');   // level=4
      Logger.info('core', 'i');    // level=3
      Logger.warn('core', 'w');    // level=2
      Logger.error('core', 'e');   // level=1

      // minLevel 语义：数值 ≥ minLevel 的条目（含该级别及更详细的级别）
      // minLevel=debug(4)：仅 4 → 1 条
      expect(Logger.getHistory({ minLevel: LogLevel.debug })).toHaveLength(1);
      // minLevel=warn(2)：4,3,2 → 3 条
      expect(Logger.getHistory({ minLevel: LogLevel.warn })).toHaveLength(3);
      // minLevel=silent(0)：全部 4 条
      expect(Logger.getHistory({ minLevel: LogLevel.silent })).toHaveLength(4);
      // minLevel=error(1)：全部 4 条（1,2,3,4 均 ≥1）
      expect(Logger.getHistory({ minLevel: LogLevel.error })).toHaveLength(4);
    });

    it('should combine module and minLevel filters', () => {
      Logger.clearHistory();
      Logger.warn('state', 'w1');    // level=2
      Logger.error('state', 'e1');   // level=1
      Logger.warn('bridge', 'w2');   // level=2

      // module=state + minLevel=warn(2)：w1(2),e1(1→不满足? 1<2 排除) → 仅 w1
      expect(Logger.getHistory({ module: 'state', minLevel: LogLevel.warn })).toHaveLength(1);
      expect(Logger.getHistory({ module: 'state', minLevel: LogLevel.warn })[0].message).toBe('w1');
      // module=bridge + minLevel=warn(2)：w2 → 1 条
      expect(Logger.getHistory({ module: 'bridge', minLevel: LogLevel.warn })).toHaveLength(1);
      // module=state + minLevel=silent(0)：w1,e1 → 2 条
      expect(Logger.getHistory({ module: 'state', minLevel: LogLevel.silent })).toHaveLength(2);
    });

    it('should return copies (mutating result does not affect internal history)', () => {
      Logger.info('core', 'immutable check');

      const entries = Logger.getHistory();
      entries.push({ level: LogLevel.error, module: 'app', message: 'injected', timestamp: 0 });

      expect(Logger.getHistory()).toHaveLength(1);
    });

    it('should clear history on demand', () => {
      Logger.info('core', 'x');
      Logger.info('core', 'y');
      expect(Logger.getHistory()).toHaveLength(2);

      Logger.clearHistory();
      expect(Logger.getHistory()).toHaveLength(0);
    });
  });

  describe('scope()', () => {
    it('should bind module to all level methods', () => {
      const log = Logger.scope('persist');

      log.debug('d');
      log.info('i');
      log.warn('w');
      log.error('e');

      const entries = Logger.getHistory();
      expect(entries).toHaveLength(4);
      entries.forEach((e) => expect(e.module).toBe('persist'));
    });

    it('should pass through extra data args', () => {
      const log = Logger.scope('inject');

      log.warn('slow resolve', ['database', 120]);

      const entry = Logger.getHistory()[0];
      expect(entry.message).toBe('slow resolve');
      expect(entry.data).toEqual([['database', 120]]);
    });

    it('should respect global level for scoped output', () => {
      const consoleSpy = jest.spyOn(console, 'debug').mockImplementation();
      Logger.configure({ level: LogLevel.info, console: true });
      const log = Logger.scope('bridge');

      log.debug('hidden debug');

      expect(consoleSpy).not.toHaveBeenCalled();
      expect(Logger.getHistory()).toHaveLength(1); // 历史仍记录
      consoleSpy.mockRestore();
    });
  });

  describe('LoggerImpl 独立实例', () => {
    it('should support multiple independent instances', () => {
      const loggerA = new LoggerImpl();
      const loggerB = new LoggerImpl();

      loggerA.configure({ level: LogLevel.debug, console: false });
      loggerB.configure({ level: LogLevel.silent, console: false });

      loggerA.debug('core', 'visible to A only');

      expect(loggerA.getHistory()).toHaveLength(1);
      expect(loggerB.getHistory()).toHaveLength(0);
      expect(loggerA.getLevel()).toBe(LogLevel.debug);
      expect(loggerB.getLevel()).toBe(LogLevel.silent);
    });

    it('should accept initial config via constructor (API consistency with Profiler/ReporterCenter)', () => {
      const logger = new LoggerImpl({
        level: LogLevel.warn,
        prefix: '[TEST]',
        console: false,
        maxHistory: 3,
      });

      expect(logger.getLevel()).toBe(LogLevel.warn);

      // 构造配置生效：info 被级别抑制但历史记录，maxHistory=3 环形生效
      logger.info('core', 'suppressed');
      for (let i = 0; i < 5; i++) {
        logger.warn('core', `w${i}`);
      }
      expect(logger.getHistory()).toHaveLength(3);
      expect(logger.getHistory()[0].message).toBe('w2');

      logger.clearHistory();
    });

    it('should default constructor config when no arguments', () => {
      const logger = new LoggerImpl();

      expect(logger.getLevel()).toBe(LogLevel.info);
      // 默认 maxHistory=100：推入 101 条验证环形边界
      for (let i = 0; i < 101; i++) {
        logger.info('core', `m${i}`);
      }
      expect(logger.getHistory()).toHaveLength(100);
      expect(logger.getHistory()[0].message).toBe('m1');

      logger.clearHistory();
    });

    it('should preserve prefix across partial configure updates', () => {
      const consoleSpy = jest.spyOn(console, 'debug').mockImplementation();
      const logger = new LoggerImpl({ level: LogLevel.warn, prefix: '[TEST]', console: false });

      // 仅更新 level，prefix/console 保留
      logger.configure({ level: LogLevel.debug });
      logger.configure({ console: true });
      logger.debug('core', 'check');

      expect(consoleSpy.mock.calls[0][0]).toBe('[TEST][core] check');

      consoleSpy.mockRestore();
      logger.clearHistory();
    });
  });

  describe('console 输出格式', () => {
    it('should format output as prefix[module] message', () => {
      const consoleSpy = jest.spyOn(console, 'info').mockImplementation();
      Logger.configure({ level: LogLevel.info, prefix: '[OH-Arsenal]', console: true });

      Logger.info('state', 'formatted check');

      expect(consoleSpy.mock.calls[0][0]).toBe('[OH-Arsenal][state] formatted check');
      consoleSpy.mockRestore();
    });
  });
});