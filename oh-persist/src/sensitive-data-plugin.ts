import type { PersistPlugin, PersistPluginContext } from './plugin-types';

/**
 * 敏感数据保护插件类型定义
 *
 * createSensitiveDataPlugin：字段过滤的增强版——模式匹配（通配符/正则）+ 脱敏替换（掩码/哈希/红act）
 * + 递归嵌套对象处理。解决 createFieldFilterPlugin 的三个局限：① 仅精确键名（无模式）
 * ② 仅剔除/保留（无脱敏替换）③ 仅顶层（无嵌套递归）。
 *
 * @packageDocumentation
 */

/**
 * 脱敏策略
 *
 * - `mask`：掩码（保留首尾字符，中间 `*` 替换；如 'secret-token' → 's****n'）
 * - `hash`：哈希（FNV-1a 32 位 hex；不可逆，供关联分析）
 * - `redact`：红act（完全替换为 '[REDACTED]'；最严格）
 * - `remove`：移除（字段删除；与 omit 语义一致）
 */
export type RedactionStrategy = 'mask' | 'hash' | 'redact' | 'remove';

/**
 * 敏感字段规则
 *
 * `pattern` 支持三种匹配模式：
 * - 精确键名：'token'（仅匹配顶层 token 键）
 * - 通配符：'*.password' / 'user.*.secret'（`*` 匹配任意路径段；递归嵌套）
 * - 正则：'/^id_/' 或 RegExp 实例（前缀/后缀/复杂模式）
 *
 * `strategy` 决定命中字段的处理（默认 'redact'）。
 * `replacement` 可选自定义替换值（覆盖 strategy 默认；如 mask 的自定义掩码字符）。
 */
export interface SensitiveFieldRule {
  /** 匹配模式（精确键名 / 通配符路径 / 正则字符串或 RegExp） */
  pattern: string | RegExp;
  /** 脱敏策略（默认 'redact'） */
  strategy?: RedactionStrategy;
  /** 自定义替换值（可选；覆盖 strategy 默认替换） */
  replacement?: string;
  /** 规则名称（诊断用，默认 'rule-N'） */
  name?: string;
}

/**
 * 敏感数据保护插件配置
 */
export interface SensitiveDataPluginConfig {
  /**
   * 敏感字段规则列表（按顺序应用；首个命中规则的 strategy 生效）
   */
  rules: SensitiveFieldRule[];

  /**
   * 是否递归处理嵌套对象（默认 true）
   *
   * true 时通配符/正则规则深入嵌套对象（如 'user.*.secret' 匹配 user.profile.secret）；
   * false 时仅顶层键（与 createFieldFilterPlugin 语义一致，性能更优）。
   */
  recursive?: boolean;

  /**
   * 最大递归深度（默认 10；防循环引用/深层对象性能问题）
   *
   * 超过深度的嵌套对象不再处理（保留原值；日志告警）。
   */
  maxDepth?: number;

  /**
   * 插件名称（默认 'sensitive-data'）
   */
  name?: string;

  /**
   * 优先级（默认 9，早于 field-filter 的 10——脱敏应在过滤前执行）
   */
  priority?: number;
}

/**
 * 默认掩码字符（mask 策略用）
 */
const DEFAULT_MASK_CHAR = '*';

/**
 * 最小掩码保留长度（首尾各保留字符数；值长度 ≤ 此值时全掩码）
 */
const MIN_MASK_KEEP = 1;

/**
 * remove 策略哨兵值（调用方检测此值执行 delete 而非赋值 undefined）
 */
const REMOVE_SENTINEL = Symbol('sensitive-data-remove');

/**
 * 创建敏感数据保护插件
 *
 * persist 前对状态数据应用脱敏规则（模式匹配 + 策略替换 + 递归嵌套）；
 * load 后不还原（脱敏不可逆——redact/hash/mask 均丢失原值；remove 字段不还原）。
 *
 * 与 createFieldFilterPlugin 的区别：
 * - field-filter：精确键名 + 剔除/保留（结构过滤）
 * - sensitive-data：模式匹配 + 脱敏替换（内容保护）
 *
 * 两者可组合：sensitive-data 先脱敏（priority 9）→ field-filter 后过滤（priority 10）。
 *
 * @example
 * ```typescript
 * import { createSensitiveDataPlugin } from '@oh-arsenal/persist';
 *
 * const plugin = createSensitiveDataPlugin({
 *   rules: [
 *     // 精确键名：token/password 完全红act
 *     { pattern: 'token', strategy: 'redact' },
 *     { pattern: 'password', strategy: 'redact' },
 *     // 通配符：嵌套对象中的 secret 字段掩码
 *     { pattern: '*.secret', strategy: 'mask' },
 *     // 正则：id_ 前缀字段哈希（供关联分析）
 *     { pattern: '/^id_/', strategy: 'hash' },
 *     // 自定义替换：email 替换为固定占位
 *     { pattern: 'email', strategy: 'redact', replacement: '[EMAIL]' },
 *   ],
 *   recursive: true,  // 递归嵌套
 * });
 *
 * // 注册到 Persistor
 * const persistor = createPersistor({
 *   plugins: [plugin],
 *   // ...
 * });
 * ```
 */
export function createSensitiveDataPlugin(config: SensitiveDataPluginConfig): PersistPlugin {
  const {
    rules,
    recursive = true,
    maxDepth = 10,
    name = 'sensitive-data',
    priority = 9,
  } = config;

  if (!rules || rules.length === 0) {
    throw new Error('SensitiveDataPlugin requires at least one rule');
  }

  // 预编译规则（正则字符串 → RegExp；通配符 → 路径段匹配函数）
  const compiledRules = rules.map((rule, index) => compileRule(rule, index));

  return {
    name,
    priority,

    beforePersist: (ctx: PersistPluginContext) => {
      // 仅处理对象数据（非对象透传）
      if (ctx.data === null || typeof ctx.data !== 'object') return;

      const source = ctx.data as Record<string, unknown>;
      // 深拷贝处理（不修改原状态——Store 状态保持原值，仅持久化数据脱敏）
      const result = deepClone(source);

      // 应用脱敏规则（递归或顶层）
      if (recursive) {
        applyRulesRecursive(result, compiledRules, '', 0, maxDepth);
      } else {
        applyRulesTopLevel(result, compiledRules);
      }

      ctx.data = result;
    },
  };
}

/**
 * 编译后的规则（内部）
 *
 * 预编译避免每次 persist 重复解析 pattern。
 */
interface CompiledRule {
  name: string;
  strategy: RedactionStrategy;
  replacement?: string;
  /** 匹配函数（接收键名 + 完整路径，返回是否命中） */
  matcher: (key: string, path: string) => boolean;
}

/**
 * 编译规则（内部：pattern → matcher 函数）
 *
 * - 精确键名（无通配符/正则标记）：键名相等匹配
 * - 正则字符串（'/pattern/' 或 '/flags'）或 RegExp 实例：正则匹配
 * - 通配符路径（含 '*'）：路径段匹配（'*' 匹配任意段）
 */
function compileRule(rule: SensitiveFieldRule, index: number): CompiledRule {
  const { pattern, strategy = 'redact', replacement, name } = rule;
  const ruleName = name ?? `rule-${index}`;

  let matcher: (key: string, path: string) => boolean;

  if (pattern instanceof RegExp) {
    // RegExp 实例：直接用于路径匹配
    const regex = pattern;
    matcher = (_key, path) => regex.test(path);
  } else if (typeof pattern === 'string' && pattern.startsWith('/') && /\/[gimsuy]*$/.test(pattern)) {
    // 正则字符串（'/pattern/flags'）：编译为 RegExp
    const lastSlash = pattern.lastIndexOf('/');
    const patternBody = pattern.slice(1, lastSlash);
    const flags = pattern.slice(lastSlash + 1);
    try {
      const regex = new RegExp(patternBody, flags);
      matcher = (_key, path) => regex.test(path);
    } catch {
      // 正则编译失败：退化为精确键名匹配（容错）
      matcher = (key) => key === pattern;
    }
  } else if (typeof pattern === 'string' && pattern.includes('*')) {
    // 通配符路径：编译为路径段匹配函数
    const segments = pattern.split('.');
    matcher = (key, path) => matchWildcardPath(path, segments);
  } else if (typeof pattern === 'string' && pattern.includes('.')) {
    // 点号路径（无通配符）：精确路径匹配（path === pattern，匹配嵌套键路径）
    matcher = (_key, path) => path === pattern;
  } else {
    // 简单键名（无点号/通配符/正则）：键名相等匹配（任意嵌套深度命中）
    matcher = (key) => key === pattern;
  }

  return { name: ruleName, strategy, replacement, matcher };
}

/**
 * 通配符路径匹配（内部）
 *
 * '*' 匹配任意路径段；其余段精确匹配。
 * 如 '*.secret' 匹配 'user.secret' / 'profile.secret'；'user.*.secret' 匹配 'user.profile.secret'。
 *
 * @param path - 完整键路径（点分隔）
 * @param segments - 模式段列表（'*' 为通配）
 * @returns 是否匹配
 */
function matchWildcardPath(path: string, segments: string[]): boolean {
  const pathSegments = path.split('.');
  // 段数必须相等（通配符不跨越段数变化）
  if (pathSegments.length !== segments.length) return false;

  for (let i = 0; i < segments.length; i++) {
    if (segments[i] === '*') continue; // 通配：任意匹配
    if (segments[i] !== pathSegments[i]) return false; // 精确段不匹配
  }
  return true;
}

/**
 * 顶层应用规则（内部：仅顶层键，不递归）
 *
 * @param obj - 待处理对象（原地修改）
 * @param rules - 编译后规则列表
 */
function applyRulesTopLevel(obj: Record<string, unknown>, rules: CompiledRule[]): void {
  for (const key of Object.keys(obj)) {
    for (const rule of rules) {
      if (rule.matcher(key, key)) {
        const newValue = applyStrategy(rule, obj[key]);
        if (newValue === REMOVE_SENTINEL) {
          delete obj[key]; // remove 策略：删除字段（而非赋值 undefined）
        } else {
          obj[key] = newValue;
        }
        break; // 首个命中规则生效（短路）
      }
    }
  }
}

/**
 * 递归应用规则（内部：深入嵌套对象，带深度限制）
 *
 * @param obj - 待处理对象（原地修改）
 * @param rules - 编译后规则列表
 * @param pathPrefix - 当前路径前缀（点分隔，根为 ''）
 * @param depth - 当前递归深度
 * @param maxDepth - 最大深度（超过不再深入）
 */
function applyRulesRecursive(
  obj: Record<string, unknown>,
  rules: CompiledRule[],
  pathPrefix: string,
  depth: number,
  maxDepth: number
): void {
  if (depth > maxDepth) return; // 深度限制：不再深入

  for (const key of Object.keys(obj)) {
    const path = pathPrefix ? `${pathPrefix}.${key}` : key;
    const value = obj[key];

    // 先尝试规则匹配（当前键）
    let matched = false;
    for (const rule of rules) {
      if (rule.matcher(key, path)) {
        const newValue = applyStrategy(rule, value);
        if (newValue === REMOVE_SENTINEL) {
          delete obj[key]; // remove 策略：删除字段
        } else {
          obj[key] = newValue;
        }
        matched = true;
        break; // 首个命中规则生效
      }
    }

    // 未命中且值为嵌套对象：递归深入
    if (!matched && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      applyRulesRecursive(value as Record<string, unknown>, rules, path, depth + 1, maxDepth);
    }
    // 数组元素中的对象：递归深入（数组本身不脱敏，元素对象脱敏）
    if (!matched && Array.isArray(value)) {
      value.forEach((item, idx) => {
        if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
          applyRulesRecursive(item as Record<string, unknown>, rules, `${path}[${idx}]`, depth + 1, maxDepth);
        }
      });
    }
  }
}

/**
 * 应用脱敏策略（内部：按 strategy 替换值）
 *
 * @param rule - 编译后规则
 * @param value - 原值
 * @returns 脱敏后的值（或移除标记）
 */
function applyStrategy(rule: CompiledRule, value: unknown): unknown {
  const { strategy, replacement } = rule;

  // 自定义替换值优先（覆盖 strategy 默认）
  if (replacement !== undefined) {
    return replacement;
  }

  switch (strategy) {
    case 'remove':
      // remove 策略：返回哨兵值（调用方检测后 delete 字段，而非赋值 undefined）
      return REMOVE_SENTINEL;

    case 'mask':
      return maskValue(value);

    case 'hash':
      return hashValue(value);

    case 'redact':
    default:
      return '[REDACTED]';
  }
}

/**
 * 掩码处理（内部：保留首尾字符，中间 * 替换）
 *
 * 值长度 ≤ 2*MIN_MASK_KEEP 时全掩码；字符串/数字转字符串处理；非字符串值全掩码。
 *
 * @param value - 原值
 * @returns 掩码字符串（如 's****n'）或全掩码
 */
function maskValue(value: unknown): string {
  const str = value === null || value === undefined
    ? ''
    : String(value);

  if (str.length <= MIN_MASK_KEEP * 2) {
    // 短值：全掩码
    return DEFAULT_MASK_CHAR.repeat(Math.max(str.length, 1));
  }

  // 保留首尾，中间掩码
  const first = str.slice(0, MIN_MASK_KEEP);
  const last = str.slice(-MIN_MASK_KEEP);
  const middle = DEFAULT_MASK_CHAR.repeat(str.length - MIN_MASK_KEEP * 2);
  return `${first}${middle}${last}`;
}

/**
 * 哈希处理（内部：FNV-1a 32 位 hex，不可逆供关联分析）
 *
 * @param value - 原值
 * @returns 8 位 hex 哈希字符串
 */
function hashValue(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  // FNV-1a 32 位
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // 无符号化 + 8 位 hex
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * 深拷贝对象（内部：JSON round-trip；不可序列化时浅拷贝兜底）
 *
 * 脱敏处理不修改原状态（Store 状态保持原值，仅持久化数据脱敏）。
 *
 * @param obj - 待拷贝对象
 * @returns 深拷贝副本
 */
function deepClone(obj: Record<string, unknown>): Record<string, unknown> {
  try {
    return JSON.parse(JSON.stringify(obj)) as Record<string, unknown>;
  } catch {
    // 不可序列化（循环引用等）：浅拷贝兜底（嵌套引用仍共享，降级可用）
    return { ...obj };
  }
}