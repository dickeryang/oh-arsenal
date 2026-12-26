import { HistoryManager, type HistoryEvent } from '../src/history';
import { defineStore } from '../src/store';

/**
 * OH-Arsenal 状态历史单元测试
 *
 * 覆盖 HistoryManager 独立行为 + Store 集成（undo/redo/travelTo/自动推入）。
 */
describe('HistoryManager', () => {
  describe('基础 push/undo/redo', () => {
    it('should start with initial state as present', () => {
      const history = new HistoryManager({ count: 0 });

      expect(history.getCurrent()).toEqual({ count: 0 });
      expect(history.canUndo()).toBe(false);
      expect(history.canRedo()).toBe(false);
      expect(history.totalCount()).toBe(1);
      expect(history.currentIndex()).toBe(0);
    });

    it('should push new states onto past', () => {
      const history = new HistoryManager({ count: 0 });

      history.push({ count: 1 });
      history.push({ count: 2 });

      expect(history.getCurrent()).toEqual({ count: 2 });
      expect(history.canUndo()).toBe(true);
      expect(history.totalCount()).toBe(3);
      expect(history.currentIndex()).toBe(2);
    });

    it('should skip push when state deep-equals present', () => {
      const history = new HistoryManager({ count: 0 });

      const pushed = history.push({ count: 0 }); // 与 present 相同

      expect(pushed).toBe(false);
      expect(history.totalCount()).toBe(1); // 未入栈
    });

    it('should undo to previous state', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });
      history.push({ count: 2 });

      const undone = history.undo();

      expect(undone).toEqual({ count: 1 });
      expect(history.getCurrent()).toEqual({ count: 1 });
      expect(history.canUndo()).toBe(true); // 还有 count:0 可撤销
      expect(history.canRedo()).toBe(true);  // count:2 可重做
      expect(history.currentIndex()).toBe(1);
    });

    it('should redo to next state', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });
      history.undo();

      const redone = history.redo();

      expect(redone).toEqual({ count: 1 });
      expect(history.getCurrent()).toEqual({ count: 1 });
      expect(history.canRedo()).toBe(false);
      expect(history.canUndo()).toBe(true);
    });

    it('should return null when undo with empty past', () => {
      const history = new HistoryManager({ count: 0 });

      expect(history.undo()).toBeNull();
      expect(history.getCurrent()).toEqual({ count: 0 });
    });

    it('should return null when redo with empty future', () => {
      const history = new HistoryManager({ count: 0 });

      expect(history.redo()).toBeNull();
      expect(history.getCurrent()).toEqual({ count: 0 });
    });

    it('should clear future on new push after undo (branch discard)', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });
      history.push({ count: 2 });
      history.undo(); // present=1, future=[2]
      expect(history.canRedo()).toBe(true);

      history.push({ count: 5 }); // 新分支：future 应清空

      expect(history.canRedo()).toBe(false);
      expect(history.getCurrent()).toEqual({ count: 5 });
      expect(history.totalCount()).toBe(3); // past=[0,1], present=5
    });
  });

  describe('时间旅行 travelTo', () => {
    it('should travel to earliest snapshot', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });
      history.push({ count: 2 });

      const traveled = history.travelTo(0);

      expect(traveled).toEqual({ count: 0 });
      expect(history.getCurrent()).toEqual({ count: 0 });
      expect(history.currentIndex()).toBe(0);
      expect(history.canRedo()).toBe(true); // 1 和 2 进入 future
      expect(history.totalCount()).toBe(3);
    });

    it('should travel to middle snapshot', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });
      history.push({ count: 2 });
      history.push({ count: 3 });

      const traveled = history.travelTo(1); // 跳到 count:1

      expect(traveled).toEqual({ count: 1 });
      expect(history.currentIndex()).toBe(1);
      expect(history.canUndo()).toBe(true);  // count:0 在 past
      expect(history.canRedo()).toBe(true);  // count:2,3 在 future
    });

    it('should travel forward into future', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });
      history.undo(); // present=0, future=[1]

      const traveled = history.travelTo(1); // 跳到 future 中的 count:1

      expect(traveled).toEqual({ count: 1 });
      expect(history.getCurrent()).toEqual({ count: 1 });
      expect(history.canRedo()).toBe(false);
      expect(history.canUndo()).toBe(true);
    });

    it('should return null for out-of-range index', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });

      expect(history.travelTo(-1)).toBeNull();
      expect(history.travelTo(99)).toBeNull();
      expect(history.getCurrent()).toEqual({ count: 1 });
    });

    it('should return null when traveling to current index', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });

      const current = history.currentIndex(); // 1
      expect(history.travelTo(current)).toBeNull();
    });
  });

  describe('栈深控制', () => {
    it('should drop oldest past beyond maxSize', () => {
      const history = new HistoryManager({ count: 0 }, { maxSize: 3 });

      history.push({ count: 1 });
      history.push({ count: 2 });
      history.push({ count: 3 });
      history.push({ count: 4 }); // 总数 5 > maxSize 3 → 丢弃最旧

      expect(history.totalCount()).toBeLessThanOrEqual(4); // past+present+future 上限控制
      expect(history.canUndo()).toBe(true);
      // 最旧的快照已被丢弃
      const snapshots = history.allSnapshots();
      expect(snapshots[0]).not.toEqual({ count: 0 });
    });

    it('should respect maxSize=1 (only present kept)', () => {
      const history = new HistoryManager({ count: 0 }, { maxSize: 1 });

      history.push({ count: 1 });

      // maxSize=1：past 应被清空（仅保留 present）
      expect(history.totalCount()).toBe(1);
      expect(history.canUndo()).toBe(false);
      expect(history.getCurrent()).toEqual({ count: 1 });
    });
  });

  describe('快照隔离（深拷贝）', () => {
    it('should isolate snapshots from external mutation', () => {
      const state = { count: 0, nested: { value: 1 } };
      const history = new HistoryManager(state);

      // 修改原对象不应影响历史快照
      state.count = 99;
      state.nested.value = 99;

      expect(history.getCurrent()).toEqual({ count: 0, nested: { value: 1 } });
    });

    it('should isolate returned snapshots from mutation', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });

      const current = history.getCurrent();
      current.count = 99; // 修改返回副本

      expect(history.getCurrent()).toEqual({ count: 1 }); // 内部不受影响
    });

    it('should isolate undo result from internal state', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });

      const undone = history.undo()!;
      undone.count = 99; // 修改返回副本

      expect(history.getCurrent()).toEqual({ count: 0 }); // 内部不受影响
    });
  });

  describe('事件监听', () => {
    it('should fire events on push/undo/redo/travel', () => {
      const events: HistoryEvent<{ count: number }>[] = [];
      const history = new HistoryManager({ count: 0 });
      history.onChange((e) => events.push(e));

      history.push({ count: 1 });
      history.undo();
      history.redo();
      history.travelTo(0);

      const types = events.map((e) => e.type);
      expect(types).toEqual(['push', 'undo', 'redo', 'travel']);
    });

    it('should not fire when push is skipped (deep-equal)', () => {
      const events: HistoryEvent<{ count: number }>[] = [];
      const history = new HistoryManager({ count: 0 });
      history.onChange((e) => events.push(e));

      history.push({ count: 0 }); // 相同状态

      expect(events).toHaveLength(0);
    });

    it('should support unsubscribe', () => {
      const events: HistoryEvent<{ count: number }>[] = [];
      const history = new HistoryManager({ count: 0 });
      const unsubscribe = history.onChange((e) => events.push(e));

      history.push({ count: 1 });
      unsubscribe();
      history.push({ count: 2 });

      expect(events).toHaveLength(1); // 仅第一次 push 触发
    });

    it('should not break history when listener throws', () => {
      const history = new HistoryManager({ count: 0 });
      history.onChange(() => { throw new Error('listener broken'); });

      expect(() => history.push({ count: 1 })).not.toThrow();
      expect(history.getCurrent()).toEqual({ count: 1 });
    });
  });

  describe('启用/禁用与重置', () => {
    it('should not push when disabled', () => {
      const history = new HistoryManager({ count: 0 });
      history.setEnabled(false);

      history.push({ count: 1 });

      expect(history.totalCount()).toBe(1); // 仅 present
      expect(history.canUndo()).toBe(false);
    });

    it('should clear past/future when disabled', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });
      history.push({ count: 2 });

      history.setEnabled(false);

      expect(history.totalCount()).toBe(1);
      expect(history.canUndo()).toBe(false);
      expect(history.canRedo()).toBe(false);
    });

    it('should reset to initial state', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });
      history.push({ count: 2 });

      history.reset({ count: 0 });

      expect(history.getCurrent()).toEqual({ count: 0 });
      expect(history.totalCount()).toBe(1);
      expect(history.canUndo()).toBe(false);
    });

    it('should reset to current state when no initial provided', () => {
      const history = new HistoryManager({ count: 0 });
      history.push({ count: 1 });

      history.reset(); // 无参数：回到当前状态但清空栈

      expect(history.getCurrent()).toEqual({ count: 1 });
      expect(history.totalCount()).toBe(1);
    });
  });

  describe('allSnapshots / currentIndex', () => {
    it('should return snapshots in chronological order', () => {
      const history = new HistoryManager({ v: 0 });
      history.push({ v: 1 });
      history.push({ v: 2 });
      history.undo(); // present=1, future=[2]

      const snapshots = history.allSnapshots();
      expect(snapshots).toEqual([{ v: 0 }, { v: 1 }, { v: 2 }]);
      expect(history.currentIndex()).toBe(1);
    });
  });
});

describe('Store 历史集成', () => {
  it('should enable history when configured', () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment(this: any) { this.state.count++; },
      },
      history: { maxSize: 10 },
    });

    expect(store.canUndo()).toBe(false); // 初始无历史可撤销
    expect(store.historyCount()).toBe(1); // 初始快照
  });

  it('should auto-push state changes to history', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment(this: any) { this.state.count++; },
      },
      history: { maxSize: 10 },
    });

    store.callAction('increment');
    // 等待微任务调度的历史推入
    await new Promise((r) => setTimeout(r, 10));

    expect(store.canUndo()).toBe(true);
    expect(store.historyCount()).toBe(2); // 初始 + 一次变更
    expect(store.state.count).toBe(1);
  });

  it('should undo state change via store.undo()', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment(this: any) { this.state.count++; },
      },
      history: { maxSize: 10 },
    });

    store.callAction('increment');
    await new Promise((r) => setTimeout(r, 10));
    expect(store.state.count).toBe(1);

    const undone = store.undo();
    await new Promise((r) => setTimeout(r, 10));

    expect(undone).toEqual({ count: 0 });
    expect(store.state.count).toBe(0); // 状态已回退
    expect(store.canRedo()).toBe(true);
  });

  it('should redo state change via store.redo()', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment(this: any) { this.state.count++; },
      },
      history: { maxSize: 10 },
    });

    store.callAction('increment');
    await new Promise((r) => setTimeout(r, 10));
    store.undo();
    await new Promise((r) => setTimeout(r, 10));

    const redone = store.redo();
    await new Promise((r) => setTimeout(r, 10));

    expect(redone).toEqual({ count: 1 });
    expect(store.state.count).toBe(1);
  });

  it('should time travel via store.travelTo()', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment(this: any) { this.state.count++; },
      },
      history: { maxSize: 10 },
    });

    store.callAction('increment'); // count=1
    await new Promise((r) => setTimeout(r, 10));
    store.callAction('increment'); // count=2
    await new Promise((r) => setTimeout(r, 10));
    expect(store.state.count).toBe(2);

    store.travelTo(0); // 回到初始 count=0
    await new Promise((r) => setTimeout(r, 10));

    expect(store.state.count).toBe(0);
    expect(store.canRedo()).toBe(true);
  });

  it('should return null for history API when not configured', () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment(this: any) { this.state.count++; },
      },
      // 无 history 配置
    });

    expect(store.undo()).toBeNull();
    expect(store.redo()).toBeNull();
    expect(store.travelTo(0)).toBeNull();
    expect(store.canUndo()).toBe(false);
    expect(store.canRedo()).toBe(false);
    expect(store.historyCount()).toBe(0);
    expect(store.getHistory()).toBeUndefined();
  });

  it('should not push duplicate states (deep-equal skip)', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        setCount(this: any, n: number) { this.state.count = n; },
      },
      history: { maxSize: 10 },
    });

    store.callAction('setCount', 5);
    await new Promise((r) => setTimeout(r, 10));
    store.callAction('setCount', 5); // 相同值
    await new Promise((r) => setTimeout(r, 10));

    // 第二次 setCount 相同值：HistoryManager 深比较跳过，但 count 未变
    expect(store.state.count).toBe(5);
    // 历史栈：初始 + 一次有效变更 = 2（相同值不入栈）
    expect(store.historyCount()).toBe(2);
  });

  it('should expose HistoryManager via getHistory()', () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      history: { maxSize: 10 },
    });

    const history = store.getHistory();
    expect(history).toBeDefined();
    expect(history!.getCurrent()).toEqual({ count: 0 });
  });

  it('should notify subscribers on undo (state rollback visible)', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment(this: any) { this.state.count++; },
      },
      history: { maxSize: 10 },
    });

    const states: number[] = [];
    store.subscribe((s: any) => states.push(s.count));

    store.callAction('increment');
    await new Promise((r) => setTimeout(r, 10));
    store.undo();
    await new Promise((r) => setTimeout(r, 10));

    // 订阅者应收到：初始(立即) + increment 后(1) + undo 后(0)
    expect(states).toContain(0);
    expect(states).toContain(1);
    expect(store.state.count).toBe(0);
  });
});