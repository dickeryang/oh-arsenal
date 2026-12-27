/**
 * OH-Arsenal 功能开关类型定义
 *
 * 功能开关（Feature Flag）管理：开关定义 + 规则评估 + 百分比灰度 + 条件组合。
 * 与 ConfigCenter 协同：开关值可存储于配置中心（远程下发），本地规则引擎评估。
 *
 * @packageDocumentation
 */

/**
 * 开关评估上下文（规则评估输入）
 *
 * 提供环境/用户/自定义属性供规则匹配；FeatureFlag 按上下文评估开关状态。
 */
export interface FlagContext {
  /** 当前环境（如 'production'/'development'；与环境感知开关联动） */
  environment?: string;
  /** 用户标识（百分比灰度哈希源；不传时用随机哈希——每次评估可能不同） */
  userId?: string;
  /** 用户属性（规则条件匹配用，如 { tenant: 'acme', role: 'admin' }） */
  attributes?: Record<string, string | number | boolean>;
  /** 自定义扩展属性（规则引擎可扩展读取） */
  [key: string]: unknown;
}

/**
 * 开关规则条件（单条匹配条件）
 *
 * 条件类型：
 * - `environment`：环境名称匹配（精确或 in 列表）
 * - `attribute`：上下文属性匹配（键 + 操作符 + 值）
 * - `percent`：百分比灰度（userId 哈希取模，0-100）
 * - `custom`：自定义谓词函数（高级场景；抛错视为不匹配）
 */
export type FlagCondition =
  | { type: 'environment'; values: string[] }
  | { type: 'attribute'; key: string; operator: 'eq' | 'neq' | 'in' | 'gt' | 'lt'; value: string | number | boolean | Array<string | number | boolean> }
  | { type: 'percent'; percentage: number; hashKey?: string }
  | { type: 'custom'; predicate: (context: FlagContext) => boolean };

/**
 * 开关规则（条件组合）
 *
 * 规则内条件按 `combinator` 组合：
 * - `all`：所有条件满足（AND，默认）
 * - `any`：任一条件满足（OR）
 * - `none`：所有条件不满足（NAND——全部不匹配才启用）
 *
 * 规则无条件时恒匹配（用于纯百分比或纯自定义开关）。
 * 规则匹配时 `value` 生效（不指定时用开关 defaultValue——纯标记规则）。
 */
export interface FlagRule {
  /** 条件列表（空数组时恒匹配） */
  conditions: FlagCondition[];
  /** 条件组合方式（默认 'all'） */
  combinator?: 'all' | 'any' | 'none';
  /** 匹配时生效的值（不指定时用开关 defaultValue） */
  value?: boolean;
  /** 规则名称（诊断用，默认 'rule-N'） */
  name?: string;
}

/**
 * 开关定义
 *
 * 单个功能开关的完整定义：默认值 + 规则列表 + 元数据。
 *
 * 评估顺序：规则列表按注册顺序评估，首个匹配规则的 `value` 生效；
 * 无规则匹配时用 `defaultValue`。
 *
 * @example
 * ```typescript
 * // 百分比灰度开关：20% 用户启用新功能
 * {
 *   key: 'new-dashboard',
 *   defaultValue: false,
 *   rules: [
 *     { conditions: [{ type: 'percent', percentage: 20 }] },
 *   ],
 * }
 *
 * // 环境隔离开关：仅 production 启用
 * {
 *   key: 'telemetry',
 *   defaultValue: false,
 *   rules: [
 *     { conditions: [{ type: 'environment', values: ['production'] }], value: true },
 *   ],
 * }
 * ```
 */
export interface FeatureFlagDefinition {
  /** 开关唯一标识 */
  key: string;
  /** 默认值（无规则匹配时生效） */
  defaultValue: boolean;
  /** 规则列表（按顺序评估，首个匹配生效；可选） */
  rules?: FlagRule[];
  /** 描述（文档/诊断用，可选） */
  description?: string;
  /** 是否启用（默认 true；禁用时 isEnabled 恒返回 defaultValue） */
  enabled?: boolean;
  /** 标签（分类/过滤用，可选，如 ['beta', 'internal']） */
  tags?: string[];
}

/**
 * 开关评估结果
 */
export interface FlagEvaluation {
  /** 开关 key */
  key: string;
  /** 评估结果（true/false） */
  value: boolean;
  /** 匹配的规则名称（无规则匹配时为 undefined——defaultValue 生效） */
  matchedRule?: string;
  /** 评估耗时（毫秒，微秒级开销通常 0） */
  duration: number;
  /** 评估时间戳 */
  timestamp: number;
}

/**
 * 功能开关中心配置
 */
export interface FeatureFlagConfig {
  /**
   * 开关定义列表（初始注册；也可后续 defineFlag 动态注册）
   */
  flags?: FeatureFlagDefinition[];

  /**
   * 默认上下文（评估时未传 context 时使用；如固定 environment）
   */
  defaultContext?: FlagContext;

  /**
   * 是否启用评估缓存（默认 false）
   *
   * 启用后同 context 同开关的评估结果缓存（TTL 内）；context 含 userId/attributes 变化时缓存失效。
   * 典型：高频 isEnabled 调用 + 低频上下文变化场景。
   */
  enableCache?: boolean;

  /**
   * 缓存 TTL（毫秒，默认 60000；仅 enableCache=true 生效）
   */
  cacheTtl?: number;

  /**
   * 自定义哈希函数（百分比灰度用；默认 FNV-1a 变体）
   *
   * 替换为一致性哈希（如 murmurhash）可保证跨实例灰度分组一致。
   */
  hashFn?: (input: string) => number;
}

/**
 * 功能开关统计信息
 */
export interface FeatureFlagStats {
  /** 已注册开关数量 */
  flagCount: number;
  /** 评估累计次数 */
  evaluationCount: number;
  /** 缓存命中次数（enableCache 时） */
  cacheHitCount: number;
  /** 启用中的开关数量（enabled=true） */
  enabledFlagCount: number;
}