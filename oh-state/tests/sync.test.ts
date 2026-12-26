import { SyncManager } from '../src/sync-manager';
import {
  StorageEventBridge,
  createMemoryStorage,
  createMemoryEventTarget,
} from '../src/storage-event-bridge';
import { defineStore } from '../src/store';
import type { SyncMessage, SyncBridge } from '../src/sync-types';

/**
 * OH-Arsenal 状态同步单元测试
 *
 * 覆盖：SyncManager（回环抑制/去重/Store 注册/事件订阅）、
 * StorageEventBridge（存储写入/事件监听/ disposed）、Store sync 集成（广播/远端应用/回环抑制）。
 */
describe('SyncManager', () => {
  let manager: SyncManager;
  // 测试桥具体类型：publish 记录 + subscribe 回调 + triggerReceive 手动触发接收
  type TestBridge = SyncBridge & {
    messages: SyncMessage[];
    triggerReceive: (msg: SyncMessage) => void;
  };
  let bridge: TestBridge;

  /** 测试桥：记录所有 publish 的消息，subscribe 可手动触发接收 */
  function createTestBridge(): TestBridge {
    const messages: SyncMessage[] = [];
    let receiveCallback: ((msg: SyncMessage) => void) | undefined;
    return {
      messages,
      publish: (msg: SyncMessage) => { messages.push(msg); },
      subscribe: (cb: (msg: SyncMessage) => void) => {
        receiveCallback = cb;
        return () => { receiveCallback = undefined; };
      },
      dispose: () => { receiveCallback = undefined; },
      triggerReceive: (msg: SyncMessage) => { receiveCallback?.(msg); },
    };
  }

  beforeEach(() => {
    bridge = createTestBridge();
    manager = new SyncManager({ bridge, dedupeWindow: 5000 });
  });

  afterEach(() => {
    manager.dispose();
  });

  describe('Store 注册', () => {
    it('should register store with handlers', () => {
      const handlers = {
        getState: () => ({ count: 0 }),
        applyState: () => {},
      };

      manager.registerStore('counter', handlers);

      expect(manager.hasStore('counter')).toBe(true);
      expect(manager.hasStore('other')).toBe(false);
    });

    it('should unregister store', () => {
      manager.registerStore('counter', { getState: () => ({}), applyState: () => {} });

      const removed = manager.unregisterStore('counter');

      expect(removed).toBe(true);
      expect(manager.hasStore('counter')).toBe(false);
      expect(manager.unregisterStore('nonexistent')).toBe(false);
    });

    it('should not register after dispose', () => {
      manager.dispose();
      manager.registerStore('counter', { getState: () => ({}), applyState: () => {} });

      expect(manager.hasStore('counter')).toBe(false);
    });
  });

  describe('状态广播', () => {
    it('should broadcast state change to bridge', () => {
      manager.registerStore('counter', { getState: () => ({ count: 0 }), applyState: () => {} });

      manager.broadcastStateChange('counter', { count: 1 });

      expect(bridge.messages).toHaveLength(1);
      expect(bridge.messages[0].type).toBe('state-change');
      expect(bridge.messages[0].store).toBe('counter');
      expect(bridge.messages[0].state).toEqual({ count: 1 });
      expect(bridge.messages[0].senderId).toBe(manager.getSenderId());
      expect(bridge.messages[0].sequence).toBe(1);
    });

    it('should not broadcast for unregistered store', () => {
      manager.broadcastStateChange('unregistered', { count: 1 });

      expect(bridge.messages).toHaveLength(0);
    });

    it('should not broadcast when disabled', () => {
      manager.registerStore('counter', { getState: () => ({ count: 0 }), applyState: () => {} });
      manager.setEnabled(false);

      manager.broadcastStateChange('counter', { count: 1 });

      expect(bridge.messages).toHaveLength(0);
      expect(manager.isEnabled()).toBe(false);
    });

    it('should deep-copy state in broadcast (isolate later mutation)', () => {
      manager.registerStore('counter', { getState: () => ({ nested: { value: 1 } }), applyState: () => {} });

      const state = { nested: { value: 1 } };
      manager.broadcastStateChange('counter', state);

      // 修改原对象不影响已广播的快照
      state.nested.value = 99;
      expect(bridge.messages[0].state).toEqual({ nested: { value: 1 } });
    });

    it('should handle non-serializable state via shallow-copy fallback', () => {
      manager.registerStore('counter', { getState: () => ({}), applyState: () => {} });

      const circular: any = { value: 1 };
      circular.self = circular;

      expect(() => manager.broadcastStateChange('counter', circular)).not.toThrow();
      expect(bridge.messages).toHaveLength(1);
    });

    it('should not throw when bridge publish throws', () => {
      const throwingBridge: SyncBridge = {
        publish: () => { throw new Error('bridge broken'); },
        subscribe: () => () => {},
        dispose: () => {},
      };
      const mgr = new SyncManager({ bridge: throwingBridge });
      mgr.registerStore('counter', { getState: () => ({}), applyState: () => {} });

      expect(() => mgr.broadcastStateChange('counter', { count: 1 })).not.toThrow();
      mgr.dispose();
    });
  });

  describe('回环抑制', () => {
    it('should ignore messages from self (senderId match)', () => {
      const applied: Record<string, unknown>[] = [];
      manager.registerStore('counter', {
        getState: () => ({ count: 0 }),
        applyState: (state) => { applied.push(state); },
      });

      // 模拟收到自己发出的消息（senderId 相同）
      const selfMessage: SyncMessage = {
        type: 'state-change',
        store: 'counter',
        senderId: manager.getSenderId(),
        state: { count: 99 },
        timestamp: Date.now(),
        sequence: 1,
      };
      bridge.triggerReceive(selfMessage);

      expect(applied).toHaveLength(0); // 自己的消息被忽略
    });

    it('should apply messages from other senders', () => {
      const applied: Record<string, unknown>[] = [];
      manager.registerStore('counter', {
        getState: () => ({ count: 0 }),
        applyState: (state) => { applied.push(state); },
      });

      const remoteMessage: SyncMessage = {
        type: 'state-change',
        store: 'counter',
        senderId: 'other-sender',
        state: { count: 42 },
        timestamp: Date.now(),
        sequence: 1,
      };
      bridge.triggerReceive(remoteMessage);

      expect(applied).toHaveLength(1);
      expect(applied[0]).toEqual({ count: 42 });
    });

    it('should ignore messages for unregistered store', () => {
      const applied: Record<string, unknown>[] = [];
      manager.registerStore('counter', {
        getState: () => ({ count: 0 }),
        applyState: (state) => { applied.push(state); },
      });

      bridge.triggerReceive({
        type: 'state-change',
        store: 'other-store',
        senderId: 'remote',
        state: { count: 1 },
        timestamp: Date.now(),
        sequence: 1,
      });

      expect(applied).toHaveLength(0); // 未注册的 Store 忽略
    });
  });

  describe('序列去重', () => {
    it('should dedupe same sender+sequence within window', () => {
      const applied: Record<string, unknown>[] = [];
      manager.registerStore('counter', {
        getState: () => ({ count: 0 }),
        applyState: (state) => { applied.push(state); },
      });

      const msg: SyncMessage = {
        type: 'state-change',
        store: 'counter',
        senderId: 'remote',
        state: { count: 1 },
        timestamp: Date.now(),
        sequence: 5,
      };

      bridge.triggerReceive(msg); // 第一次：应用
      bridge.triggerReceive(msg); // 第二次：去重跳过
      bridge.triggerReceive(msg); // 第三次：去重跳过

      expect(applied).toHaveLength(1); // 仅第一次应用
    });

    it('should allow different sequences from same sender', () => {
      const applied: Record<string, unknown>[] = [];
      manager.registerStore('counter', {
        getState: () => ({ count: 0 }),
        applyState: (state) => { applied.push(state); },
      });

      bridge.triggerReceive({
        type: 'state-change', store: 'counter', senderId: 'remote',
        state: { count: 1 }, timestamp: Date.now(), sequence: 1,
      });
      bridge.triggerReceive({
        type: 'state-change', store: 'counter', senderId: 'remote',
        state: { count: 2 }, timestamp: Date.now(), sequence: 2,
      });

      expect(applied).toHaveLength(2); // 不同序列：都应用
    });

    it('should not dedupe when dedupeWindow=0', () => {
      const mgr = new SyncManager({ bridge, dedupeWindow: 0 });
      const applied: Record<string, unknown>[] = [];
      mgr.registerStore('counter', {
        getState: () => ({ count: 0 }),
        applyState: (state) => { applied.push(state); },
      });

      const msg: SyncMessage = {
        type: 'state-change', store: 'counter', senderId: 'remote',
        state: { count: 1 }, timestamp: Date.now(), sequence: 1,
      };
      // dedupeWindow=0：不去重，两次都应用
      bridge.triggerReceive(msg);
      bridge.triggerReceive(msg);

      expect(applied).toHaveLength(2); // 不去重：两次都应用
      mgr.dispose();
    });
  });

  describe('sync-request / sync-response', () => {
    it('should auto-respond to sync-request with current state', () => {
      manager.registerStore('counter', {
        getState: () => ({ count: 7 }),
        applyState: () => {},
      });

      // 远端请求同步
      bridge.triggerReceive({
        type: 'sync-request',
        store: 'counter',
        senderId: 'remote',
        timestamp: Date.now(),
        sequence: 1,
      });

      // 应自动发送 sync-response
      const response = bridge.messages.find((m) => m.type === 'sync-response');
      expect(response).toBeDefined();
      expect(response!.store).toBe('counter');
      expect(response!.state).toEqual({ count: 7 });
    });

    it('should not respond to sync-request for unregistered store', () => {
      bridge.triggerReceive({
        type: 'sync-request',
        store: 'unknown',
        senderId: 'remote',
        timestamp: Date.now(),
        sequence: 1,
      });

      expect(bridge.messages).toHaveLength(0); // 未注册：不响应
    });

    it('requestSync should send sync-request to bridge', () => {
      manager.requestSync('counter');

      expect(bridge.messages).toHaveLength(1);
      expect(bridge.messages[0].type).toBe('sync-request');
      expect(bridge.messages[0].store).toBe('counter');
    });

    it('should apply sync-response state (treated as state-change)', () => {
      const applied: Record<string, unknown>[] = [];
      manager.registerStore('counter', {
        getState: () => ({ count: 0 }),
        applyState: (state) => { applied.push(state); },
      });

      bridge.triggerReceive({
        type: 'sync-response',
        store: 'counter',
        senderId: 'remote',
        state: { count: 5 },
        timestamp: Date.now(),
        sequence: 1,
      });

      expect(applied).toHaveLength(1);
      expect(applied[0]).toEqual({ count: 5 });
    });
  });

  describe('事件订阅', () => {
    it('should fire events on broadcast/remote-change', () => {
      const events: string[] = [];
      manager.onSyncEvent((e) => { events.push(e.type); });
      manager.registerStore('counter', {
        getState: () => ({ count: 0 }),
        applyState: (state) => {},
      });

      manager.broadcastStateChange('counter', { count: 1 });
      // 本地广播事件
      expect(events).toContain('local-broadcast');

      events.length = 0;
      bridge.triggerReceive({
        type: 'state-change', store: 'counter', senderId: 'remote',
        state: { count: 2 }, timestamp: Date.now(), sequence: 1,
      });
      // 远端变更事件
      expect(events).toContain('remote-change');
    });

    it('should support unsubscribe', () => {
      const events: string[] = [];
      const off = manager.onSyncEvent((e) => { events.push(e.type); });
      manager.registerStore('counter', { getState: () => ({}), applyState: () => {} });

      manager.broadcastStateChange('counter', { count: 1 });
      off();
      manager.broadcastStateChange('counter', { count: 2 });

      expect(events).toHaveLength(1); // 取消后不再触发
    });

    it('should not break when event listener throws', () => {
      manager.onSyncEvent(() => { throw new Error('listener broken'); });
      const goodEvents: string[] = [];
      manager.onSyncEvent((e) => { goodEvents.push(e.type); });
      manager.registerStore('counter', { getState: () => ({}), applyState: () => {} });

      expect(() => manager.broadcastStateChange('counter', { count: 1 })).not.toThrow();
      expect(goodEvents).toContain('local-broadcast'); // 其他监听器仍触发
    });
  });

  describe('applyState 错误处理', () => {
    it('should not break when applyState throws (error event fired)', () => {
      const events: string[] = [];
      manager.onSyncEvent((e) => { events.push(e.type); });
      manager.registerStore('counter', {
        getState: () => ({ count: 0 }),
        applyState: () => { throw new Error('apply broken'); },
      });

      expect(() => {
        bridge.triggerReceive({
          type: 'state-change', store: 'counter', senderId: 'remote',
          state: { count: 1 }, timestamp: Date.now(), sequence: 1,
        });
      }).not.toThrow();

      expect(events).toContain('error'); // 错误事件 fired
    });
  });

  describe('消息完整性', () => {
    it('should ignore malformed messages', () => {
      const applied: Record<string, unknown>[] = [];
      manager.registerStore('counter', {
        getState: () => ({ count: 0 }),
        applyState: (state) => { applied.push(state); },
      });

      // 无 type
      bridge.triggerReceive({ store: 'counter', senderId: 'r', timestamp: 0, sequence: 1 } as any);
      // 无 store
      bridge.triggerReceive({ type: 'state-change', senderId: 'r', timestamp: 0, sequence: 1 } as any);
      // 无 state（state-change 需 state）
      bridge.triggerReceive({ type: 'state-change', store: 'counter', senderId: 'r', timestamp: 0, sequence: 1 });

      expect(applied).toHaveLength(0); // 全部忽略
    });

    it('should ignore ping messages (no-op)', () => {
      const applied: Record<string, unknown>[] = [];
      manager.registerStore('counter', {
        getState: () => ({ count: 0 }),
        applyState: (state) => { applied.push(state); },
      });

      bridge.triggerReceive({
        type: 'ping', store: 'counter', senderId: 'remote',
        timestamp: Date.now(), sequence: 1,
      });

      expect(applied).toHaveLength(0); // ping 无操作
    });
  });

  describe('生命周期', () => {
    it('should dispose cleanly (unsub bridge, clear registry)', () => {
      manager.registerStore('counter', { getState: () => ({}), applyState: () => {} });
      manager.dispose();

      expect(manager.isEnabled()).toBe(false);
      expect(manager.hasStore('counter')).toBe(false);

      // dispose 后广播透传（不发送）
      manager.broadcastStateChange('counter', { count: 1 });
      expect(bridge.messages).toHaveLength(0);
    });

    it('setEnabled(true) should resubscribe bridge', () => {
      manager.setEnabled(false);
      manager.registerStore('counter', { getState: () => ({}), applyState: () => {} });

      // 禁用期间收到的消息不应用
      const applied: Record<string, unknown>[] = [];
      (manager as any).storeRegistry.get('counter').applyState = (s: any) => applied.push(s);

      manager.setEnabled(true);

      // 重新启用后收到消息应应用
      bridge.triggerReceive({
        type: 'state-change', store: 'counter', senderId: 'remote',
        state: { count: 3 }, timestamp: Date.now(), sequence: 1,
      });

      expect(applied).toHaveLength(1);
    });
  });
});

describe('StorageEventBridge', () => {
  let storage: ReturnType<typeof createMemoryStorage>;
  let target: ReturnType<typeof createMemoryEventTarget>;
  let bridge: StorageEventBridge;

  beforeEach(() => {
    storage = createMemoryStorage();
    target = createMemoryEventTarget();
    bridge = new StorageEventBridge({ storage, eventTarget: target });
  });

  afterEach(() => {
    bridge.dispose();
  });

  it('should write message to storage on publish', () => {
    const msg: SyncMessage = {
      type: 'state-change', store: 'counter', senderId: 's1',
      state: { count: 1 }, timestamp: Date.now(), sequence: 1,
    };

    bridge.publish(msg);

    const stored = storage.getItem('oh-arsenal:sync');
    expect(stored).toBe(JSON.stringify(msg));
  });

  it('should use custom storageKey', () => {
    const customBridge = new StorageEventBridge({ storage, storageKey: 'custom:key' });
    customBridge.publish({
      type: 'state-change', store: 'c', senderId: 's', timestamp: 0, sequence: 1,
    });

    expect(storage.getItem('custom:key')).toBeDefined();
    expect(storage.getItem('oh-arsenal:sync')).toBeNull();
    customBridge.dispose();
  });

  it('should dispatch to subscribers on storage event', (done) => {
    const received: SyncMessage[] = [];
    bridge.subscribe((msg) => {
      received.push(msg);
      expect(received).toHaveLength(1);
      expect(received[0].store).toBe('counter');
      done();
    });

    // 模拟其他标签页写入存储并触发 storage 事件
    const msg: SyncMessage = {
      type: 'state-change', store: 'counter', senderId: 'other',
      state: { count: 1 }, timestamp: Date.now(), sequence: 1,
    };
    target.triggerStorageEvent({ key: 'oh-arsenal:sync', newValue: JSON.stringify(msg) });
  });

  it('should ignore storage events for other keys', () => {
    const received: SyncMessage[] = [];
    bridge.subscribe((msg) => { received.push(msg); });

    target.triggerStorageEvent({ key: 'other-key', newValue: '{"type":"state-change"}' });

    expect(received).toHaveLength(0); // 非本桥键名：忽略
  });

  it('should ignore malformed newValue', () => {
    const received: SyncMessage[] = [];
    bridge.subscribe((msg) => { received.push(msg); });

    target.triggerStorageEvent({ key: 'oh-arsenal:sync', newValue: 'not-json' });
    target.triggerStorageEvent({ key: 'oh-arsenal:sync', newValue: null });
    target.triggerStorageEvent({ key: 'oh-arsenal:sync', newValue: '{"invalid":true}' });

    expect(received).toHaveLength(0); // 全部忽略
  });

  it('should support unsubscribe', () => {
    const received: SyncMessage[] = [];
    const off = bridge.subscribe((msg) => { received.push(msg); });

    target.triggerStorageEvent({ key: 'oh-arsenal:sync', newValue: JSON.stringify({ type: 'state-change', store: 'c', senderId: 's', timestamp: 0, sequence: 1 }) });
    off();
    target.triggerStorageEvent({ key: 'oh-arsenal:sync', newValue: JSON.stringify({ type: 'state-change', store: 'c', senderId: 's', timestamp: 0, sequence: 2 }) });

    expect(received).toHaveLength(1); // 取消后不再接收
  });

  it('should not dispatch after dispose', () => {
    const received: SyncMessage[] = [];
    bridge.subscribe((msg) => { received.push(msg); });

    bridge.dispose();

    target.triggerStorageEvent({ key: 'oh-arsenal:sync', newValue: JSON.stringify({ type: 'state-change', store: 'c', senderId: 's', timestamp: 0, sequence: 1 }) });

    expect(received).toHaveLength(0); // dispose 后不接收
  });

  it('should throw when storage not provided', () => {
    expect(() => new StorageEventBridge({ storage: null as any })).toThrow();
  });

  it('should not throw when publish serialization fails', () => {
    const circular: any = { type: 'state-change', store: 'c', senderId: 's', timestamp: 0, sequence: 1 };
    circular.self = circular;

    expect(() => bridge.publish(circular)).not.toThrow();
  });

  it('should work without eventTarget (one-way publish mode)', () => {
    const oneWayBridge = new StorageEventBridge({ storage }); // 无 eventTarget

    oneWayBridge.publish({
      type: 'state-change', store: 'c', senderId: 's', timestamp: 0, sequence: 1,
    });

    expect(storage.getItem('oh-arsenal:sync')).toBeDefined(); // 仍写入存储
    oneWayBridge.dispose();
  });
});

describe('Store sync 集成', () => {
  let manager: SyncManager;
  let bridge: SyncBridge & { messages: SyncMessage[]; triggerReceive: (msg: SyncMessage) => void };

  function createTestBridge() {
    const messages: SyncMessage[] = [];
    let receiveCallback: ((msg: SyncMessage) => void) | undefined;
    return {
      messages,
      publish: (msg: SyncMessage) => { messages.push(msg); },
      subscribe: (cb: (msg: SyncMessage) => void) => {
        receiveCallback = cb;
        return () => { receiveCallback = undefined; };
      },
      dispose: () => { receiveCallback = undefined; },
      triggerReceive: (msg: SyncMessage) => { receiveCallback?.(msg); },
    };
  }

  beforeEach(() => {
    bridge = createTestBridge();
    manager = new SyncManager({ bridge });
  });

  afterEach(() => {
    manager.dispose();
  });

  it('should register store to sync manager on define', () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      sync: { manager },
    });

    expect(manager.hasStore('counter')).toBe(true);
  });

  it('should broadcast local state change to bridge', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment(this: any) { this.state.count++; },
      },
      sync: { manager },
    });

    store.callAction('increment');
    // 等待微任务调度的广播
    await new Promise((r) => setTimeout(r, 10));

    expect(bridge.messages).toHaveLength(1);
    expect(bridge.messages[0].type).toBe('state-change');
    expect(bridge.messages[0].store).toBe('counter');
    expect((bridge.messages[0].state as any).count).toBe(1);
  });

  it('should apply remote state change (replace strategy)', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      sync: { manager },
    });

    // 模拟远端状态变更
    bridge.triggerReceive({
      type: 'state-change',
      store: 'counter',
      senderId: 'remote',
      state: { count: 42 },
      timestamp: Date.now(),
      sequence: 1,
    });

    await new Promise((r) => setTimeout(r, 10));

    expect((store.state as any).count).toBe(42); // 远端状态已应用
  });

  it('should apply remote state with merge strategy', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0, label: 'original' }),
      sync: { manager, applyStrategy: 'merge' },
    });

    // 远端仅发送 count（merge 保留 label）
    bridge.triggerReceive({
      type: 'state-change',
      store: 'counter',
      senderId: 'remote',
      state: { count: 99 },
      timestamp: Date.now(),
      sequence: 1,
    });

    await new Promise((r) => setTimeout(r, 10));

    expect((store.state as any).count).toBe(99); // 远端 count 应用
    expect((store.state as any).label).toBe('original'); // merge 保留本地 label
  });

  it('should not broadcast when applying remote state (loop suppression)', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      sync: { manager },
    });

    // 应用远端状态
    bridge.triggerReceive({
      type: 'state-change',
      store: 'counter',
      senderId: 'remote',
      state: { count: 7 },
      timestamp: Date.now(),
      sequence: 1,
    });

    await new Promise((r) => setTimeout(r, 10));

    // 远端应用触发的状态变更不应再广播（防 A→B→A 回环）
    expect(bridge.messages).toHaveLength(0);
  });

  it('should not broadcast when broadcastLocal=false', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment(this: any) { this.state.count++; },
      },
      sync: { manager, broadcastLocal: false },
    });

    store.callAction('increment');
    await new Promise((r) => setTimeout(r, 10));

    expect(bridge.messages).toHaveLength(0); // 单向同步：不广播本地变更
  });

  it('should notify subscribers on remote state apply', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      sync: { manager },
    });

    const states: number[] = [];
    store.subscribe((s: any) => states.push(s.count));

    bridge.triggerReceive({
      type: 'state-change',
      store: 'counter',
      senderId: 'remote',
      state: { count: 5 },
      timestamp: Date.now(),
      sequence: 1,
    });

    await new Promise((r) => setTimeout(r, 10));

    expect(states).toContain(5); // 订阅者收到远端变更通知
  });

  it('should not push remote changes to history', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      history: { maxSize: 10 },
      sync: { manager },
    });

    const initialHistoryCount = store.historyCount();

    bridge.triggerReceive({
      type: 'state-change',
      store: 'counter',
      senderId: 'remote',
      state: { count: 3 },
      timestamp: Date.now(),
      sequence: 1,
    });

    await new Promise((r) => setTimeout(r, 10));

    // 远端变更不推入历史（非本地用户操作）
    expect(store.historyCount()).toBe(initialHistoryCount);
  });

  it('should work without sync config (backward compatible)', () => {
    // 无 sync 配置：Store 正常创建，不注册到任何 manager
    const store = defineStore('counter', {
      state: () => ({ count: 0 }),
      actions: {
        increment(this: any) { this.state.count++; },
      },
    });

    store.callAction('increment');
    expect((store.state as any).count).toBe(1);
    expect(manager.hasStore('counter')).toBe(false); // 未注册
  });

  it('should batch multiple local changes into single broadcast', async () => {
    const store = defineStore('counter', {
      state: () => ({ count: 0, label: '' }),
      actions: {
        batchUpdate(this: any) {
          this.state.count = 1;
          this.state.label = 'x';
        },
      },
      sync: { manager },
    });

    store.callAction('batchUpdate'); // 同一次 action 修改两个属性
    await new Promise((r) => setTimeout(r, 10));

    // 微任务合并：仅广播一次
    expect(bridge.messages).toHaveLength(1);
  });
});