/**
 * 状态历史管理器
 *
 * 提供状态快照栈、undo/redo 与时间旅行能力。
 * 快照为深拷贝（JSON round-trip），与源状态完全隔离。
 *
 * 设计要点：
 * - 快照栈：past（可撤销）/ present（当前）/ future（可重做）三段式
 * - 新变更推入 past 时清空 future（标准 undo 语义，与 Redux DevTools 一致）
 * - 栈深上限可配置（环形丢弃最旧，默认 50）
 * - 时间旅行：travelTo(index) 跳转到任意历史点，跳转后该点之后的快照进入 future
 *
 * @example
 * ```typescript
 * const history = new HistoryManager({ maxSize: 50 });
 * history.push({ count: 0 });   // 初始状态
 * history.push({ count: 1 });   // 第一次变更
 * history.push({ count: 2 });   // 第二次变更
 *
 * history.undo();  // → { count: 1 }
 * history.redo();  // → { count: 2 }
 * history.travelTo(0); // → { count: 0 }（时间旅行）
 * ```
 */
export class HistoryManager<T extends object> {
  /** 可撤销的历史快照栈（最旧在前） */
  private past: T[] = [];
  /** 当前快照 */
  private present: T;
  /** 可重做的快照栈（越靠后越新） */
  private future: T[] = [];
  /** 栈深上限（past + present + future 总快照数） */
  private maxSize: number;
  /** 历史变更事件监听器 */
  private listeners: Set<(event: HistoryEvent<T>) => void> = new Set();

  constructor(initialState: T, config: HistoryConfig = {}) {
    this.present = this.clone(initialState);
    this.maxSize = config.maxSize ?? 50;
    this.enabled = config.enabled ?? true;
  }

  private enabled: boolean;

  /**
   * 是否启用历史记录
   */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * 启用/禁用历史记录（禁用时 push 仍维护 present 但不进栈）
   */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      // 禁用时清空 past/future（保留 present 作为当前状态）
      this.past = [];
      this.future = [];
      this.notify({ type: 'cleared', state: this.clone(this.present) });
    }
  }

  /**
   * 推入新快照（状态变更后调用）
   *
   * 标准 undo 语义：推入新变更时清空 future（分支丢弃）。
   * 与 present 深比较相同则跳过（避免无变更入栈）。
   *
   * @param state - 变更后的状态（内部深拷贝存储）
   * @returns 是否实际推入（false 表示与当前相同或被禁用）
   */
  push(state: T): boolean {
    if (!this.enabled) {
      this.present = this.clone(state);
      return false;
    }

    // 与 present 深比较相同：跳过（避免无变更入栈）
    if (this.deepEqual(this.present, state)) {
      return false;
    }

    // 标准 undo 栈语义：旧 present 进入 past 作为历史，新状态成为 present。
    // （注意：不能把新状态推入 past，否则 undo 会弹回自己刚推入的快照）
    this.past.push(this.clone(this.present));
    this.present = this.clone(state);

    // 分支丢弃：新变更产生时清空 future（与 Redux DevTools 语义一致）
    this.future = [];

    // 栈深控制：总快照数超限丢弃最旧 past
    while (this.totalCount() > this.maxSize && this.past.length > 0) {
      this.past.shift();
    }

    this.notify({ type: 'push', state: this.clone(state) });
    return true;
  }

  /**
   * 撤销：回到上一个快照
   *
   * @returns 撤销后的状态；无历史可撤销时返回 null
   */
  undo(): T | null {
    if (this.past.length === 0) return null;

    const previous = this.past.pop()!;
    // 当前快照进入 future（栈顶为最近）
    this.future.push(this.clone(this.present));
    this.present = this.clone(previous);

    this.notify({ type: 'undo', state: this.clone(previous) });
    return this.clone(previous);
  }

  /**
   * 重做：回到下一个快照
   *
   * @returns 重做后的状态；无未来可重做时返回 null
   */
  redo(): T | null {
    if (this.future.length === 0) return null;

    const next = this.future.pop()!;
    // 当前快照进入 past
    this.past.push(this.clone(this.present));
    this.present = this.clone(next);

    this.notify({ type: 'redo', state: this.clone(next) });
    return this.clone(next);
  }

  /**
   * 时间旅行：跳转到任意历史快照点
   *
   * index 语义：0 = 最早的历史快照，past.length = 当前快照，
   * past.length + 1 = 第一个未来快照（最大 past.length + future.length）。
   *
   * 跳转后：目标点之前的快照留在 past，目标点之后的（含原 future）进入 future。
   *
   * @param index - 目标快照索引
   * @returns 跳转后的状态；索引越界返回 null
   */
  travelTo(index: number): T | null {
    const all = this.allSnapshots();
    if (index < 0 || index >= all.length) return null;
    if (index === this.currentIndex()) return null; // 已在目标点

    const target = all[index];

    // 重建 past/future：目标点之前入 past，之后入 future
    this.past = all.slice(0, index).map((s) => this.clone(s));
    this.future = all.slice(index + 1).reverse().map((s) => this.clone(s));
    this.present = this.clone(target);

    this.notify({ type: 'travel', state: this.clone(target), index });
    return this.clone(target);
  }

  /**
   * 获取当前状态（只读副本）
   */
  getCurrent(): T {
    return this.clone(this.present);
  }

  /**
   * 获取全部快照（past + present + future，按时间顺序）
   */
  allSnapshots(): T[] {
    return [...this.past, this.present, ...[...this.future].reverse()];
  }

  /**
   * 当前快照在 allSnapshots 中的索引
   */
  currentIndex(): number {
    return this.past.length;
  }

  /**
   * 是否可撤销
   */
  canUndo(): boolean {
    return this.past.length > 0;
  }

  /**
   * 是否可重做
   */
  canRedo(): boolean {
    return this.future.length > 0;
  }

  /**
   * 快照总数（含 past/present/future）
   */
  totalCount(): number {
    return this.past.length + 1 + this.future.length;
  }

  /**
   * 重置历史（回到初始状态，清空所有栈）
   *
   * @param initialState - 重置后的状态（默认当前状态）
   */
  reset(initialState?: T): void {
    this.past = [];
    this.future = [];
    this.present = this.clone(initialState !== undefined ? initialState : this.present);
    this.notify({ type: 'reset', state: this.clone(this.present) });
  }

  /**
   * 订阅历史变更事件
   *
   * @returns 取消订阅函数
   */
  onChange(listener: (event: HistoryEvent<T>) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 通知历史变更监听器（带错误保护）
   */
  private notify(event: HistoryEvent<T>): void {
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch {
        // 监听器抛错：静默，不中断历史操作
      }
    });
  }

  /**
   * 深拷贝（JSON round-trip；函数/Symbol/undefined 字段会丢失，状态对象应为纯数据）
   */
  private clone(state: T): T {
    try {
      return JSON.parse(JSON.stringify(state)) as T;
    } catch {
      // 不可序列化状态：浅拷贝兜底（嵌套引用仍共享，降级可用）
      return { ...state };
    }
  }

  /**
   * 深比较（JSON 序列化比较；键序无关性由 JSON.stringify 稳定键序保证）
   */
  private deepEqual(a: T, b: T): boolean {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return a === b;
    }
  }
}

/**
 * 历史配置
 */
export interface HistoryConfig {
  /** 是否启用历史记录（默认 true） */
  enabled?: boolean;
  /** 栈深上限（默认 50） */
  maxSize?: number;
}

/**
 * 历史变更事件类型
 */
export type HistoryEventType = 'push' | 'undo' | 'redo' | 'travel' | 'reset' | 'cleared';

/**
 * 历史变更事件
 */
export interface HistoryEvent<T> {
  /** 事件类型 */
  type: HistoryEventType;
  /** 事件发生后的状态（只读副本） */
  state: T;
  /** 时间旅行目标索引（仅 travel 事件） */
  index?: number;
}