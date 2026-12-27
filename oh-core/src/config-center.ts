import type {
  ConfigSource,
  ConfigCenterConfig,
  ConfigObject,
  ConfigValue,
  ConfigChangeEvent,
  ConfigCenterStats,
  EnvironmentName,
} from './config-types';

/**
 * 深合并两个配置对象（嵌套对象递归合并；数组/基本类型高优先级覆盖）
 *
 * @param target - 基础对象（被合并）
 * @param source - 覆盖对象（高优先级）
 * @returns 合并后的新对象（不修改入参）
 */
function deepMerge(target: ConfigObject, source: ConfigObject): ConfigObject {
  const result: ConfigObject = { ...target };

  for (const key of Object.keys(source)) {
    const sourceVal = source[key];
    const targetVal = result[key];

    // 双方均为嵌套对象：递归深合并
    if (
      isPlainObject(sourceVal) &&
      isPlainObject(targetVal)
    ) {
      result[key] = deepMerge(targetVal as ConfigObject, sourceVal as ConfigObject);
    } else {
      // 数组/基本类型/null：高优先级直接覆盖
      result[key] = sourceVal;
    }
  }

  return result;
}

/**
 * 判断是否为纯对象（非数组、非 null）
 */
function isPlainObject(value: unknown): value is ConfigObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 扁平化配置对象为点路径键值表（变更 diff 与 keyCount 统计用）
 *
 * @param config - 配置对象
 * @param prefix - 键路径前缀（递归用，初始为空）
 * @returns 扁平键值表（键为点路径，值为 ConfigValue）
 */
function flattenConfig(config: ConfigObject, prefix = ''): Record<string, ConfigValue> {
  const result: Record<string, ConfigValue> = {};

  for (const key of Object.keys(config)) {
    const value = config[key];
    const path = prefix ? `${prefix}.${key}` : key;

    if (isPlainObject(value)) {
      Object.assign(result, flattenConfig(value as ConfigObject, path));
    } else {
      result[path] = value;
    }
  }

  return result;
}

/**
 * 配置中心
 *
 * 多环境配置管理：环境感知（dev/staging/prod）+ 分层合并 + 变更订阅 + 远程 Provider 抽象。
 *
 * 合并优先级（高→低）：当前环境层 > 其他已定义环境层 > default 层 > base 基础配置 > 远程源（远程最高）。
 * 嵌套对象深合并；数组与基本类型浅替换（高优先级覆盖）。
 *
 * @example
 * ```typescript
 * import { ConfigCenter } from '@oh-arsenal/core';
 *
 * const config = new ConfigCenter({
 *   environment: 'production',
 *   base: { apiTimeout: 5000 },
 *   layers: {
 *     default: { apiUrl: '/api', debug: false },
 *     development: { apiUrl: 'http://dev.api', debug: true },
 *     production: { apiUrl: 'https://api.example.com', apiTimeout: 10000 },
 *   },
 * });
 *
 * // 环境感知读取
 * config.get('apiUrl');        // 'https://api.example.com'（production 层优先）
 * config.get('debug');         // false
 * config.get('apiTimeout');    // 10000（production 覆盖 base）
 *
 * // 变更订阅
 * const off = config.onChange((event) => console.log(event.key, event.newValue));
 *
 * // 远程源（推送变更）
 * config.setRemoteSource(myRemoteSource);
 *
 * // 手动刷新（重新合并 layers + remote）
 * await config.refresh();
 *
 * config.dispose();
 * ```
 */
export class ConfigCenter {
  private config: Required<Omit<ConfigCenterConfig, 'layers' | 'base' | 'remote' | 'validateEnvironment'>> &
    Pick<ConfigCenterConfig, 'layers' | 'base' | 'remote' | 'validateEnvironment'>;
  /** 合并后的当前配置（get 读取源） */
  private currentConfig: ConfigObject = {};
  /** 上次扁平化快照（diff 用） */
  private lastFlattened: Record<string, ConfigValue> = {};
  /** 远程源取消订阅函数 */
  private remoteUnwatch?: () => void;
  /** 变更订阅者 */
  private subscribers: Set<(event: ConfigChangeEvent) => void> = new Set();
  private stats: { changeCount: number } = { changeCount: 0 };
  private disposed: boolean = false;

  constructor(config: ConfigCenterConfig = {}) {
    // 环境校验（可选严格模式）
    const environment = config.environment ?? 'development';
    if (config.validateEnvironment && !config.validateEnvironment(environment)) {
      throw new Error(`ConfigCenter: invalid environment "${environment}"`);
    }

    this.config = {
      environment,
      layers: config.layers ?? {},
      base: config.base ?? {},
      remote: config.remote,
      enableWatch: config.enableWatch ?? true,
      validateEnvironment: config.validateEnvironment,
    };

    // 初始合并（base + layers + remote 快照）
    this.recompute();

    // 远程源 watch 订阅（启用时）
    if (this.config.remote && this.config.enableWatch && this.config.remote.watch) {
      this.subscribeRemote();
    }
  }

  // ========== 配置读取 ==========

  /**
   * 读取配置值（点路径支持嵌套键）
   *
   * @param key - 键或点路径（如 'api.url'）
   * @param defaultValue - 键不存在时的默认值
   * @returns 配置值或默认值
   *
   * @example
   * ```typescript
   * config.get('apiUrl');           // 顶层键
   * config.get('api.timeout');     // 嵌套键（点路径）
   * config.get('missing', 42);     // 默认值
   * ```
   */
  get<T extends ConfigValue = ConfigValue>(key: string, defaultValue?: T): T | undefined {
    // 点路径逐层下钻
    const parts = key.split('.');
    let current: ConfigValue | undefined = this.currentConfig;

    for (const part of parts) {
      if (!isPlainObject(current)) return defaultValue;
      current = (current as ConfigObject)[part];
      if (current === undefined) return defaultValue;
    }

    return current as T;
  }

  /**
   * 读取整段配置（点路径；返回子对象或值）
   *
   * @param key - 键或点路径（不传返回完整配置副本）
   * @returns 配置段（深拷贝副本，防外部修改内部状态）
   *
   * @example
   * ```typescript
   * config.section();         // 完整配置副本
   * config.section('api');    // api 段副本
   * ```
   */
  section(key?: string): ConfigObject | undefined {
    if (!key) {
      return this.cloneConfig(this.currentConfig);
    }
    const parts = key.split('.');
    let current: ConfigValue | undefined = this.currentConfig;

    for (const part of parts) {
      if (!isPlainObject(current)) return undefined;
      current = (current as ConfigObject)[part];
      if (current === undefined) return undefined;
    }

    return isPlainObject(current) ? this.cloneConfig(current as ConfigObject) : undefined;
  }

  /**
   * 检查键是否存在
   */
  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  /**
   * 获取当前环境名称
   */
  getEnvironment(): EnvironmentName {
    return this.config.environment;
  }

  /**
   * 切换环境（重新合并配置并通知订阅者）
   *
   * 典型场景：运行时环境切换（测试/调试）；生产环境通常构造时固定。
   *
   * @param environment - 新环境名称
   */
  setEnvironment(environment: EnvironmentName): void {
    if (this.disposed) return;
    if (this.config.validateEnvironment && !this.config.validateEnvironment(environment)) {
      throw new Error(`ConfigCenter: invalid environment "${environment}"`);
    }
    if (this.config.environment === environment) return;

    this.config.environment = environment;
    const oldFlattened = this.lastFlattened;
    this.recompute();
    this.notifyDiff(oldFlattened, 'layer');
  }

  // ========== 配置源管理 ==========

  /**
   * 设置/替换远程配置源（自动加载快照并订阅变更）
   *
   * @param source - 远程配置源（null 移除现有源）
   *
   * @example
   * ```typescript
   * config.setRemoteSource({
   *   load: async () => (await fetch('/config.json')).json(),
   *   watch: (cb) => { /* 轮询/推送 *\/ return () => {}; },
   * });
   * ```
   */
  async setRemoteSource(source: ConfigSource | null): Promise<void> {
    if (this.disposed) return;

    // 移除现有源订阅
    if (this.remoteUnwatch) {
      this.remoteUnwatch();
      this.remoteUnwatch = undefined;
    }
    this.config.remote = source ?? undefined;

    if (!source) {
      // 源移除：重新合并（仅 layers + base）并通知
      const oldFlattened = this.lastFlattened;
      this.recompute();
      this.notifyDiff(oldFlattened, 'layer');
      return;
    }

    // 加载远程快照并合并
    try {
      const remoteConfig = await source.load();
      const oldFlattened = this.lastFlattened;
      this.currentConfig = deepMerge(this.currentConfig, remoteConfig);
      this.lastFlattened = flattenConfig(this.currentConfig);
      this.notifyDiff(oldFlattened, 'remote');

      // 订阅远程变更（启用 watch 时）
      if (this.config.enableWatch && source.watch) {
        this.remoteUnwatch = source.watch((newConfig) => {
          if (this.disposed) return;
          const before = this.lastFlattened;
          this.currentConfig = deepMerge(this.computeLayerConfig(), newConfig);
          this.lastFlattened = flattenConfig(this.currentConfig);
          this.notifyDiff(before, 'remote');
        });
      }
    } catch {
      // 远程加载失败：静默（保留 layers 配置，不中断）
    }
  }

  /**
   * 手动刷新（重新合并 layers + base + remote 快照）
   *
   * 远程源无 watch 时（或 watch 未触发）手动拉取最新快照。
   */
  async refresh(): Promise<void> {
    if (this.disposed) return;

    const oldFlattened = this.lastFlattened;

    // 重新合并 layers + base
    this.currentConfig = this.computeLayerConfig();

    // 远程源快照（存在时合并，远程最高优先级）
    if (this.config.remote) {
      try {
        const remoteConfig = await this.config.remote.load();
        this.currentConfig = deepMerge(this.currentConfig, remoteConfig);
      } catch {
        // 远程刷新失败：保留 layers 配置
      }
    }

    this.lastFlattened = flattenConfig(this.currentConfig);
    this.notifyDiff(oldFlattened, 'manual');
  }

  // ========== 变更订阅 ==========

  /**
   * 订阅配置变更
   *
   * 变更触发时机：远程推送 / setEnvironment / refresh / setRemoteSource。
   * 事件携带 diff 键（点路径）与新旧值；订阅者抛错不影响其他订阅者。
   *
   * @param listener - 变更回调
   * @returns 取消订阅函数
   *
   * @example
   * ```typescript
   * const off = config.onChange((event) => {
   *   console.log(`${event.key}: ${event.oldValue} → ${event.newValue} (${event.source})`);
   * });
   * // 后续取消
   * off();
   * ```
   */
  onChange(listener: (event: ConfigChangeEvent) => void): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  // ========== 统计与生命周期 ==========

  /**
   * 获取配置中心统计信息
   */
  getStats(): ConfigCenterStats {
    return {
      environment: this.config.environment,
      keyCount: Object.keys(this.lastFlattened).length,
      subscriberCount: this.subscribers.size,
      remoteEnabled: !!this.config.remote,
      changeCount: this.stats.changeCount,
    };
  }

  /**
   * 销毁配置中心：清理远程订阅、清空订阅者
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    // 清理远程订阅
    if (this.remoteUnwatch) {
      this.remoteUnwatch();
      this.remoteUnwatch = undefined;
    }

    // 清空订阅者与配置
    this.subscribers.clear();
    this.currentConfig = {};
    this.lastFlattened = {};
  }

  // ========== 内部实现 ==========

  /**
   * 订阅远程源变更（构造时调用）
   */
  private subscribeRemote(): void {
    if (!this.config.remote?.watch || this.remoteUnwatch) return;
    this.remoteUnwatch = this.config.remote.watch((newConfig) => {
      if (this.disposed) return;
      const before = this.lastFlattened;
      this.currentConfig = deepMerge(this.computeLayerConfig(), newConfig);
      this.lastFlattened = flattenConfig(this.currentConfig);
      this.notifyDiff(before, 'remote');
    });
  }

  /**
   * 计算 layers + base 合并配置（不含远程；远程在合并时叠加）
   *
   * 合并顺序（低→高）：base → default 层 → 当前环境层。
   * 仅合并当前环境相关层——其他环境层保留在配置中但不参与合并（环境感知语义：
   * development 的 debug:true 不应泄漏到 production）。
   * 未识别环境回退 default 层已含。
   */
  private computeLayerConfig(): ConfigObject {
    let result = this.cloneConfig(this.config.base ?? {});

    // default 层（基础环境配置，所有环境共享的低优先级基线）
    const defaultLayer = this.config.layers?.default;
    if (defaultLayer) {
      result = deepMerge(result, defaultLayer);
    }

    // 当前环境层（最高优先级，环境感知）；未定义时回退 default 已含
    const currentLayer = this.config.layers?.[this.config.environment];
    if (currentLayer) {
      result = deepMerge(result, currentLayer);
    }

    return result;
  }

  /**
   * 重新计算当前配置（layers + base + remote 快照）
   */
  private recompute(): void {
    this.currentConfig = this.computeLayerConfig();

    // 远程快照合并（存在时）——异步源的初始快照在构造时不阻塞（load 可能异步）；
    // 同步源直接合并；异步源由 setRemoteSource 异步加载后合并。
    // 构造时远程快照：仅同步 load 可即时合并（异步源需调用方 await setRemoteSource 或 refresh）。
    if (this.config.remote) {
      try {
        const snapshot = this.config.remote.load();
        if (snapshot instanceof Promise) {
          // 异步源：后台加载合并（不阻塞构造；加载完成后 notifyDiff 'remote'）
          snapshot.then((remoteConfig) => {
            if (this.disposed) return;
            const before = this.lastFlattened;
            this.currentConfig = deepMerge(this.currentConfig, remoteConfig);
            this.lastFlattened = flattenConfig(this.currentConfig);
            this.notifyDiff(before, 'remote');
          }).catch(() => {
            // 异步远程加载失败：静默
          });
        } else {
          // 同步源：即时合并
          this.currentConfig = deepMerge(this.currentConfig, snapshot);
        }
      } catch {
        // 同步远程加载抛错：静默
      }
    }

    this.lastFlattened = flattenConfig(this.currentConfig);
  }

  /**
   * 对比新旧扁平快照并通知订阅者（diff 事件）
   *
   * @param oldFlattened - 旧扁平快照
   * @param source - 变更来源
   */
  private notifyDiff(oldFlattened: Record<string, ConfigValue>, source: ConfigChangeEvent['source']): void {
    const newFlattened = this.lastFlattened;

    // 收集变更键（新增/修改/删除）
    const allKeys = new Set([...Object.keys(oldFlattened), ...Object.keys(newFlattened)]);
    const events: ConfigChangeEvent[] = [];

    for (const key of allKeys) {
      const oldValue = oldFlattened[key];
      const newValue = newFlattened[key];

      // 新增或值变化（深比较基本类型；对象/数组引用变化即视为变化——扁平化后均为基本类型或 null）
      if (oldValue !== newValue || !(key in oldFlattened)) {
        events.push({
          key,
          oldValue,
          newValue: newValue as ConfigValue,
          source,
          timestamp: Date.now(),
        });
      }
    }

    // 无变更：不通知（避免无效事件）
    if (events.length === 0) return;

    this.stats.changeCount += events.length;

    // 通知订阅者（容错：单个订阅者抛错不影响其他）
    this.subscribers.forEach((listener) => {
      events.forEach((event) => {
        try {
          listener(event);
        } catch {
          // 订阅者抛错：静默
        }
      });
    });
  }

  /**
   * 深拷贝配置对象（JSON round-trip；不可序列化时浅拷贝兜底）
   */
  private cloneConfig(config: ConfigObject): ConfigObject {
    try {
      return JSON.parse(JSON.stringify(config)) as ConfigObject;
    } catch {
      return { ...config };
    }
  }
}

/**
 * 创建配置中心
 *
 * @param config - 配置中心配置
 * @returns ConfigCenter 实例
 *
 * @example
 * ```typescript
 * const config = createConfigCenter({ environment: 'production', layers: {...} });
 * ```
 */
export function createConfigCenter(config: ConfigCenterConfig = {}): ConfigCenter {
  return new ConfigCenter(config);
}