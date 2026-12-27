/**
 * OH-Arsenal 安全审计类型定义
 *
 * SecurityAuditor：操作审计日志 + 权限检查 + 审计事件订阅 + 合规报告。
 * 记录关键安全操作（登录/权限变更/数据访问/配置修改）供合规审计与事后追溯；
 * 权限检查（RBAC/ABAC 模式）拦截越权操作；审计事件实时订阅供告警。
 *
 * @packageDocumentation
 */

/**
 * 审计操作类型
 *
 * 预置常见安全操作类型；应用可扩展自定义类型（字符串联合开放）。
 */
export type AuditActionType =
  | 'login'           // 登录
  | 'logout'          // 登出
  | 'permission:change'  // 权限变更
  | 'permission:check'   // 权限检查（含拒绝）
  | 'data:access'    // 数据访问（敏感数据读取）
  | 'data:modify'    // 数据修改
  | 'data:delete'    // 数据删除
  | 'config:change'  // 配置修改
  | 'experiment:change' // A/B 实验变更
  | 'flag:change'    // 功能开关变更
  | 'system:error'   // 系统错误（安全相关）
  | (string & Record<never, never>); // 开放扩展

/**
 * 审计操作结果
 *
 * - `success`：操作成功
 * - `denied`：权限拒绝（越权拦截）
 * - `failure`：操作失败（非权限原因，如系统错误）
 */
export type AuditOutcome = 'success' | 'denied' | 'failure';

/**
 * 审计记录（单次操作审计条目）
 *
 * 完整记录操作上下文：谁（actor）何时（timestamp）对什么（resource）做了什么（action）结果如何（outcome）。
 * 敏感字段（如密码/token）应已在操作前脱敏（与 sensitive-data-plugin 协同）。
 */
export interface AuditRecord {
  /** 记录唯一标识 */
  id: string;
  /** 操作类型 */
  action: AuditActionType;
  /** 操作结果 */
  outcome: AuditOutcome;
  /** 操作者标识（用户 ID/服务标识/会话标识） */
  actor: string;
  /** 操作目标资源（如 'user:123' / 'config:apiUrl' / 'experiment:checkout'） */
  resource?: string;
  /** 操作详情（脱敏后的参数/上下文；如 { role: 'admin', changed: ['permission'] }） */
  details?: Record<string, unknown>;
  /** 操作者 IP/设备标识（可选，合规追踪用） */
  origin?: string;
  /** 会话标识（可选，关联同一会话操作链） */
  sessionId?: string;
  /** 拒绝原因（outcome=denied 时有值；如 'insufficient-role:requires-admin'） */
  denyReason?: string;
  /** 错误信息（outcome=failure 时有值） */
  error?: string;
  /** 操作时间戳 */
  timestamp: number;
  /** 操作耗时（毫秒，可选） */
  duration?: number;
}

/**
 * 权限检查上下文（RBAC/ABAC 模式）
 *
 * `checkPermission` 接收此上下文判定是否放行；
 * actor 必填，resource/action/attributes 供权限策略匹配。
 */
export interface PermissionContext {
  /** 操作者标识（必填） */
  actor: string;
  /** 操作类型（如 'permission:change'） */
  action?: AuditActionType;
  /** 目标资源（如 'user:123'） */
  resource?: string;
  /** 操作者属性（ABAC 模式：{ role: 'admin', department: 'eng', clearance: 3 }） */
  attributes?: Record<string, string | number | boolean>;
  /** 会话标识（可选） */
  sessionId?: string;
  /** IP/设备标识（可选） */
  origin?: string;
}

/**
 * 权限检查结果
 */
export interface PermissionCheckResult {
  /** 是否放行 */
  allowed: boolean;
  /** 操作者 */
  actor: string;
  /** 操作类型 */
  action?: AuditActionType;
  /** 目标资源 */
  resource?: string;
  /** 拒绝原因（allowed=false 时有值） */
  denyReason?: string;
  /** 匹配的策略名称（诊断用；多策略时首个匹配） */
  matchedPolicy?: string;
  /** 检查时间戳 */
  timestamp: number;
}

/**
 * 权限策略（RBAC/ABAC 规则）
 *
 * 策略定义「谁（actor 条件）能对什么（resource/action 条件）做什么（allow/deny）」。
 *
 * - RBAC 模式：基于角色（attributes.role === 'admin' → allow）
 * - ABAC 模式：基于属性组合（attributes.department === 'eng' && attributes.clearance >= 3 → allow）
 *
 * 策略按注册顺序评估，首个匹配的策略决定 allow/deny；无匹配策略时默认 deny（安全侧）。
 *
 * @example
 * ```typescript
 * // RBAC：admin 可改权限
 * { name: 'admin-permission', condition: (ctx) => ctx.attributes?.role === 'admin', action: 'permission:change', effect: 'allow' }
 * // RBAC：普通用户可登录
 * { name: 'user-login', condition: () => true, action: 'login', effect: 'allow' }
 * // 默认拒绝（无 condition 的兜底策略放最后）
 * { name: 'default-deny', effect: 'deny' }
 * ```
 */
export interface PermissionPolicy {
  /** 策略名称（唯一标识，重复注册覆盖） */
  name: string;
  /** 条件谓词（接收权限上下文，返回是否匹配此策略；不传恒匹配——兜底策略用） */
  condition?: (ctx: PermissionContext) => boolean;
  /** 适用操作类型（不传适用所有操作） */
  action?: AuditActionType | AuditActionType[];
  /** 适用资源模式（字符串前缀/通配符/RegExp；不传适用所有资源） */
  resource?: string | RegExp;
  /** 策略效果：allow（放行）/ deny（拒绝） */
  effect: 'allow' | 'deny';
  /** 优先级（数值越小越先评估，默认 0；同优先级保持注册顺序） */
  priority?: number;
  /** 是否启用（默认 true） */
  enabled?: boolean;
  /** 策略描述（诊断用，可选） */
  description?: string;
}

/**
 * 审计事件（实时订阅用）
 *
 * 每次 record/check 操作触发；供告警/实时仪表盘消费。
 */
export interface AuditEvent {
  /** 事件类型：'record'（审计记录）/ 'permission-check'（权限检查）/ 'policy-change'（策略变更） */
  type: 'record' | 'permission-check' | 'policy-change';
  /** 关联记录/结果 */
  record?: AuditRecord;
  /** 权限检查结果（type=permission-check 时有值） */
  check?: PermissionCheckResult;
  /** 策略变更详情（type=policy-change 时有值） */
  policyChange?: { policy: string; effect: 'added' | 'removed' | 'updated' };
  /** 事件时间戳 */
  timestamp: number;
}

/**
 * 合规报告（时间段审计汇总）
 *
 * 按操作类型/结果/操作者聚合统计，供合规审查（「某时段谁做了什么」「拒绝率是否异常」）。
 */
export interface ComplianceReport {
  /** 报告起始时间 */
  from: number;
  /** 报告结束时间 */
  to: number;
  /** 总审计记录数 */
  totalRecords: number;
  /** 按操作类型聚合（{ login: 50, 'permission:change': 3, ... }） */
  byAction: Record<string, number>;
  /** 按结果聚合（{ success: 45, denied: 5, failure: 3 }） */
  byOutcome: Record<string, number>;
  /** 按操作者聚合（top N 活跃操作者；{ 'user-123': 20, 'user-456': 15, ... }） */
  byActor: Record<string, number>;
  /** 拒绝记录列表（outcome=denied；合规重点审查） */
  deniedRecords: AuditRecord[];
  /** 失败记录列表（outcome=failure；系统异常审查） */
  failedRecords: AuditRecord[];
  /** 拒绝率（denied / totalRecords；异常升高的告警指标） */
  denyRate: number;
  /** 失败率（failure / totalRecords） */
  failureRate: number;
  /** 最活跃操作类型（byAction 最大值键） */
  topAction?: string;
  /** 报告生成时间 */
  generatedAt: number;
}

/**
 * SecurityAuditor 配置
 */
export interface SecurityAuditorConfig {
  /**
   * 是否启用审计记录（默认 true；禁用时权限检查仍可用但 record 透传不记录）
   */
  enabled?: boolean;

  /**
   * 审计记录环形缓冲上限（默认 1000；超限丢弃最旧）
   *
   * 内存敏感场景调小或定期 export 后 clear；合规需长期保留时接外部存储（onRecord 回调导出）。
   */
  maxRecords?: number;

  /**
   * 默认拒绝策略（无匹配策略时的兜底；默认 true = 安全侧拒绝）
   *
   * true：无策略匹配 → deny（安全侧，防越权扩散）；
   * false：无策略匹配 → allow（宽松模式，仅显式 deny 拦截）。
   * 生产环境推荐 true + 显式 default-deny 策略。
 */
  defaultDeny?: boolean;

  /**
   * 初始权限策略列表（也可后续 addPolicy 动态注册）
   */
  policies?: PermissionPolicy[];

  /**
   * 审计记录回调（每次 record 触发；导出外部存储/实时告警用）
   */
  onRecord?: (record: AuditRecord) => void;

  /**
   * 权限检查结果回调（每次 checkPermission 触发；告警用）
   */
  onPermissionCheck?: (result: PermissionCheckResult) => void;

  /**
   * 审计事件订阅回调（record/permission-check/policy-change 统一事件流）
   */
  onEvent?: (event: AuditEvent) => void;

  /**
   * 敏感字段键名列表（details 中这些键的值自动脱敏为 '[REDACTED]'）
   *
   * 默认 ['password', 'token', 'secret', 'credential']；可扩展。
   * 与 oh-persist sensitive-data-plugin 协同：审计记录 details 脱敏防敏感数据入审计日志。
   */
  sensitiveKeys?: string[];

  /**
   * 是否记录权限检查（默认 true；false 时 checkPermission 仍执行但不产生 permission-check 事件）
   */
  recordPermissionChecks?: boolean;
}

/**
 * SecurityAuditor 统计信息
 */
export interface SecurityAuditorStats {
  /** 是否启用 */
  enabled: boolean;
  /** 审计记录数（环形缓冲当前数量） */
  recordCount: number;
  /** 累计记录数（含被环形缓冲丢弃的） */
  totalRecordCount: number;
  /** 累计权限检查数 */
  permissionCheckCount: number;
  /** 累计拒绝数（权限检查 denied + 审计 denied） */
  deniedCount: number;
  /** 已注册策略数 */
  policyCount: number;
  /** 启用的策略数 */
  enabledPolicyCount: number;
}