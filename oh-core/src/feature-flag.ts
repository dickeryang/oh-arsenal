import type {
  FeatureFlagDefinition,
  FeatureFlagConfig,
  FlagContext,
  FlagRule,
  FlagCondition,
  FlagEvaluation,
  FeatureFlagStats,
} from './feature-flag-types';

/**
 * 默认哈希函数（FNV-1a 32 位变体）
 *
 * 字符串 → [0, 100) 区间映射（百分比灰度用）。
 * 跨实例一致性：同输入同输出（纯函数，无状态）。
 * 替换为 murmurhash 等一致性哈希可保证跨服务灰度分组一致（hashFn 配置注入）。
 *
 * @param input - 输入字符串（通常为 userId 或 hashKey:userId）
 * @returns [0, 100) 区间数值
 */
function defaultHashFn(input: string): number {
  // FNV-1a 32 位：偏移基 2166136261，质数 16777619
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // 无符号化 + 映射到 [0, 100)
  return Math.abs(hash) % 100;
}

/**
 * 功能开关中心
 *
 * 开关定义 + 规则评估 + 百分比灰度 + 条件组合。
 * 评估顺序：规则列表按注册顺序评估，首个匹配规则的 value 生效；无规则匹配时用 defaultValue。
 *
 * 与 ConfigCenter 协同：开关值可存储于配置中心（远程下发），本地规则引擎评估；
 * 也可独立使用（纯本地定义 + 评估）。
 *
 * @example
 * ```typescript
 * import { FeatureFlagCenter } from '@oh-arsenal/core';
 *
 * const flags = new FeatureFlagCenter({
 *   flags: [
 *     // 百分比灰度：20% 用户启用新仪表盘
 *     { key: 'new-dashboard', defaultValue: false, rules: [{ conditions: [{ type: 'percent', percentage: 20 }] , value: true }] },
 *     // 环境隔离：仅 production 启用遥测
 *     { key: 'telemetry', defaultValue: false, rules: [{ conditions: [{ type: 'environment', values: ['production'] }], value: true }] },
 *     // 属性匹配：acme 租户启用高级功能
 *     { key: 'advanced', defaultValue: false, rules: [{ conditions: [{ type: 'attribute', key: 'tenant', operator: 'eq', value: 'acme' }], value: true }] },
 *   ],
 * });
 *
 * // 评估（上下文感知）
 * flags.isEnabled('telemetry', { environment: 'production' });  // true
 * flags.isEnabled('telemetry', { environment: 'development' }); // false（defaultValue）
 * flags.isEnabled('new-dashboard', { userId: 'user-123' });     // 灰度分组（哈希稳定）
 *
 * // 动态注册
 * flags.defineFlag({ key: 'beta-feature', defaultValue: false });
 *
 * // 评估详情（诊断）
 * const eval = flags.evaluate('new-dashboard', { userId: 'user-123' });
 * console.log(eval.matchedRule, eval.value);
 *
 * flags.dispose();
 * ```
 */
export class FeatureFlagCenter {
  private config: Required<Pick<FeatureFlagConfig, 'defaultContext' | 'enableCache' | 'cacheTtl' | 'hashFn'>> &
    Pick<FeatureFlagConfig, 'flags'>;
  /** 开关注册表：key → 定义 */
  private flags: Map<string, FeatureFlagDefinition> = new Map();
  /** 评估缓存：key + contextHash → { value, matchedRule, expiresAt } */
  private cache: Map<string, { value: boolean; matchedRule?: string; expiresAt: number }> = new Map();
  private stats: { evaluationCount: number; cacheHitCount: number } = {
    evaluationCount: 0,
    cacheHitCount: 0,
  };
  private disposed: boolean = false;

  constructor(config: FeatureFlagConfig = {}) {
    this.config = {
      flags: config.flags ?? [],
      defaultContext: config.defaultContext ?? {},
      enableCache: config.enableCache ?? false,
      cacheTtl: config.cacheTtl ?? 60000,
      hashFn: config.hashFn ?? defaultHashFn,
    };

    // 初始开关注册（config.flags 列表，已默认 []）
    for (const definition of config.flags ?? []) {
      this.registerFlag(definition);
    }
  }

  // ========== 开关定义管理 ==========

  /**
   * 注册/更新开关定义（同 key 覆盖）
   *
   * @param definition - 开关定义
   *
   * @example
   * ```typescript
   * flags.defineFlag({ key: 'new-feature', defaultValue: false, rules: [...] });
   * ```
   */
  defineFlag(definition: FeatureFlagDefinition): void {
    if (this.disposed) return;
    this.registerFlag(definition);
    // 定义变更：清除该开关缓存（避免过期评估结果）
    this.invalidateFlagCache(definition.key);
  }

  /**
   * 移除开关定义
   *
   * @param key - 开关标识
   * @returns 是否移除成功
   */
  removeFlag(key: string): boolean {
    if (this.disposed) return false;
    const removed = this.flags.delete(key);
    if (removed) {
      this.invalidateFlagCache(key);
    }
    return removed;
  }

  /**
   * 获取开关定义（只读副本，防外部篡改）
   *
   * @param key - 开关标识
   * @returns 开关定义副本或 undefined
   */
  getFlag(key: string): FeatureFlagDefinition | undefined {
    const definition = this.flags.get(key);
    if (!definition) return undefined;
    // 深拷贝副本（rules 数组与条件对象浅拷贝即可——条件含函数引用不可深拷贝）
    return {
      ...definition,
      rules: definition.rules ? definition.rules.map((r) => ({ ...r })) : undefined,
      tags: definition.tags ? [...definition.tags] : undefined,
    };
  }

  /**
   * 列出所有开关（key 列表，按注册顺序）
   */
  listFlags(): string[] {
    return Array.from(this.flags.keys());
  }

  /**
   * 按标签过滤开关列表
   *
   * @param tag - 标签（如 'beta'/'internal'）
   * @returns 含该标签的开关 key 列表
   */
  listFlagsByTag(tag: string): string[] {
    const result: string[] = [];
    this.flags.forEach((definition, key) => {
      if (definition.tags?.includes(tag)) {
        result.push(key);
      }
    });
    return result;
  }

  /**
   * 检查开关是否已注册
   */
  hasFlag(key: string): boolean {
    return this.flags.has(key);
  }

  // ========== 开关评估 ==========

  /**
   * 评估开关状态（布尔快捷方法）
   *
   * @param key - 开关标识
   * @param context - 评估上下文（不传时用 defaultContext；含 userId 时百分比灰度稳定）
   * @returns 开关状态（true/false）
   *
   * @example
   * ```typescript
   * flags.isEnabled('telemetry', { environment: 'production' }); // true
   * flags.isEnabled('new-dashboard', { userId: 'user-123' });    // 灰度分组
   * ```
   */
  isEnabled(key: string, context?: FlagContext): boolean {
    return this.evaluate(key, context).value;
  }

  /**
   * 评估开关详情（含匹配规则/耗时/时间戳，诊断用）
   *
   * @param key - 开关标识
   * @param context - 评估上下文
   * @returns 评估结果
   *
   * @example
   * ```typescript
   * const eval = flags.evaluate('new-dashboard', { userId: 'user-123' });
   * console.log(eval.value, eval.matchedRule, eval.duration);
   * ```
   */
  evaluate(key: string, context?: FlagContext): FlagEvaluation {
    const startTime = Date.now();
    this.stats.evaluationCount++;

    // 开关未注册：抛错（明确引导 defineFlag）
    const definition = this.flags.get(key);
    if (!definition) {
      throw new Error(`FeatureFlagCenter: flag not defined "${key}" (use defineFlag first)`);
    }

    // 禁用开关：恒返回 defaultValue（跳过规则评估）
    if (definition.enabled === false) {
      return {
        key,
        value: definition.defaultValue,
        matchedRule: undefined,
        duration: Date.now() - startTime,
        timestamp: startTime,
      };
    }

    // 评估缓存（enableCache 时）
    const effectiveContext = { ...this.config.defaultContext, ...context };
    if (this.config.enableCache) {
      const cacheKey = this.buildCacheKey(key, effectiveContext);
      const cached = this.cache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        this.stats.cacheHitCount++;
        return {
          key,
          value: cached.value,
          matchedRule: cached.matchedRule,
          duration: Date.now() - startTime,
          timestamp: startTime,
        };
      }
    }

    // 规则评估：按注册顺序，首个匹配规则的 value 生效
    let result = definition.defaultValue;
    let matchedRule: string | undefined;

    if (definition.rules && definition.rules.length > 0) {
      for (let i = 0; i < definition.rules.length; i++) {
        const rule = definition.rules[i];
        const ruleName = rule.name ?? `rule-${i}`;
        if (this.evaluateRule(rule, effectiveContext)) {
          // 匹配：规则的 value 生效（规则未指定 value 时用 defaultValue——纯标记规则）
          result = rule.value ?? definition.defaultValue;
          matchedRule = ruleName;
          break; // 首个匹配即短路
        }
      }
    }

    const evaluation: FlagEvaluation = {
      key,
      value: result,
      matchedRule,
      duration: Date.now() - startTime,
      timestamp: startTime,
    };

    // 写入缓存（enableCache 时）
    if (this.config.enableCache) {
      const cacheKey = this.buildCacheKey(key, effectiveContext);
      this.cache.set(cacheKey, {
        value: result,
        matchedRule,
        expiresAt: Date.now() + this.config.cacheTtl,
      });
    }

    return evaluation;
  }

  /**
   * 批量评估多个开关（同一上下文）
   *
   * @param keys - 开关 key 列表
   * @param context - 评估上下文
   * @returns key → 评估结果映射
   *
   * @example
   * ```typescript
   * const results = flags.evaluateBatch(['telemetry', 'new-dashboard'], { environment: 'production' });
   * // { telemetry: { value: true, ... }, 'new-dashboard': { value: false, ... } }
   * ```
   */
  evaluateBatch(keys: string[], context?: FlagContext): Record<string, FlagEvaluation> {
    const result: Record<string, FlagEvaluation> = {};
    for (const key of keys) {
      try {
        result[key] = this.evaluate(key, context);
      } catch {
        // 未注册开关：跳过（批量场景容错，不中断其他开关评估）
      }
    }
    return result;
  }

  // ========== 统计与生命周期 ==========

  /**
   * 获取功能开关统计信息
   */
  getStats(): FeatureFlagStats {
    let enabledFlagCount = 0;
    this.flags.forEach((definition) => {
      if (definition.enabled !== false) enabledFlagCount++;
    });
    return {
      flagCount: this.flags.size,
      evaluationCount: this.stats.evaluationCount,
      cacheHitCount: this.stats.cacheHitCount,
      enabledFlagCount,
    };
  }

  /**
   * 清除评估缓存（定义变更/上下文变化后手动调用；defineFlag/removeFlag 自动清除对应开关缓存）
   */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * 销毁功能开关中心：清空注册表与缓存
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.flags.clear();
    this.cache.clear();
  }

  // ========== 内部实现 ==========

  /**
   * 注册开关定义（内部，去校验逻辑由 defineFlag 承担）
   */
  private registerFlag(definition: FeatureFlagDefinition): void {
    if (!definition.key || typeof definition.key !== 'string') {
      throw new Error('FeatureFlagCenter: flag definition requires a non-empty string key');
    }
    if (typeof definition.defaultValue !== 'boolean') {
      throw new Error(`FeatureFlagCenter: flag "${definition.key}" requires boolean defaultValue`);
    }
    this.flags.set(definition.key, { ...definition });
  }

  /**
   * 评估单条规则（条件组合：all/any/none）
   *
   * @param rule - 规则定义
   * @param context - 评估上下文
   * @returns 规则是否匹配
   */
  private evaluateRule(rule: FlagRule, context: FlagContext): boolean {
    const conditions = rule.conditions ?? [];
    const combinator = rule.combinator ?? 'all';

    // 无条件：恒匹配（纯标记规则——用于 defaultValue 覆盖或自定义 value）
    if (conditions.length === 0) {
      return true;
    }

    // 逐条件评估（容错：custom 谓词抛错视为不匹配）
    const results = conditions.map((condition) => {
      try {
        return this.evaluateCondition(condition, context);
      } catch {
        return false; // 条件评估抛错：视为不匹配
      }
    });

    // 组合方式
    switch (combinator) {
      case 'all':
        return results.every((r) => r); // AND：所有条件满足
      case 'any':
        return results.some((r) => r);  // OR：任一条件满足
      case 'none':
        return results.every((r) => !r); // NAND：所有条件不满足
      default:
        return results.every((r) => r); // 未知组合方式：回退 AND
    }
  }

  /**
   * 评估单条条件
   *
   * @param condition - 条件定义
   * @param context - 评估上下文
   * @returns 条件是否匹配
   */
  private evaluateCondition(condition: FlagCondition, context: FlagContext): boolean {
    switch (condition.type) {
      case 'environment':
        // 环境名称匹配：上下文 environment 在 values 列表中
        return !!context.environment && condition.values.includes(context.environment);

      case 'attribute':
        return this.evaluateAttributeCondition(condition, context);

      case 'percent':
        return this.evaluatePercentCondition(condition, context);

      case 'custom':
        // 自定义谓词：抛错由 evaluateRule 捕获视为不匹配
        return condition.predicate(context);

      default:
        return false; // 未知条件类型：不匹配
    }
  }

  /**
   * 评估属性条件（eq/neq/in/gt/lt 操作符）
   */
  private evaluateAttributeCondition(
    condition: Extract<FlagCondition, { type: 'attribute' }>,
    context: FlagContext
  ): boolean {
    const attrValue = context.attributes?.[condition.key];
    if (attrValue === undefined) return false; // 属性不存在：不匹配

    const { operator, value } = condition;

    switch (operator) {
      case 'eq':
        return attrValue === value;
      case 'neq':
        return attrValue !== value;
      case 'in':
        return Array.isArray(value) && value.includes(attrValue as string | number | boolean);
      case 'gt':
        return typeof attrValue === 'number' && typeof value === 'number' && attrValue > value;
      case 'lt':
        return typeof attrValue === 'number' && typeof value === 'number' && attrValue < value;
      default:
        return false; // 未知操作符：不匹配
    }
  }

  /**
   * 评估百分比灰度条件
   *
   * 哈希源：hashKey 指定时用 `${hashKey}:${userId}`，否则用 userId；
   * userId 不存在时用随机哈希（每次评估可能不同——无稳定分组语义）。
   *
   * @param condition - 百分比条件（percentage 0-100）
   * @param context - 评估上下文
   * @returns 是否落入灰度区间
   */
  private evaluatePercentCondition(
    condition: Extract<FlagCondition, { type: 'percent' }>,
    context: FlagContext
  ): boolean {
    const percentage = Math.max(0, Math.min(100, condition.percentage)); // 钳制 [0, 100]
    if (percentage === 0) return false;  // 0%：恒不匹配
    if (percentage === 100) return true; // 100%：恒匹配

    // 哈希源构造
    let hashInput: string;
    if (context.userId) {
      hashInput = condition.hashKey ? `${condition.hashKey}:${context.userId}` : context.userId;
    } else {
      // 无 userId：随机哈希（每次评估可能不同——无稳定分组）
      hashInput = `random:${Math.random().toString(36).slice(2)}`;
    }

    // 哈希 → [0, 100) → 与 percentage 比较
    const hashValue = this.config.hashFn(hashInput);
    return hashValue < percentage;
  }

  /**
   * 构造评估缓存键（key + 上下文序列化哈希）
   *
   * 上下文含 userId/attributes/environment 变化时缓存键不同（缓存失效）。
   * 序列化失败（循环引用等）：退化为不缓存（返回唯一键，缓存永不命中）。
   */
  private buildCacheKey(key: string, context: FlagContext): string {
    try {
      const contextStr = JSON.stringify(context);
      return `${key}:${contextStr}`;
    } catch {
      // 序列化失败：唯一键（缓存永不命中，等效不缓存）
      return `${key}:${Date.now()}:${Math.random()}`;
    }
  }

  /**
   * 清除单开关缓存（定义变更/移除时调用）
   */
  private invalidateFlagCache(key: string): void {
    // 清除该开关所有上下文的缓存条目（键前缀匹配）
    const prefix = `${key}:`;
    const keysToDelete: string[] = [];
    this.cache.forEach((_value, cacheKey) => {
      if (cacheKey.startsWith(prefix)) {
        keysToDelete.push(cacheKey);
      }
    });
    keysToDelete.forEach((k) => this.cache.delete(k));
  }
}

/**
 * 创建功能开关中心
 *
 * @param config - 开关中心配置
 * @returns FeatureFlagCenter 实例
 *
 * @example
 * ```typescript
 * const flags = createFeatureFlagCenter({ flags: [...] });
 * ```
 */
export function createFeatureFlagCenter(config: FeatureFlagConfig = {}): FeatureFlagCenter {
  return new FeatureFlagCenter(config);
}