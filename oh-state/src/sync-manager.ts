import type {
  SyncBridge,
  SyncMessage,
  SyncManagerConfig,
  SyncEvent,
  SyncEventType,
} from './sync-types';

/**
 * 生成发送者唯一标识（模块级单例，同进程内唯一）
 */
function generateSenderId(): string {
  return `sync-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 同步管理器
 *
 * 管理 Store 间的跨标签页状态同步：本地变更广播、远端变更应用、回环抑制、序列去重。
 * 通过可注入的 SyncBridge 抽象传输层，不耦合具体通信机制。
 *
 * @example
 * ```typescript
 * import { SyncManager } from '@oh-arsenal/state';
 *
 * const manager = new SyncManager({
 *   bridge: myStorageEventBridge,
 *   enabled: true,
 * });
 *
 * // 注册 Store 同步
 * manager.registerStore('counter', {
 *   getState: () => ({ count: store.state.count }),
 *   applyState: (state) => store.setState(state),
 * });
 *
 * // 本地变更广播
 * manager.broadcastStateChange('counter', { count: 1 });
 *
 * // 远端变更自动应用（bridge 收到消息时触发 applyState）
 *
 * // 订阅同步事件（诊断/UI 提示）
 * manager.onSyncEvent((event) => console.log(event.type, event.store));
 *
 * // 清理
 * manager.dispose();
 * ```
 */
export class SyncManager {
  private config: Required<Omit<SyncManagerConfig, 'bridge'>> & Pick<SyncManagerConfig, 'bridge'>;
  private senderId: string;
  private sequence: number = 0;
  /** 已接收消息序列记录（去重用）：key = `${senderId}:${sequence}` → timestamp */
  private seenSequences: Map<string, number> = new Map();
  /** Store 注册表：store name → 状态读写回调 */
  private storeRegistry: Map<string, StoreSyncHandlers> = new Map();
  /** bridge 订阅取消函数 */
  private unsubscribeBridge?: () => void;
  /** 同步事件监听器 */
  private eventListeners: Set<(event: SyncEvent) => void> = new Set();
  private disposed: boolean = false;

  constructor(config: SyncManagerConfig) {
    this.config = {
      bridge: config.bridge,
      enabled: config.enabled ?? true,
      dedupeWindow: config.dedupeWindow ?? 5000,
      maxSequenceHistory: config.maxSequenceHistory ?? 100,
    };
    this.senderId = generateSenderId();

    // 订阅 bridge 消息（启用时）
    if (this.config.enabled) {
      this.subscribeBridge();
    }
  }

  // ========== Store 注册 ==========

  /**
   * 注册 Store 同步处理器
   *
   * @param store - Store 名称
   * @param handlers - 状态读写回调
   *
   * @example
   * ```typescript
   * manager.registerStore('counter', {
   *   getState: () => ({ count: store.state.count }),
   *   applyState: (state) => store.callAction('setState', state),
   * });
   * ```
   */
  registerStore(store: string, handlers: StoreSyncHandlers): void {
    if (this.disposed) return;
    this.storeRegistry.set(store, handlers);
  }

  /**
   * 注销 Store 同步
   *
   * @param store - Store 名称
   * @returns 是否注销成功
   */
  unregisterStore(store: string): boolean {
    return this.storeRegistry.delete(store);
  }

  /**
   * 检查 Store 是否已注册同步
   */
  hasStore(store: string): boolean {
    return this.storeRegistry.has(store);
  }

  // ========== 状态广播 ==========

  /**
   * 广播本地状态变更到所有远端（其他标签页/窗口）
   *
   * 回环抑制：消息携带 senderId，远端收到自己发出的消息时忽略（见 onBridgeMessage）。
   *
   * @param store - Store 名称
   * @param state - 变更后的状态（深拷贝快照传输）
   *
   * @example
   * ```typescript
   * // Store 状态变更时调用
   * manager.broadcastStateChange('counter', { count: store.state.count });
   * ```
 */
  broadcastStateChange(store: string, state: Record<string, unknown>): void {
    if (!this.config.enabled || this.disposed) return;
    if (!this.storeRegistry.has(store)) return; // 未注册同步的 Store 不广播

    // 深拷贝状态（隔离后续变更；不可序列化时浅拷贝兜底）
    let snapshot: Record<string, unknown>;
    try {
      snapshot = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
    } catch {
      snapshot = { ...state };
    }

    const message = this.buildMessage('state-change', store, snapshot);

    // 发布到 bridge（容错：传输失败不中断本地流程）
    try {
      const result = this.config.bridge.publish(message);
      if (result instanceof Promise) {
        result.catch(() => {
          // bridge 发布失败：静默（本地流程不受影响）
          this.emitEvent('error', store, { error: 'bridge publish failed' });
        });
      }
      this.emitEvent('local-broadcast', store);
    } catch {
      // bridge 同步抛错：静默
      this.emitEvent('error', store, { error: 'bridge publish threw' });
    }
  }

  /**
   * 请求远端状态（sync-request：远端应响应 sync-response）
   *
   * 典型场景：新标签页打开时请求已有标签页的当前状态。
   *
   * @param store - Store 名称
   */
  requestSync(store: string): void {
    if (!this.config.enabled || this.disposed) return;

    const message = this.buildMessage('sync-request', store);
    try {
      const result = this.config.bridge.publish(message);
      if (result instanceof Promise) {
        result.catch(() => {
          this.emitEvent('error', store, { error: 'sync-request publish failed' });
        });
      }
    } catch {
      this.emitEvent('error', store, { error: 'sync-request publish threw' });
    }
  }

  /**
   * 响应同步请求（发送当前状态到远端）
   *
   * 由 SyncManager 在收到 sync-request 时自动调用（若 Store 已注册）。
   * 也可手动调用（自定义响应逻辑）。
   *
   * @param store - Store 名称
   */
  respondToSyncRequest(store: string): void {
    if (!this.config.enabled || this.disposed) return;

    const handlers = this.storeRegistry.get(store);
    if (!handlers) return;

    // 读取当前状态并响应
    let state: Record<string, unknown> | undefined;
    try {
      state = handlers.getState() as Record<string, unknown> | undefined;
    } catch {
      // getState 抛错：不响应（静默）
      return;
    }
    if (!state) return;

    const message = this.buildMessage('sync-response', store, state);
    try {
      const result = this.config.bridge.publish(message);
      if (result instanceof Promise) {
        result.catch(() => {
          this.emitEvent('error', store, { error: 'sync-response publish failed' });
        });
      }
      this.emitEvent('sync-response', store);
    } catch {
      this.emitEvent('error', store, { error: 'sync-response publish threw' });
    }
  }

  // ========== 事件订阅 ==========

  /**
   * 订阅同步事件（诊断/UI 提示用）
   *
   * @param listener - 事件回调
   * @returns 取消订阅函数
   */
  onSyncEvent(listener: (event: SyncEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  /**
   * 获取发送者标识（诊断用）
   */
  getSenderId(): string {
    return this.senderId;
  }

  /**
   * 是否已启用同步
   */
  isEnabled(): boolean {
    return this.config.enabled && !this.disposed;
  }

  /**
   * 启用/禁用同步
   *
   * 禁用时：停止接收 bridge 消息、广播透传（不发送）。
   * 重新启用时：恢复 bridge 订阅。
   */
  setEnabled(enabled: boolean): void {
    if (this.disposed) return;
    this.config.enabled = enabled;
    if (enabled && !this.unsubscribeBridge) {
      this.subscribeBridge();
    } else if (!enabled && this.unsubscribeBridge) {
      this.unsubscribeBridge();
      this.unsubscribeBridge = undefined;
    }
  }

  /**
   * 销毁管理器：清理 bridge 订阅、清空注册表与序列记录
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    // 清理 bridge 订阅
    if (this.unsubscribeBridge) {
      this.unsubscribeBridge();
      this.unsubscribeBridge = undefined;
    }

    // 清理 bridge 资源
    try {
      const result = this.config.bridge.dispose();
      if (result instanceof Promise) {
        result.catch(() => {
          // bridge dispose 失败：静默
        });
      }
    } catch {
      // bridge dispose 抛错：静默
    }

    // 清空状态
    this.storeRegistry.clear();
    this.seenSequences.clear();
    this.eventListeners.clear();
  }

  // ========== 内部实现 ==========

  /**
   * 订阅 bridge 消息接收
   */
  private subscribeBridge(): void {
    if (this.unsubscribeBridge) return; // 已订阅
    this.unsubscribeBridge = this.config.bridge.subscribe((message) => {
      this.onBridgeMessage(message);
    });
  }

  /**
   * 处理 bridge 收到的消息（核心：回环抑制 + 去重 + 分发）
   *
   * @param message - 收到的同步消息
   */
  private onBridgeMessage(message: SyncMessage): void {
    if (!this.config.enabled || this.disposed) return;

    // 1. 回环抑制：忽略自己发出的消息
    if (message.senderId === this.senderId) return;

    // 2. 消息完整性校验
    if (!message || typeof message !== 'object' || !message.type || !message.store) return;

    // 3. 序列去重（同 sender+sequence 在 dedupeWindow 内去重）
    if (this.config.dedupeWindow > 0) {
      const seqKey = `${message.senderId}:${message.sequence}`;
      const lastSeen = this.seenSequences.get(seqKey);
      const now = Date.now();
      if (lastSeen !== undefined && now - lastSeen < this.config.dedupeWindow) {
        return; // 重复消息：跳过
      }
      // 记录已见序列（环形缓冲限制历史数）
      this.seenSequences.set(seqKey, now);
      if (this.seenSequences.size > this.config.maxSequenceHistory) {
        // 丢弃最旧（Map 迭代顺序 = 插入顺序）
        const oldestKey = this.seenSequences.keys().next().value;
        if (oldestKey !== undefined) {
          this.seenSequences.delete(oldestKey);
        }
      }
    }

    // 4. 按消息类型分发
    switch (message.type) {
      case 'state-change':
        this.handleRemoteStateChange(message);
        break;
      case 'sync-request':
        // 远端请求同步：自动响应（若 Store 已注册）
        this.respondToSyncRequest(message.store);
        break;
      case 'sync-response':
        this.handleRemoteStateChange(message);
        break;
      case 'ping':
        // ping 消息：无操作（保活/诊断用）
        break;
      default:
        // 未知消息类型：忽略
        break;
    }
  }

  /**
   * 处理远端状态变更（state-change/sync-response）
   *
   * @param message - 携带状态的消息
   */
  private handleRemoteStateChange(message: SyncMessage): void {
    const handlers = this.storeRegistry.get(message.store);
    if (!handlers) return; // 未注册此 Store：忽略

    if (!message.state || typeof message.state !== 'object') return; // 无状态数据：忽略

    // 应用远端状态到本地 Store（容错：applyState 抛错不影响其他 Store）
    try {
      handlers.applyState(message.state);
      this.emitEvent('remote-change', message.store, {
        state: message.state,
        senderId: message.senderId,
      });
    } catch (error) {
      // applyState 抛错：记录事件，不中断（单个 Store 失败不影响其他）
      this.emitEvent('error', message.store, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * 构建同步消息（信封结构）
   *
   * @param type - 消息类型
   * @param store - Store 名称
   * @param state - 状态数据（可选）
   * @returns SyncMessage
   */
  private buildMessage(
    type: SyncMessage['type'],
    store: string,
    state?: Record<string, unknown>
  ): SyncMessage {
    return {
      type,
      store,
      senderId: this.senderId,
      state,
      timestamp: Date.now(),
      sequence: ++this.sequence,
    };
  }

  /**
   * 触发同步事件（容错：监听器抛错不中断）
   *
   * @param type - 事件类型
   * @param store - Store 名称
   * @param detail - 事件详情（可选）
   */
  private emitEvent(type: SyncEventType, store: string, detail?: SyncEvent['detail']): void {
    const event: SyncEvent = {
      type,
      store,
      detail,
      timestamp: Date.now(),
    };
    this.eventListeners.forEach((listener) => {
      try {
        listener(event);
      } catch {
        // 监听器抛错：静默，不中断其他监听器
      }
    });
  }
}

/**
 * Store 同步处理器接口
 *
 * Store 注册同步时提供状态读写回调。
 */
export interface StoreSyncHandlers {
  /**
   * 读取当前状态（sync-response 响应用）
   *
   * @returns 当前状态快照（浅拷贝即可，SyncManager 内部深拷贝传输）
   */
  getState: () => Record<string, unknown> | undefined;

  /**
   * 应用远端状态到本地 Store
   *
   * @param state - 远端状态（深拷贝快照，可安全修改）
   */
  applyState: (state: Record<string, unknown>) => void;
}

/**
 * 创建同步管理器
 *
 * @param config - 管理器配置
 * @returns SyncManager 实例
 *
 * @example
 * ```typescript
 * const manager = createSyncManager({ bridge: myBridge });
 * ```
 */
export function createSyncManager(config: SyncManagerConfig): SyncManager {
  return new SyncManager(config);
}