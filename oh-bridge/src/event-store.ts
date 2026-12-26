import type { EventStore, RecordedEvent, EventPayload } from './types';

/**
 * 内存事件存储（默认实现）
 *
 * 环形缓冲存储录制事件，适用于：
 * - 无外部存储环境的默认持久化（进程内持久，重启丢失）
 * - 测试场景的参考实现
 * - 轻量级事件审计（进程生命周期内）
 *
 * 需要跨重启持久化时，注入自定义 EventStore（preferences/文件/数据库）。
 *
 * @example
 * ```typescript
 * import { InMemoryEventStore } from '@oh-arsenal/bridge';
 *
 * const store = new InMemoryEventStore({ maxSize: 1000 });
 * const channel = bus.channel('audit', {
 *   eventPersistence: { enabled: true, store },
 * });
 *
 * // 应用重启后恢复（需自定义 store 才能跨重启）
 * const events = await store.load(100);
 * ```
 */
export class InMemoryEventStore implements EventStore {
  private events: RecordedEvent[] = [];
  private maxSize: number;
  private sequence: number = 0;

  constructor(config: { maxSize?: number } = {}) {
    this.maxSize = config.maxSize ?? 1000;
  }

  /**
   * 保存单个事件（环形缓冲：超限丢弃最旧）
   *
   * 深拷贝载荷隔离后续变更（与 Channel 录制语义一致）。
   *
   * @param event - 录制的事件条目
   */
  save(event: RecordedEvent): void {
    // 深拷贝载荷（防止外部修改影响存储）
    let snapshot: EventPayload;
    try {
      snapshot = JSON.parse(JSON.stringify(event.payload)) as EventPayload;
    } catch {
      // 不可序列化载荷：浅拷贝兜底
      snapshot = { ...event.payload };
    }

    this.events.push({
      event: event.event,
      payload: snapshot,
      timestamp: event.timestamp,
      sequence: event.sequence ?? ++this.sequence,
    });

    // 环形缓冲：超限丢弃最旧（maxSize=0 表示不限制）
    if (this.maxSize > 0) {
      while (this.events.length > this.maxSize) {
        this.events.shift();
      }
    }
  }

  /**
   * 加载历史事件（按存储顺序，最新在后）
   *
   * @param limit - 仅返回最近 N 条（不传返回全部）
   * @returns 事件条目数组（深拷贝副本，防止外部修改内部缓冲）
   */
  load(limit?: number): RecordedEvent[] {
    const source = this.events;
    const slice = limit !== undefined && limit >= 0 ? source.slice(-limit) : source;
    // 深拷贝副本（与 Channel.getRecordedEvents 语义一致）
    return slice.map((r) => ({
      event: r.event,
      payload: JSON.parse(JSON.stringify(r.payload)) as EventPayload,
      timestamp: r.timestamp,
      sequence: r.sequence,
    }));
  }

  /**
   * 清除所有存储的事件
   */
  clear(): void {
    this.events = [];
    this.sequence = 0;
  }

  /**
   * 查询存储的事件数量
   */
  count(): number {
    return this.events.length;
  }
}

/**
 * 创建内存事件存储
 *
 * @param config - 存储配置（maxSize 默认 1000，0 表示不限制）
 * @returns InMemoryEventStore 实例
 *
 * @example
 * ```typescript
 * const store = createInMemoryEventStore({ maxSize: 500 });
 * ```
 */
export function createInMemoryEventStore(config: { maxSize?: number } = {}): InMemoryEventStore {
  return new InMemoryEventStore(config);
}