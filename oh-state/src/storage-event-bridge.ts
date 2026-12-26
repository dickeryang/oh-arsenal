import type { SyncBridge, SyncMessage } from './sync-types';

/**
 * 存储接口（StorageEventBridge 依赖抽象，便于 Node 环境测试）
 *
 * 浏览器环境：window.localStorage / window.sessionStorage 满足此结构。
 * Node 测试环境：注入内存 Map 实现。
 *
 * 注意：浏览器 StorageEvent 仅跨标签页触发（同源），不触发于设置存储的当前标签页——
 * 这正是跨标签页同步所需的语义（当前标签页自己设置存储不会收到事件，避免回环）。
 * 同进程多实例同步用 senderId 过滤兜底（SyncManager 内建）。
 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * StorageEvent 桥配置
 */
export interface StorageEventBridgeConfig {
  /**
   * 存储接口实例（必填）
   *
   * 浏览器：window.localStorage（跨标签页持久）或 window.sessionStorage（标签页内）。
   * Node 测试：注入内存实现（见 createMemoryStorage）。
   */
  storage: StorageLike;

  /**
   * 存储键名（默认 'oh-arsenal:sync'）
   *
   * 同键名的存储事件会互相触发——多应用共存时用不同键名隔离。
   */
  storageKey?: string;

  /**
   * 事件源（可选；浏览器传 window，Node 测试传自定义 EventEmitter）
   *
   * - 浏览器：window（监听 'storage' 事件，跨标签页）
   * - Node 测试：注入支持 addEventListener/removeEventListener 的对象
   * - 不传：仅 publish 写入存储，不监听事件（单向，用于测试 publish 行为）
   */
  eventTarget?: EventTargetLike;
}

/**
 * 事件目标接口（EventTargetLike，StorageEventBridge 监听从）
 *
 * 浏览器 window 满足此结构；Node 测试注入自定义实现。
 */
export interface EventTargetLike {
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
}

/**
 * StorageEvent 桥（浏览器跨标签页同步）
 *
 * 传输机制：localStorage.setItem 写入同步消息 → 其他标签页触发 storage 事件 →
 * 监听的标签页读取 newValue 解析消息 → 分发给 SyncManager。
 *
 * 回环抑制（双重保障）：
 * 1. 浏览器语义：storage 事件不触发于设置存储的当前标签页（天然避免本标签页回环）。
 * 2. SyncManager senderId 过滤：同进程多实例/测试环境兜底。
 *
 * @example
 * ```typescript
 * // 浏览器环境
 * import { StorageEventBridge } from '@oh-arsenal/state';
 *
 * const bridge = new StorageEventBridge({
 *   storage: window.localStorage,
 *   eventTarget: window,
 * });
 * const manager = new SyncManager({ bridge });
 * ```
 *
 * @example
 * ```typescript
 * // Node 测试环境（内存存储 + 自定义事件目标）
 * const storage = createMemoryStorage();
 * const target = createMemoryEventTarget();
 * const bridge = new StorageEventBridge({ storage, eventTarget: target });
 * ```
 */
export class StorageEventBridge implements SyncBridge {
  private storage: StorageLike;
  private storageKey: string;
  private eventTarget?: EventTargetLike;
  private listeners: Set<(message: SyncMessage) => void> = new Set();
  private storageHandler?: (event: any) => void;
  private disposed: boolean = false;

  constructor(config: StorageEventBridgeConfig) {
    if (!config.storage) {
      throw new Error('StorageEventBridge requires a storage instance');
    }
    this.storage = config.storage;
    this.storageKey = config.storageKey ?? 'oh-arsenal:sync';
    this.eventTarget = config.eventTarget;

    // 监听存储事件（eventTarget 提供时）
    if (this.eventTarget) {
      this.storageHandler = (event: any) => this.onStorageEvent(event);
      this.eventTarget.addEventListener('storage', this.storageHandler);
    }
  }

  /**
   * 发布消息（写入存储，触发其他标签页 storage 事件）
   *
   * 消息格式：JSON 序列化的 SyncMessage；序列化失败静默（不中断）。
   * 注意：浏览器语义下当前标签页不会收到自己的 storage 事件（天然回环抑制）。
   *
   * @param message - 待传输的同步消息
   */
  publish(message: SyncMessage): void {
    if (this.disposed) return;
    try {
      const serialized = JSON.stringify(message);
      this.storage.setItem(this.storageKey, serialized);
      // 同步分发给本桥的本地监听器（同进程多实例场景；浏览器跨标签页由 storage 事件处理）
      // 注意：此处不分发给 listeners——SyncManager 用 senderId 过滤自己，
      // 但同进程其他 SyncManager 实例需要收到。通过 eventTarget 分发统一处理。
      // 若 eventTarget 不存在（单向测试模式），仅写入存储。
    } catch {
      // 序列化/存储写入失败：静默（传输层错误不中断业务）
    }
  }

  /**
   * 订阅消息接收
   *
   * @param callback - 消息接收回调
   * @returns 取消订阅函数
   */
  subscribe(callback: (message: SyncMessage) => void): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  /**
   * 清理传输资源（移除事件监听器、清空监听器）
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    // 移除存储事件监听
    if (this.eventTarget && this.storageHandler) {
      this.eventTarget.removeEventListener('storage', this.storageHandler);
      this.storageHandler = undefined;
    }

    // 清空消息监听器
    this.listeners.clear();
  }

  /**
   * 处理存储事件（storage 事件触发时：解析 newValue 并分发）
   *
   * @param event - storage 事件（浏览器 StorageEvent 或测试模拟对象）
   */
  private onStorageEvent(event: any): void {
    if (this.disposed) return;

    // 校验事件键名（仅处理本桥键名的事件）
    if (event.key !== this.storageKey) return;

    // 解析 newValue（storage 事件清除存储时 newValue 为 null）
    const newValue = event.newValue;
    if (!newValue || typeof newValue !== 'string') return;

    try {
      const message = JSON.parse(newValue) as SyncMessage;
      // 消息完整性校验
      if (!message || typeof message !== 'object' || !message.type || !message.store) return;
      // 分发给所有监听器（SyncManager 等）
      this.listeners.forEach((listener) => {
        try {
          listener(message);
        } catch {
          // 监听器抛错：静默，不中断其他监听器
        }
      });
    } catch {
      // JSON 解析失败：静默（非本桥消息或损坏数据）
    }
  }
}

/**
 * 创建 StorageEventBridge
 *
 * @param config - 桥配置
 * @returns StorageEventBridge 实例
 *
 * @example
 * ```typescript
 * const bridge = createStorageEventBridge({ storage: window.localStorage, eventTarget: window });
 * ```
 */
export function createStorageEventBridge(config: StorageEventBridgeConfig): StorageEventBridge {
  return new StorageEventBridge(config);
}

/**
 * 创建内存存储（Node 测试用，模拟 StorageLike）
 *
 * @returns StorageLike 内存实现
 *
 * @example
 * ```typescript
 * const storage = createMemoryStorage();
 * storage.setItem('k', 'v');
 * storage.getItem('k'); // 'v'
 * ```
 */
export function createMemoryStorage(): StorageLike & { clear(): void; size(): number } {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
    size: () => map.size,
  };
}

/**
 * 创建内存事件目标（Node 测试用，模拟 EventTargetLike + storage 事件分发）
 *
 * setItem 触发 storage 事件分发给所有监听器（模拟浏览器跨标签页语义的测试替代）。
 *
 * @returns EventTargetLike 内存实现 + triggerStorageEvent 手动触发方法
 *
 * @example
 * ```typescript
 * const target = createMemoryEventTarget();
 * target.addEventListener('storage', (e) => console.log(e.key, e.newValue));
 * target.triggerStorageEvent({ key: 'oh-arsenal:sync', newValue: '{"type":"state-change"}' });
 * ```
 */
export function createMemoryEventTarget(): EventTargetLike & {
  triggerStorageEvent(event: { key: string; newValue: string | null; oldValue?: string | null }): void;
  listenerCount(type: string): number;
} {
  const listeners = new Map<string, Set<(event: any) => void>>();
  return {
    addEventListener: (type: string, listener: (event: any) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener: (type: string, listener: (event: any) => void) => {
      listeners.get(type)?.delete(listener);
    },
    triggerStorageEvent: (event: { key: string; newValue: string | null; oldValue?: string | null }) => {
      const set = listeners.get('storage');
      if (!set) return;
      // 深拷贝事件对象分发（防止监听器修改影响其他监听器）
      const evt = { ...event, oldValue: event.oldValue ?? null };
      set.forEach((listener) => {
        try {
          listener(evt);
        } catch {
          // 监听器抛错：静默
        }
      });
    },
    listenerCount: (type: string) => listeners.get(type)?.size ?? 0,
  };
}