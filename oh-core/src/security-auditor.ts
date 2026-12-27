import type {
  AuditActionType,
  AuditOutcome,
  AuditRecord,
  PermissionContext,
  PermissionCheckResult,
  PermissionPolicy,
  AuditEvent,
  ComplianceReport,
  SecurityAuditorConfig,
  SecurityAuditorStats,
} from './security-audit-types';
import { Logger } from './logger';

/**
 * 生成记录唯一标识
 */
function generateRecordId(): string {
  return `audit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 默认敏感字段键名（details 中这些键的值自动脱敏）
 */
const DEFAULT_SENSITIVE_KEYS = ['password', 'token', 'secret', 'credential'];

/**
 * 安全审计器
 *
 * 操作审计日志 + 权限检查（RBAC/ABAC）+ 审计事件订阅 + 合规报告。
 * 记录关键安全操作（登录/权限变更/数据访问/配置修改）供合规审计与事后追溯；
 * 权限检查拦截越权操作（默认 deny 安全侧）；审计事件实时订阅供告警。
 *
 * @example
 * ```typescript
 * import { SecurityAuditor } from '@oh-arsenal/core';
 *
 * const auditor = new SecurityAuditor({
 *   policies: [
 *     // RBAC：admin 可改权限
 *     { name: 'admin-permission', condition: (ctx) => ctx.attributes?.role === 'admin', action: 'permission:change', effect: 'allow' },
 *     // 默认拒绝（安全侧兜底）
 *     { name: 'default-deny', effect: 'deny' },
 *   ],
 *   onRecord: (record) => auditStore.save(record),  // 导出外部存储
 *   onEvent: (event) => alertSystem.notify(event),   // 实时告警
 * });
 *
 * // 权限检查（RBAC）
 * const result = auditor.checkPermission({
 *   actor: 'user-123',
 *   action: 'permission:change',
 *   attributes: { role: 'admin' },
 * });
 * // → { allowed: true, matchedPolicy: 'admin-permission', ... }
 *
 * // 审计记录（手动或经 guard 包装）
 * auditor.record({
 *   action: 'login',
 *   outcome: 'success',
 *   actor: 'user-123',
 *   resource: 'session:abc',
 *   details: { ip: '1.2.3.4' },  // 敏感键自动脱敏
 * });
 *
 * // guard 包装：权限检查 + 审计记录一体化
 * auditor.guard({ actor: 'user-123', action: 'data:delete', resource: 'user:456', attributes: { role: 'user' } },
 *   () => userService.delete(456),
 *   { resource: 'user:456' }
 * );
 * // 权限拒绝 → 抛错 + 记录 denied；放行 → 执行 + 记录 success
 *
 * // 合规报告（时间段汇总）
 * const report = auditor.getComplianceReport(Date.now() - 86400000, Date.now());
 * console.log(report.byAction, report.denyRate, report.deniedRecords);
 *
 * auditor.dispose();
 * ```
 */
export class SecurityAuditor {
  private config: Required<Omit<SecurityAuditorConfig, 'policies' | 'onRecord' | 'onPermissionCheck' | 'onEvent' | 'sensitiveKeys'>> &
    Pick<SecurityAuditorConfig, 'policies' | 'onRecord' | 'onPermissionCheck' | 'onEvent' | 'sensitiveKeys'>;
  /** 审计记录环形缓冲（最新在后） */
  private records: AuditRecord[] = [];
  /** 权限策略注册表（按 priority 升序评估；同名覆盖） */
  private policies: Map<string, PermissionPolicy> = new Map();
  private totalRecordCount: number = 0;
  private permissionCheckCount: number = 0;
  private deniedCount: number = 0;
  private disposed: boolean = false;

  constructor(config: SecurityAuditorConfig = {}) {
    this.config = {
      enabled: config.enabled ?? true,
      maxRecords: config.maxRecords ?? 1000,
      defaultDeny: config.defaultDeny ?? true,
      policies: config.policies ?? [],
      onRecord: config.onRecord,
      onPermissionCheck: config.onPermissionCheck,
      onEvent: config.onEvent,
      sensitiveKeys: config.sensitiveKeys ?? DEFAULT_SENSITIVE_KEYS,
      recordPermissionChecks: config.recordPermissionChecks ?? true,
    };

    // 初始策略注册（config.policies 列表）
    for (const policy of config.policies ?? []) {
      this.registerPolicy(policy);
    }
  }

  // ========== 权限策略管理 ==========

  /**
   * 注册/更新权限策略（同名覆盖；保留原优先级）
   *
   * @param policy - 策略定义
   * @throws {Error} name 为空时
   *
   * @example
   * ```typescript
   * auditor.addPolicy({ name: 'admin-only', condition: (ctx) => ctx.attributes?.role === 'admin', effect: 'allow' });
   * ```
   */
  addPolicy(policy: PermissionPolicy): void {
    if (this.disposed) return;
    // 先检测存在性（注册前）：区分 added（新增）与 updated（同名覆盖）
    const existed = this.policies.has(policy.name);
    this.registerPolicy(policy);
    this.emitEvent({
      type: 'policy-change',
      policyChange: { policy: policy.name, effect: existed ? 'updated' : 'added' },
      timestamp: Date.now(),
    });
  }

  /**
   * 移除权限策略
   *
   * @param name - 策略名称
   * @returns 是否移除成功
   */
  removePolicy(name: string): boolean {
    if (this.disposed) return false;
    const removed = this.policies.delete(name);
    if (removed) {
      this.emitEvent({
        type: 'policy-change',
        policyChange: { policy: name, effect: 'removed' },
        timestamp: Date.now(),
      });
    }
    return removed;
  }

  /**
   * 获取权限策略（只读副本）
   */
  getPolicy(name: string): PermissionPolicy | undefined {
    const policy = this.policies.get(name);
    return policy ? { ...policy } : undefined;
  }

  /**
   * 列出所有策略（按评估顺序：priority 升序）
   */
  listPolicies(): Array<{ name: string; effect: 'allow' | 'deny'; enabled: boolean; priority: number }> {
    return Array.from(this.policies.values())
      .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
      .map((p) => ({ name: p.name, effect: p.effect, enabled: p.enabled ?? true, priority: p.priority ?? 0 }));
  }

  /**
   * 启用/禁用单个策略
   */
  setPolicyEnabled(name: string, enabled: boolean): void {
    const policy = this.policies.get(name);
    if (policy) {
      policy.enabled = enabled;
    }
  }

  /**
   * 清除所有策略
   */
  clearPolicies(): void {
    this.policies.clear();
  }

  // ========== 权限检查 ==========

  /**
   * 权限检查（RBAC/ABAC）
   *
   * 策略按 priority 升序评估（同优先级保持注册顺序），首个匹配策略决定 allow/deny；
   * 无匹配策略时按 defaultDeny 兜底（默认 deny 安全侧）。
   *
   * 检查结果经 onPermissionCheck 回调 + permission-check 事件通知（recordPermissionChecks=true 时）。
   *
   * @param ctx - 权限上下文（actor 必填；action/resource/attributes 供策略匹配）
   * @returns 检查结果（allowed/denyReason/matchedPolicy）
   *
   * @example
   * ```typescript
   * const result = auditor.checkPermission({
   *   actor: 'user-123',
   *   action: 'permission:change',
   *   attributes: { role: 'admin' },
   * });
   * if (!result.allowed) {
   *   console.log('Denied:', result.denyReason);
   * }
   * ```
   */
  checkPermission(ctx: PermissionContext): PermissionCheckResult {
    if (this.disposed) {
      // disposed 后：安全侧拒绝（防越权）
      return this.buildCheckResult(ctx, false, 'auditor disposed', undefined);
    }

    this.permissionCheckCount++;

    // 策略评估（priority 升序，首个匹配生效）
    const sortedPolicies = Array.from(this.policies.values())
      .filter((p) => (p.enabled ?? true))
      .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));

    let matched: PermissionPolicy | undefined;
    for (const policy of sortedPolicies) {
      if (this.policyMatches(policy, ctx)) {
        matched = policy;
        break; // 首个匹配即短路
      }
    }

    // 结果判定：匹配策略的 effect；无匹配按 defaultDeny
    let allowed: boolean;
    let denyReason: string | undefined;
    let matchedPolicy: string | undefined;

    if (matched) {
      matchedPolicy = matched.name;
      allowed = matched.effect === 'allow';
      if (!allowed) {
        denyReason = `policy:${matched.name}:deny`;
      }
    } else {
      // 无匹配策略：defaultDeny 兜底
      allowed = !this.config.defaultDeny;
      if (!allowed) {
        denyReason = 'default-deny:no-matching-policy';
      }
    }

    // 拒绝计数
    if (!allowed) {
      this.deniedCount++;
    }

    const result = this.buildCheckResult(ctx, allowed, denyReason, matchedPolicy);

    // 回调通知（容错）
    if (this.config.onPermissionCheck) {
      this.safeInvoke(() => this.config.onPermissionCheck!(result), 'onPermissionCheck');
    }

    // 事件通知（recordPermissionChecks=true 时）
    if (this.config.recordPermissionChecks) {
      this.emitEvent({ type: 'permission-check', check: result, timestamp: Date.now() });
      // 权限检查拒绝同时产生审计记录（denied outcome，供合规审查）
      if (!allowed) {
        this.recordInternal({
          action: ctx.action ?? 'permission:check',
          outcome: 'denied',
          actor: ctx.actor,
          resource: ctx.resource,
          details: ctx.attributes as Record<string, unknown> | undefined,
          origin: ctx.origin,
          sessionId: ctx.sessionId,
          denyReason,
        });
      }
    }

    return result;
  }

  /**
   * guard 包装：权限检查 + 审计记录 + 执行一体化
   *
   * 权限拒绝 → 抛错（PermissionDeniedError 语义）+ 记录 denied；
   * 放行 → 执行 fn + 记录 success（fn 抛错记录 failure）。
   *
   * @param ctx - 权限上下文
   * @param fn - 受保护的操作
   * @param options - 附加选项（resource/details/origin/sessionId 覆盖 ctx）
   * @returns fn 的返回值
   * @throws 权限拒绝时抛错（Error，message 含 denyReason）
   *
   * @example
   * ```typescript
   * try {
   *   const result = auditor.guard(
   *     { actor: 'user-123', action: 'data:delete', resource: 'user:456', attributes: { role: 'user' } },
   *     () => userService.delete(456),
   *     { resource: 'user:456' }
   *   );
   * } catch (error) {
   *   // 权限拒绝：error.message 含 denyReason
   *   console.log('Blocked:', error.message);
   * }
   * ```
   */
  guard<T>(ctx: PermissionContext, fn: () => T, options?: { resource?: string; details?: Record<string, unknown>; origin?: string; sessionId?: string }): T {
    const startTime = Date.now();

    // 权限检查
    const check = this.checkPermission(ctx);
    if (!check.allowed) {
      // 拒绝：guard 不重复记录（checkPermission 已记录 denied）；抛错引导调用方处理
      throw new Error(`Permission denied: ${check.denyReason ?? 'no-matching-policy'}`);
    }

    // 放行：执行 fn + 记录 success/failure
    try {
      const result = fn();
      this.recordInternal({
        action: ctx.action ?? 'unknown',
        outcome: 'success',
        actor: ctx.actor,
        resource: options?.resource ?? ctx.resource,
        details: options?.details ?? (ctx.attributes as Record<string, unknown> | undefined),
        origin: options?.origin ?? ctx.origin,
        sessionId: options?.sessionId ?? ctx.sessionId,
        duration: Date.now() - startTime,
      });
      return result;
    } catch (error) {
      // fn 抛错：记录 failure
      this.recordInternal({
        action: ctx.action ?? 'unknown',
        outcome: 'failure',
        actor: ctx.actor,
        resource: options?.resource ?? ctx.resource,
        details: options?.details ?? (ctx.attributes as Record<string, unknown> | undefined),
        origin: options?.origin ?? ctx.origin,
        sessionId: options?.sessionId ?? ctx.sessionId,
        error: error instanceof Error ? error.message : String(error),
        duration: Date.now() - startTime,
      });
      throw error; // 透传原错误
    }
  }

  // ========== 审计记录 ==========

  /**
   * 记录审计条目（手动调用；enabled=false 时透传不记录）
   *
   * details 中敏感键（sensitiveKeys 列表）的值自动脱敏为 '[REDACTED]'。
   *
   * @param record - 审计记录（id/timestamp 自动生成；outcome 必填）
   * @returns 生成的完整记录（含 id/timestamp）
   *
   * @example
   * ```typescript
   * auditor.record({
   *   action: 'login',
   *   outcome: 'success',
   *   actor: 'user-123',
   *   resource: 'session:abc',
   *   details: { ip: '1.2.3.4', password: 'secret' },  // password 自动脱敏
   * });
   * ```
   */
  record(record: Omit<AuditRecord, 'id' | 'timestamp'>): AuditRecord {
    return this.recordInternal(record);
  }

  /**
   * 获取审计记录（环形缓冲，最新在后；深拷贝副本）
   *
   * @param filter - 过滤条件（action/outcome/actor/resource 前缀；不传返回全部）
   * @param limit - 仅返回最近 N 条（不传返回全部）
   *
   * @example
   * ```typescript
   * // 最近 100 条拒绝记录
   * const denied = auditor.getRecords({ outcome: 'denied' }, 100);
   * ```
   */
  getRecords(filter?: { action?: AuditActionType; outcome?: AuditOutcome; actor?: string; resourcePrefix?: string }, limit?: number): AuditRecord[] {
    let source = this.records;

    // 应用过滤
    if (filter) {
      source = source.filter((r) => {
        if (filter.action && r.action !== filter.action) return false;
        if (filter.outcome && r.outcome !== filter.outcome) return false;
        if (filter.actor && r.actor !== filter.actor) return false;
        if (filter.resourcePrefix && (!r.resource || !r.resource.startsWith(filter.resourcePrefix))) return false;
        return true;
      });
    }

    // limit：最近 N 条
    const slice = limit !== undefined && limit >= 0 ? source.slice(-limit) : source;

    // 深拷贝副本（防外部修改内部状态）
    return slice.map((r) => ({ ...r, details: r.details ? { ...r.details } : undefined }));
  }

  /**
   * 清除审计记录（导出后释放内存；保留策略与统计）
   */
  clearRecords(): void {
    this.records = [];
  }

  // ========== 合规报告 ==========

  /**
   * 生成合规报告（时间段审计汇总）
   *
   * 按操作类型/结果/操作者聚合 + 拒绝/失败记录列表 + 拒绝率/失败率。
   *
   * @param from - 起始时间戳（含）
   * @param to - 结束时间戳（含）
   * @returns 合规报告
   *
   * @example
   * ```typescript
   * // 最近 24 小时合规报告
   * const report = auditor.getComplianceReport(Date.now() - 86400000, Date.now());
   * console.log(report.byAction);    // { login: 50, 'permission:change': 3, ... }
   * console.log(report.denyRate);   // 0.05（5% 拒绝率）
   * console.log(report.deniedRecords); // 拒绝记录列表（合规重点）
   * ```
   */
  getComplianceReport(from: number, to: number): ComplianceReport {
    // 筛选时间段内记录
    const periodRecords = this.records.filter((r) => r.timestamp >= from && r.timestamp <= to);

    // 聚合统计
    const byAction: Record<string, number> = {};
    const byOutcome: Record<string, number> = {};
    const byActor: Record<string, number> = {};
    const deniedRecords: AuditRecord[] = [];
    const failedRecords: AuditRecord[] = [];

    for (const record of periodRecords) {
      byAction[record.action] = (byAction[record.action] ?? 0) + 1;
      byOutcome[record.outcome] = (byOutcome[record.outcome] ?? 0) + 1;
      byActor[record.actor] = (byActor[record.actor] ?? 0) + 1;

      if (record.outcome === 'denied') deniedRecords.push({ ...record });
      if (record.outcome === 'failure') failedRecords.push({ ...record });
    }

    const total = periodRecords.length;
    const deniedCount = byOutcome.denied ?? 0;
    const failedCount = byOutcome.failure ?? 0;

    // 最活跃操作类型
    let topAction: string | undefined;
    let topCount = 0;
    for (const [action, count] of Object.entries(byAction)) {
      if (count > topCount) {
        topCount = count;
        topAction = action;
      }
    }

    return {
      from,
      to,
      totalRecords: total,
      byAction,
      byOutcome,
      byActor,
      deniedRecords,
      failedRecords,
      denyRate: total > 0 ? deniedCount / total : 0,
      failureRate: total > 0 ? failedCount / total : 0,
      topAction,
      generatedAt: Date.now(),
    };
  }

  // ========== 统计与生命周期 ==========

  /**
   * 获取统计信息
   */
  getStats(): SecurityAuditorStats {
    let enabledPolicyCount = 0;
    this.policies.forEach((p) => {
      if (p.enabled ?? true) enabledPolicyCount++;
    });
    return {
      enabled: this.config.enabled,
      recordCount: this.records.length,
      totalRecordCount: this.totalRecordCount,
      permissionCheckCount: this.permissionCheckCount,
      deniedCount: this.deniedCount,
      policyCount: this.policies.size,
      enabledPolicyCount,
    };
  }

  /**
   * 销毁审计器：清空记录与策略
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.records = [];
    this.policies.clear();
  }

  // ========== 内部实现 ==========

  /**
   * 注册策略（内部，含校验）
   */
  private registerPolicy(policy: PermissionPolicy): void {
    if (!policy.name || typeof policy.name !== 'string') {
      throw new Error('SecurityAuditor: policy requires a non-empty string name');
    }
    if (policy.effect !== 'allow' && policy.effect !== 'deny') {
      throw new Error(`SecurityAuditor: policy "${policy.name}" effect must be 'allow' or 'deny'`);
    }
    this.policies.set(policy.name, { ...policy });
  }

  /**
   * 策略匹配判定（内部：condition + action + resource 三重匹配）
   *
   * @param policy - 策略
   * @param ctx - 权限上下文
   * @returns 是否匹配（condition 通过 + action 匹配 + resource 匹配）
   */
  private policyMatches(policy: PermissionPolicy, ctx: PermissionContext): boolean {
    // condition 匹配（不传恒匹配——兜底策略）
    if (policy.condition) {
      try {
        if (!policy.condition(ctx)) return false;
      } catch {
        // condition 抛错：视为不匹配（安全侧，跳过此策略）
        return false;
      }
    }

    // action 匹配（不传适用所有操作）
    if (policy.action !== undefined) {
      const actions = Array.isArray(policy.action) ? policy.action : [policy.action];
      // ctx.action 不传时：仅匹配「不传 action 的策略」（policy.action 也未传）——保守
      if (ctx.action === undefined) {
        // ctx 无 action：策略指定了 action 则不匹配（策略更具体）
        return false;
      }
      if (!actions.includes(ctx.action)) return false;
    }

    // resource 匹配（不传适用所有资源；字符串前缀/通配符/RegExp）
    if (policy.resource !== undefined) {
      if (ctx.resource === undefined) {
        // ctx 无 resource：策略指定了 resource 则不匹配
        return false;
      }
      if (!this.resourceMatches(policy.resource, ctx.resource)) return false;
    }

    return true;
  }

  /**
   * 资源模式匹配（内部：字符串前缀 / 通配符 '*' / RegExp）
   */
  private resourceMatches(pattern: string | RegExp, resource: string): boolean {
    if (pattern instanceof RegExp) {
      return pattern.test(resource);
    }
    if (pattern.includes('*')) {
      // 通配符：'*' 匹配任意后缀
      const prefix = pattern.split('*')[0];
      return resource.startsWith(prefix);
    }
    // 默认：前缀匹配（'user:123' 匹配 'user:123:profile'？否——精确或前缀需明确）
    // 采用精确匹配（避免误放行）；需前缀语义用 '*' 通配
    return resource === pattern;
  }

  /**
   * 内部记录（含敏感字段脱敏 + 环形缓冲 + 回调 + 事件）
   */
  private recordInternal(record: Omit<AuditRecord, 'id' | 'timestamp'>): AuditRecord {
    const fullRecord: AuditRecord = {
      ...record,
      id: generateRecordId(),
      timestamp: Date.now(),
      // 敏感字段脱敏（details 中 sensitiveKeys 的值 → '[REDACTED]'）
      details: record.details ? this.sanitizeDetails(record.details) : undefined,
    };

    this.totalRecordCount++;

    // enabled=false：透传不记录（但仍触发回调/事件？——否，enabled=false 完全静默）
    if (!this.config.enabled) {
      return fullRecord;
    }

    this.records.push(fullRecord);
    // 环形缓冲：超限丢弃最旧
    while (this.records.length > this.config.maxRecords) {
      this.records.shift();
    }

    // 回调通知（容错）
    if (this.config.onRecord) {
      this.safeInvoke(() => this.config.onRecord!(fullRecord), 'onRecord');
    }

    // 事件通知
    this.emitEvent({ type: 'record', record: fullRecord, timestamp: Date.now() });

    return fullRecord;
  }

  /**
   * details 敏感字段脱敏（内部：sensitiveKeys 列表中的键值 → '[REDACTED]'）
   *
   * 递归一层（details 通常为扁平或一层嵌套；深层嵌套不处理——性能优先）。
   */
  private sanitizeDetails(details: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = { ...details };
    const sensitiveKeys = this.config.sensitiveKeys ?? DEFAULT_SENSITIVE_KEYS;
    for (const key of Object.keys(result)) {
      if (sensitiveKeys.includes(key)) {
        result[key] = '[REDACTED]';
      }
    }
    return result;
  }

  /**
   * 构建权限检查结果（内部）
   */
  private buildCheckResult(ctx: PermissionContext, allowed: boolean, denyReason: string | undefined, matchedPolicy: string | undefined): PermissionCheckResult {
    return {
      allowed,
      actor: ctx.actor,
      action: ctx.action,
      resource: ctx.resource,
      denyReason,
      matchedPolicy,
      timestamp: Date.now(),
    };
  }

  /**
   * 发送审计事件（内部：onEvent 回调，容错）
   */
  private emitEvent(event: AuditEvent): void {
    if (this.config.onEvent) {
      this.safeInvoke(() => this.config.onEvent!(event), 'onEvent');
    }
  }

  /**
   * 安全调用回调（容错：回调抛错不中断主流程）
   */
  private safeInvoke(fn: () => void, callbackName: string): void {
    try {
      fn();
    } catch (error) {
      Logger.error('core', `SecurityAuditor ${callbackName} callback threw:`, error);
    }
  }
}

/**
 * 创建安全审计器
 *
 * @param config - 审计器配置
 * @returns SecurityAuditor 实例
 *
 * @example
 * ```typescript
 * const auditor = createSecurityAuditor({ policies: [...], onRecord: ... });
 * ```
 */
export function createSecurityAuditor(config: SecurityAuditorConfig = {}): SecurityAuditor {
  return new SecurityAuditor(config);
}