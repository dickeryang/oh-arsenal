import type { ConfigObject, ConfigSource } from './config-types';
import type {
  RemoteConfigStatus,
  RemoteConfigStatusEvent,
  RemoteConfigProviderConfig,
  RemoteConfigStats,
} from './remote-config-types';
import { Logger } from './logger';

/**
 * 远程配置提供者
 *
 * ConfigSource 的高层封装：缓存 TTL + 自动轮询 + 失败回退 + 状态订阅。
 * 解决 ConfigSource 裸抽象的三个生产缺口：① 无缓存 ② 无轮询 ③ 无回退。
 *
 * 三级回退链：远程成功 → 新配置；远程失败 + 有缓存 → 缓存（stale）；
 * 远程失败 + 无缓存 → fallback（error）；无 fallback → 保留当前配置（error）。
 *
 * @example
 * ```typescript
 * import { RemoteConfigProvider } from '@oh-arsenal/core';
 *
 * const provider = new RemoteConfigProvider({
 *   source: {
 *     load: async () => (await fetch('/config.json')).json(),
 *     name: 'http-config',
 *   },
 *   cacheTtl: 300000,      // 5 分钟缓存
 *   pollInterval: 60000,   // 60s 轮询兜底
 *   fallback: { apiUrl: '/default-api' },  // 回退配置
 *   onStatusChange: (e) => console.log(e.status, e.error),
 *   onUpdate: (cfg) => configCenter.mergeRemote(cfg),
 * });
 *
 * provider.start();  // 立即加载 + 启动轮询
 *
 * // TTL 内 load 返回缓存；过期触发刷新
 * const cfg = await provider.load();
 *
 * // 手动刷新（绕过 TTL）
 * await provider.refresh();
 *
 * provider.stop();
 * ```
 */
export class RemoteConfigProvider {
  private config: Required<Omit<RemoteConfigProviderConfig, 'source' | 'fallback' | 'onStatusChange' | 'onUpdate'>> &
    Pick<RemoteConfigProviderConfig, 'source' | 'fallback' | 'onStatusChange' | 'onUpdate'>;
  private status: RemoteConfigStatus = 'idle';
  /** 配置缓存 */
  private cache: ConfigObject | null = null;
  /** 缓存时间戳（null 表示无缓存） */
  private cacheTime: number | null = null;
  /** 轮询定时器 */
  private pollTimer?: ReturnType<typeof setInterval>;
  /** watch 取消订阅函数 */
  private watchUnsub?: () => void;
  /** 加载互斥锁（防止并发刷新竞争） */
  private loading: boolean = false;
  private stats: {
    loadCount: number;
    successCount: number;
    failureCount: number;
    fallbackCount: number;
  } = { loadCount: 0, successCount: 0, failureCount: 0, fallbackCount: 0 };
  private disposed: boolean = false;

  constructor(config: RemoteConfigProviderConfig) {
    if (!config.source) {
      throw new Error('RemoteConfigProvider requires a source');
    }
    this.config = {
      source: config.source,
      cacheTtl: config.cacheTtl ?? 300000,
      pollInterval: config.pollInterval ?? 0,
      fallback: config.fallback,
      immediate: config.immediate ?? true,
      retryCount: config.retryCount ?? 1,
      onStatusChange: config.onStatusChange,
      onUpdate: config.onUpdate,
    };

    // immediate=true：构造时立即加载（异步，不阻塞构造）
    if (this.config.immediate) {
      this.load().catch(() => {
        // 首次加载失败：状态已通过 setStatus 通知（error/stale）
      });
    }
  }

  // ========== 生命周期 ==========

  /**
   * 启动提供者：启动轮询（如配置）+ 订阅 watch（如源支持）
   *
   * 职责：开始监控（轮询 + watch 推送订阅）。初始配置加载由调用方显式 `load()`
   * 或构造器 `immediate:true` 负责——start() 不触发加载（避免与 watch 推送竞态：
   * 异步 load 完成晚于推送会覆盖推送结果）。
   *
   * 幂等：重复 start 不重复启动轮询/watch。
   */
  start(): void {
    if (this.disposed) return;

    // 启动轮询（pollInterval > 0）
    if (this.config.pollInterval > 0 && !this.pollTimer) {
      this.pollTimer = setInterval(() => {
        this.refresh().catch(() => { /* 状态已通知 */ });
      }, this.config.pollInterval);
    }

    // 订阅 watch（源支持时；推送变更触发 onUpdate）
    if (this.config.source.watch && !this.watchUnsub) {
      this.watchUnsub = this.config.source.watch((newConfig) => {
        this.applyUpdate(newConfig, 'watch');
      });
    }
  }

  /**
   * 停止提供者：停止轮询 + 取消 watch 订阅（保留缓存供查询）
   */
  stop(): void {
    // 停止轮询
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
    // 取消 watch
    if (this.watchUnsub) {
      this.watchUnsub();
      this.watchUnsub = undefined;
    }
    // 状态转 idle（缓存保留）
    this.setStatus('idle');
  }

  /**
   * 销毁提供者：停止 + 清理缓存
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.cache = null;
    this.cacheTime = null;
  }

  // ========== 配置加载 ==========

  /**
   * 加载配置（TTL 缓存 + 远程刷新 + 回退）
   *
   * TTL 内返回缓存（不打远程）；过期触发远程刷新（带重试）；
   * 刷新失败按回退链处理（缓存 stale → fallback → 保留当前）。
   *
   * @returns 配置对象（缓存或远程或回退）；无可用配置时返回空对象
   *
   * @example
   * ```typescript
   * const cfg = await provider.load();
   * console.log(cfg.apiUrl);
   * ```
 */
  async load(): Promise<ConfigObject> {
    if (this.disposed) return {};

    // TTL 内：缓存有效，直接返回
    if (this.isCacheValid()) {
      return this.cloneConfig(this.cache!);
    }

    // 缓存过期或无缓存：触发远程刷新
    return this.refresh();
  }

  /**
   * 手动刷新（绕过 TTL，强制远程加载）
   *
   * @returns 刷新后的配置对象
   */
  async refresh(): Promise<ConfigObject> {
    if (this.disposed) return {};

    // 互斥锁：防止并发刷新竞争（轮询 + 手动 + watch 可能并发）
    if (this.loading) {
      // 已有刷新进行中：等待其完成（返回当前缓存或空）
      return this.cache ? this.cloneConfig(this.cache) : {};
    }
    this.loading = true;
    this.setStatus('connecting');
    this.stats.loadCount++;

    try {
      // 远程加载（带重试）
      const remoteConfig = await this.loadWithRetry();
      // 成功：更新缓存 + 状态 connected + onUpdate
      this.applyUpdate(remoteConfig, 'remote');
      return this.cloneConfig(remoteConfig);
    } catch (error) {
      // 失败：回退链处理
      return this.handleLoadFailure(error);
    } finally {
      this.loading = false;
    }
  }

  /**
   * 获取当前配置（缓存或回退，不触发远程加载）
   *
   * @returns 当前配置副本；无配置时返回 undefined
   */
  getCurrent(): ConfigObject | undefined {
    if (this.cache) return this.cloneConfig(this.cache);
    if (this.config.fallback) return this.cloneConfig(this.config.fallback);
    return undefined;
  }

  /**
   * 清除缓存（下次 load 触发远程刷新）
   */
  clearCache(): void {
    this.cache = null;
    this.cacheTime = null;
  }

  // ========== 查询 ==========

  /**
   * 获取当前状态
   */
  getStatus(): RemoteConfigStatus {
    return this.status;
  }

  /**
   * 缓存是否有效（未过期）
   */
  isCacheValid(): boolean {
    if (this.cacheTime === null) return false;
    if (this.config.cacheTtl <= 0) return false; // 不缓存模式
    return Date.now() - this.cacheTime < this.config.cacheTtl;
  }

  /**
   * 获取统计信息
   */
  getStats(): RemoteConfigStats {
    return {
      status: this.status,
      sourceName: this.config.source.name,
      loadCount: this.stats.loadCount,
      successCount: this.stats.successCount,
      failureCount: this.stats.failureCount,
      fallbackCount: this.stats.fallbackCount,
      cacheValid: this.isCacheValid(),
      cacheAge: this.cacheTime !== null ? Date.now() - this.cacheTime : -1,
      polling: !!this.pollTimer,
    };
  }

  /**
   * 订阅状态变更
   *
   * @param listener - 状态事件回调
   * @returns 取消订阅函数
   */
  onStatus(listener: (event: RemoteConfigStatusEvent) => void): () => void {
    this.statusListeners.add(listener);
    return () => { this.statusListeners.delete(listener); };
  }

  private statusListeners = new Set<(event: RemoteConfigStatusEvent) => void>();

  // ========== 内部实现 ==========

  /**
   * 带重试的远程加载（内部）
   *
   * @returns 远程配置对象
   * @throws 所有重试失败时抛最后错误
   */
  private async loadWithRetry(): Promise<ConfigObject> {
    let lastError: unknown;
    const maxAttempts = 1 + this.config.retryCount; // 首次 + 重试

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const result = await this.config.source.load();
        if (!result || typeof result !== 'object') {
          throw new Error('RemoteConfigProvider: source.load() returned non-object');
        }
        return result;
      } catch (error) {
        lastError = error;
        if (attempt < maxAttempts - 1) {
          // 重试前日志（容错）
          if (this.config.pollInterval > 0 || true) {
            Logger.debug('core', `RemoteConfigProvider load attempt ${attempt + 1} failed, retrying...`);
          }
        }
      }
    }
    throw lastError;
  }

  /**
   * 应用配置更新（内部：缓存 + 状态 + onUpdate + diff 检测）
   *
   * @param newConfig - 新配置
   * @param source - 更新来源（'remote' | 'watch' | 'fallback'）
   */
  private applyUpdate(newConfig: ConfigObject, source: 'remote' | 'watch' | 'fallback'): void {
    const oldConfig = this.cache;
    this.cache = newConfig;
    this.cacheTime = Date.now();
    this.stats.successCount++;

    // 状态 → connected
    this.setStatus('connected');

    // diff 检测：配置实际变化时触发 onUpdate（避免无效通知）
    if (!this.isConfigEqual(oldConfig, newConfig)) {
      if (this.config.onUpdate) {
        this.safeInvoke(() => this.config.onUpdate!(newConfig), 'onUpdate');
      }
    }

    // 来源日志（诊断）
    if (source !== 'remote' && this.config.source.name) {
      Logger.debug('core', `RemoteConfigProvider updated via ${source}: ${this.config.source.name}`);
    }
  }

  /**
   * 处理加载失败（内部：回退链）
   *
   * 回退链：有缓存 → stale（用缓存）；无缓存 + fallback → error（用 fallback）；
   * 无缓存 + 无 fallback → error（保留当前，可能为空）。
   *
   * @param error - 加载错误
   * @returns 回退配置对象
   */
  private handleLoadFailure(error: unknown): ConfigObject {
    this.stats.failureCount++;
    this.stats.fallbackCount++;
    const errorMessage = error instanceof Error ? error.message : String(error);

    // 回退 1：有缓存 → stale（用过期缓存 + 告警）
    if (this.cache && this.cacheTime !== null) {
      this.setStatus('stale', errorMessage, false);
      Logger.warn('core', `RemoteConfigProvider load failed, using stale cache: ${errorMessage}`);
      return this.cloneConfig(this.cache);
    }

    // 回退 2：无缓存 + fallback → error（用 fallback + 告警）
    if (this.config.fallback) {
      this.setStatus('error', errorMessage, true);
      Logger.warn('core', `RemoteConfigProvider load failed, using fallback config: ${errorMessage}`);
      return this.cloneConfig(this.config.fallback);
    }

    // 回退 3：无缓存 + 无 fallback → error（保留当前，可能为空）
    this.setStatus('error', errorMessage, false);
    Logger.error('core', `RemoteConfigProvider load failed, no cache/fallback available: ${errorMessage}`);
    return this.cache ? this.cloneConfig(this.cache) : {};
  }

  /**
   * 设置状态（内部：状态变更 + 事件通知）
   */
  private setStatus(status: RemoteConfigStatus, error?: string, usedFallback: boolean = false): void {
    if (this.status === status && !error) return; // 幂等（无错误变化时）
    this.status = status;

    const event: RemoteConfigStatusEvent = {
      status,
      sourceName: this.config.source.name,
      error,
      usedFallback,
      timestamp: Date.now(),
    };

    // 通知 onStatusChange 回调
    if (this.config.onStatusChange) {
      this.safeInvoke(() => this.config.onStatusChange!(event), 'onStatusChange');
    }
    // 通知 statusListeners
    this.statusListeners.forEach((listener) => {
      this.safeInvoke(() => listener(event), 'statusListener');
    });
  }

  /**
   * 配置深度比较（内部：diff 检测用）
   *
   * JSON round-trip 比较（配置应为可序列化对象）；不可序列化时浅比较兜底。
   */
  private isConfigEqual(a: ConfigObject | null, b: ConfigObject): boolean {
    if (a === null) return false; // 无旧配置：视为变化
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      // 不可序列化：浅比较（键数量 + 键存在性）
      const aKeys = Object.keys(a);
      const bKeys = Object.keys(b);
      if (aKeys.length !== bKeys.length) return false;
      return aKeys.every((k) => k in b);
    }
  }

  /**
   * 深拷贝配置（内部：JSON round-trip；不可序列化时浅拷贝兜底）
   */
  private cloneConfig(config: ConfigObject): ConfigObject {
    try {
      return JSON.parse(JSON.stringify(config)) as ConfigObject;
    } catch {
      return { ...config };
    }
  }

  /**
   * 安全调用回调（容错：回调抛错不中断主流程）
   */
  private safeInvoke(fn: () => void, callbackName: string): void {
    try {
      fn();
    } catch (error) {
      Logger.error('core', `RemoteConfigProvider ${callbackName} callback threw:`, error);
    }
  }
}

/**
 * 创建远程配置提供者
 *
 * @param config - 提供者配置
 * @returns RemoteConfigProvider 实例
 *
 * @example
 * ```typescript
 * const provider = createRemoteConfigProvider({ source: mySource, cacheTtl: 60000 });
 * ```
 */
export function createRemoteConfigProvider(config: RemoteConfigProviderConfig): RemoteConfigProvider {
  return new RemoteConfigProvider(config);
}