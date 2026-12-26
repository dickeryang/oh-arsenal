/**
 * OH-Arsenal 状态同步类型定义
 *
 * 跨标签页/跨窗口状态同步：状态变更广播 + 远端变更应用 + 回环抑制。
 * 通过可注入的 SyncBridge 抽象传输层（StorageEvent/CustomEvent/WebSocket 均可），
 * 不耦合具体通信机制。
 *
 * @packageDocumentation
 */

/**
 * 同步消息格式（跨标签页传输的载荷）
 *
 * 所有同步消息共享此信封结构；type 区分消息语义。
 */
export interface SyncMessage<S = any> {
  /** 消息类型 */
  type: 'state-change' | 'sync-request' | 'sync-response' | 'ping';
  /** Store 名称（定位同步目标） */
  store: string;
  /** 消息发送者标识（回环抑制用：忽略自己发出的消息） */
  senderId: string;
  /** 状态数据（state-change/sync-response 携带；深拷贝快照） */
  state?: Partial<S>;
  /** 消息时间戳（毫秒，乱序检测用） */
  timestamp: number;
  /** 消息序列号（单调递增，同 sender 内去重） */
  sequence: number;
}

/**
 * 同步桥接口（传输层抽象）
 *
 * 实现者负责消息的跨上下文传输（StorageEvent/BroadcastChannel/WebSocket/自定义）。
 * SyncManager 通过此接口广播与接收，不耦合具体通信机制。
 *
 * 实现要求：
 * - publish 发送消息到所有其他监听方（不含自己，或含自己由实现决定——SyncManager 用 senderId 过滤）
 * - subscribe 注册消息接收回调（收到任意消息时触发）
 * - dispose 清理传输资源（事件监听器/连接）
 *
 * @example
 * ```typescript
 * // StorageEvent 桥（浏览器跨标签页）
 * const bridge: SyncBridge = {
 *   publish: (msg) => localStorage.setItem('oh-sync', JSON.stringify(msg)),
 *   subscribe: (cb) => {
 *     const handler = (e) => e.key === 'oh-sync' && e.newValue && cb(JSON.parse(e.newValue));
 *     window.addEventListener('storage', handler);
 *     return () => window.removeEventListener('storage', handler);
 *   },
 *   dispose: () => { /* 清理 *\/ },
 * };
 * ```
 */
export interface SyncBridge {
  /**
   * 发布消息（传输到所有其他监听方）
   *
   * @param message - 待传输的同步消息
   */
  publish(message: SyncMessage): void | Promise<void>;

  /**
   * 订阅消息接收（收到任意消息时触发）
   *
   * @param callback - 消息接收回调
   * @returns 取消订阅函数
   */
  subscribe(callback: (message: SyncMessage) => void): () => void;

  /**
   * 清理传输资源（事件监听器/连接）
   */
  dispose(): void | Promise<void>;
}

/**
 * 同步管理器配置
 */
export interface SyncManagerConfig {
  /**
   * 同步桥实例（必填；决定传输机制）
   */
  bridge: SyncBridge;

  /**
   * 是否启用同步（默认 true；生产环境可禁用）
   */
  enabled?: boolean;

  /**
   * 消息去重窗口（毫秒，同 sender+sequence 在此窗口内去重，默认 5000）
   *
   * 防止广播风暴与重复应用；0 表示不去重（不推荐）。
   */
  dedupeWindow?: number;

  /**
   * 最大保留的已接收消息序列记录数（默认 100，环形丢弃最旧）
   */
  maxSequenceHistory?: number;
}

/**
 * 同步事件类型
 */
export type SyncEventType = 'remote-change' | 'local-broadcast' | 'sync-request' | 'sync-response' | 'error';

/**
 * 同步事件（订阅同步活动用）
 */
export interface SyncEvent<S = any> {
  /** 事件类型 */
  type: SyncEventType;
  /** Store 名称 */
  store: string;
  /** 事件详情 */
  detail?: {
    /** 远端状态（remote-change 事件） */
    state?: Partial<S>;
    /** 消息发送者（remote-change 事件） */
    senderId?: string;
    /** 错误信息（error 事件） */
    error?: string;
  };
  /** 事件时间戳 */
  timestamp: number;
}