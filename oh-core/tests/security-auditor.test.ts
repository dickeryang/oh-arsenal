import { SecurityAuditor, createSecurityAuditor } from '../src/security-auditor';
import type { PermissionPolicy, AuditRecord, PermissionContext } from '../src/security-audit-types';

/**
 * OH-Arsenal 安全审计器单元测试
 *
 * 覆盖：策略管理（RBAC/ABAC）、权限检查（allow/deny/defaultDeny）、
 * guard 包装、审计记录（敏感字段脱敏/环形缓冲/过滤）、合规报告、事件订阅、统计。
 */
describe('SecurityAuditor', () => {
  /** RBAC 策略集：admin 可改权限，默认拒绝 */
  const rbacPolicies: PermissionPolicy[] = [
    { name: 'admin-permission', condition: (ctx) => ctx.attributes?.role === 'admin', action: 'permission:change', effect: 'allow' },
    { name: 'user-login', condition: () => true, action: 'login', effect: 'allow' },
    { name: 'default-deny', effect: 'deny' }, // 兜底拒绝
  ];

  describe('策略管理', () => {
    it('should register policies from config', () => {
      const auditor = new SecurityAuditor({ policies: rbacPolicies });

      expect(auditor.getPolicy('admin-permission')).toBeDefined();
      expect(auditor.getPolicy('default-deny')).toBeDefined();
      expect(auditor.listPolicies()).toHaveLength(3);

      auditor.dispose();
    });

    it('should add/remove policy dynamically', () => {
      const auditor = new SecurityAuditor();

      auditor.addPolicy({ name: 'temp', effect: 'allow' });
      expect(auditor.getPolicy('temp')).toBeDefined();

      expect(auditor.removePolicy('temp')).toBe(true);
      expect(auditor.getPolicy('temp')).toBeUndefined();
      expect(auditor.removePolicy('nonexistent')).toBe(false);

      auditor.dispose();
    });

    it('should throw on invalid policy (empty name / bad effect)', () => {
      const auditor = new SecurityAuditor();

      expect(() => auditor.addPolicy({ name: '', effect: 'allow' })).toThrow();
      expect(() => auditor.addPolicy({ name: 'x', effect: 'bad' as any })).toThrow();

      auditor.dispose();
    });

    it('should override same-name policy (preserve position)', () => {
      const auditor = new SecurityAuditor({ policies: rbacPolicies });

      auditor.addPolicy({ name: 'admin-permission', condition: (ctx) => ctx.attributes?.role === 'superadmin', effect: 'allow' });

      // 仍 3 个策略（覆盖非新增）
      expect(auditor.listPolicies()).toHaveLength(3);
      // 新 condition 生效
      const result = auditor.checkPermission({ actor: 'u1', action: 'permission:change', attributes: { role: 'superadmin' } });
      expect(result.allowed).toBe(true);
      // 旧 role=admin 不再匹配（condition 已覆盖）
      const result2 = auditor.checkPermission({ actor: 'u2', action: 'permission:change', attributes: { role: 'admin' } });
      expect(result2.allowed).toBe(false); // 落到 default-deny

      auditor.dispose();
    });

    it('should list policies sorted by priority', () => {
      const auditor = new SecurityAuditor({
        policies: [
          { name: 'low', effect: 'allow', priority: 10 },
          { name: 'high', effect: 'allow', priority: 1 },
          { name: 'mid', effect: 'allow', priority: 5 },
        ],
      });

      const names = auditor.listPolicies().map((p) => p.name);
      expect(names).toEqual(['high', 'mid', 'low']); // priority 升序

      auditor.dispose();
    });

    it('should enable/disable individual policy', () => {
      const auditor = new SecurityAuditor({ policies: rbacPolicies });

      auditor.setPolicyEnabled('admin-permission', false);
      const result = auditor.checkPermission({ actor: 'u1', action: 'permission:change', attributes: { role: 'admin' } });
      expect(result.allowed).toBe(false); // 禁用后落到 default-deny

      auditor.setPolicyEnabled('admin-permission', true);
      const result2 = auditor.checkPermission({ actor: 'u2', action: 'permission:change', attributes: { role: 'admin' } });
      expect(result2.allowed).toBe(true); // 重新启用

      auditor.dispose();
    });

    it('should clear all policies', () => {
      const auditor = new SecurityAuditor({ policies: rbacPolicies });
      auditor.clearPolicies();
      expect(auditor.listPolicies()).toHaveLength(0);

      auditor.dispose();
    });

    it('should return policy as copy (no mutation)', () => {
      const auditor = new SecurityAuditor({ policies: rbacPolicies });
      const policy = auditor.getPolicy('admin-permission');
      policy!.effect = 'deny'; // 修改副本

      // 内部策略未被修改
      expect(auditor.getPolicy('admin-permission')!.effect).toBe('allow');

      auditor.dispose();
    });
  });

  describe('权限检查（RBAC）', () => {
    let auditor: SecurityAuditor;

    beforeEach(() => {
      auditor = new SecurityAuditor({ policies: rbacPolicies });
    });

    afterEach(() => {
      auditor.dispose();
    });

    it('should allow when matching allow policy', () => {
      const result = auditor.checkPermission({
        actor: 'user-1',
        action: 'permission:change',
        attributes: { role: 'admin' },
      });

      expect(result.allowed).toBe(true);
      expect(result.matchedPolicy).toBe('admin-permission');
      expect(result.denyReason).toBeUndefined();
    });

    it('should deny when no allow policy matches (default-deny)', () => {
      const result = auditor.checkPermission({
        actor: 'user-2',
        action: 'permission:change',
        attributes: { role: 'user' },
      });

      expect(result.allowed).toBe(false);
      expect(result.denyReason).toContain('default-deny'); // 兜底拒绝
      expect(result.matchedPolicy).toBe('default-deny');
    });

    it('should allow login for any actor (user-login policy)', () => {
      const result = auditor.checkPermission({ actor: 'any-user', action: 'login' });
      expect(result.allowed).toBe(true);
      expect(result.matchedPolicy).toBe('user-login');
    });

    it('should deny when action not covered by any allow policy', () => {
      // data:delete 无 allow 策略 → default-deny
      const result = auditor.checkPermission({
        actor: 'user-1',
        action: 'data:delete',
        attributes: { role: 'admin' }, // admin 但无 data:delete allow 策略
      });

      expect(result.allowed).toBe(false);
      expect(result.matchedPolicy).toBe('default-deny');
    });

    it('should default deny when no policies match (defaultDeny=true)', () => {
      const m = new SecurityAuditor({ defaultDeny: true }); // 无策略 + defaultDeny

      const result = m.checkPermission({ actor: 'u1', action: 'login' });
      expect(result.allowed).toBe(false);
      expect(result.denyReason).toContain('default-deny:no-matching-policy');

      m.dispose();
    });

    it('should default allow when no policies match (defaultDeny=false)', () => {
      const m = new SecurityAuditor({ defaultDeny: false }); // 宽松模式

      const result = m.checkPermission({ actor: 'u1', action: 'login' });
      expect(result.allowed).toBe(true); // 无匹配 → allow（宽松）

      m.dispose();
    });

    it('should evaluate policies in priority order (first match wins)', () => {
      const m = new SecurityAuditor({
        policies: [
          { name: 'deny-first', condition: () => true, effect: 'deny', priority: 0 },
          { name: 'allow-second', condition: () => true, effect: 'allow', priority: 1 },
        ],
      });

      const result = m.checkPermission({ actor: 'u1', action: 'login' });
      expect(result.allowed).toBe(false); // deny-first 先匹配（priority 0 < 1）
      expect(result.matchedPolicy).toBe('deny-first');

      m.dispose();
    });

    it('should treat condition throw as no-match (safe side, skip policy)', () => {
      const m = new SecurityAuditor({
        policies: [
          { name: 'bad-condition', condition: () => { throw new Error('broken'); }, effect: 'allow' },
          { name: 'good-policy', condition: (ctx) => ctx.attributes?.role === 'admin', action: 'permission:change', effect: 'allow' },
          { name: 'default-deny', effect: 'deny' },
        ],
      });

      // bad-condition 抛错跳过 → good-policy 匹配
      const result = m.checkPermission({ actor: 'u1', action: 'permission:change', attributes: { role: 'admin' } });
      expect(result.allowed).toBe(true);
      expect(result.matchedPolicy).toBe('good-policy');

      m.dispose();
    });

    it('should match resource by exact/prefix/wildcard/regex', () => {
      const m = new SecurityAuditor({
        policies: [
          { name: 'exact-resource', action: 'data:access', resource: 'user:123', effect: 'allow' },
          { name: 'prefix-resource', action: 'data:access', resource: 'config:*', effect: 'allow' }, // 通配符前缀
          { name: 'regex-resource', action: 'data:access', resource: /^order:\d+$/, effect: 'allow' },
          { name: 'default-deny', effect: 'deny' },
        ],
      });

      // 精确匹配
      expect(m.checkPermission({ actor: 'u1', action: 'data:access', resource: 'user:123' }).allowed).toBe(true);
      // 通配符前缀
      expect(m.checkPermission({ actor: 'u1', action: 'data:access', resource: 'config:apiUrl' }).allowed).toBe(true);
      // 正则
      expect(m.checkPermission({ actor: 'u1', action: 'data:access', resource: 'order:456' }).allowed).toBe(true);
      // 不匹配 → default-deny
      expect(m.checkPermission({ actor: 'u1', action: 'data:access', resource: 'other:789' }).allowed).toBe(false);

      m.dispose();
    });

    it('should not match policy with action when ctx has no action', () => {
      const m = new SecurityAuditor({
        policies: [
          { name: 'login-only', action: 'login', effect: 'allow' },
          { name: 'default-deny', effect: 'deny' },
        ],
      });

      // ctx 无 action：login-only 策略指定了 action → 不匹配 → default-deny
      const result = m.checkPermission({ actor: 'u1' });
      expect(result.allowed).toBe(false);
      expect(result.matchedPolicy).toBe('default-deny');

      m.dispose();
    });

    it('should count denied in stats', () => {
      auditor.checkPermission({ actor: 'u1', action: 'permission:change', attributes: { role: 'user' } }); // denied
      auditor.checkPermission({ actor: 'u2', action: 'permission:change', attributes: { role: 'admin' } }); // allowed
      auditor.checkPermission({ actor: 'u3', action: 'permission:change', attributes: { role: 'user' } }); // denied

      const stats = auditor.getStats();
      expect(stats.permissionCheckCount).toBe(3);
      expect(stats.deniedCount).toBe(2); // 2 次拒绝
    });

    it('should deny after dispose (safe side)', () => {
      auditor.dispose();
      const result = auditor.checkPermission({ actor: 'u1', action: 'login' });
      expect(result.allowed).toBe(false); // disposed → 安全侧拒绝
      expect(result.denyReason).toContain('disposed');
    });
  });

  describe('guard 包装', () => {
    let auditor: SecurityAuditor;

    beforeEach(() => {
      auditor = new SecurityAuditor({ policies: rbacPolicies });
    });

    afterEach(() => {
      auditor.dispose();
    });

    it('should execute fn and record success when allowed', () => {
      const result = auditor.guard(
        { actor: 'user-1', action: 'login' },
        () => 'session-created',
        { resource: 'session:abc' }
      );

      expect(result).toBe('session-created');

      // 审计记录：success
      const records = auditor.getRecords({ outcome: 'success' });
      expect(records).toHaveLength(1);
      expect(records[0].action).toBe('login');
      expect(records[0].actor).toBe('user-1');
      expect(records[0].resource).toBe('session:abc');
    });

    it('should throw and record denied when not allowed', () => {
      expect(() =>
        auditor.guard(
          { actor: 'user-2', action: 'permission:change', attributes: { role: 'user' } },
          () => 'should-not-execute'
        )
      ).toThrow(/Permission denied/);

      // fn 未执行（拒绝在 checkPermission 阶段）
      // 审计记录：denied（checkPermission 内部记录）
      const denied = auditor.getRecords({ outcome: 'denied' });
      expect(denied.length).toBeGreaterThan(0);
    });

    it('should record failure when fn throws', () => {
      // 用 login（rbacPolicies 允许任意 actor）确保 guard 放行后 fn 执行抛错
      expect(() =>
        auditor.guard(
          { actor: 'user-1', action: 'login' },
          () => { throw new Error('db failure'); },
          { resource: 'user:456' }
        )
      ).toThrow('db failure');

      // 审计记录：failure
      const failures = auditor.getRecords({ outcome: 'failure' });
      expect(failures).toHaveLength(1);
      expect(failures[0].error).toBe('db failure');
      expect(failures[0].resource).toBe('user:456');
    });

    it('should pass through fn return value', () => {
      const result = auditor.guard(
        { actor: 'user-1', action: 'login' },
        () => ({ token: 'abc', expiry: 3600 })
      );

      expect(result).toEqual({ token: 'abc', expiry: 3600 });
    });

    it('should record duration', () => {
      const result = auditor.guard(
        { actor: 'user-1', action: 'login' },
        () => {
          // 模拟耗时操作
          const start = Date.now();
          while (Date.now() - start < 5); // ~5ms
          return 'done';
        }
      );

      const records = auditor.getRecords({ outcome: 'success' });
      expect(records[0].duration).toBeGreaterThanOrEqual(0);
    });

    it('should override ctx resource/details with options', () => {
      // 用 login（rbacPolicies 允许）确保 guard 放行
      auditor.guard(
        { actor: 'user-1', action: 'login' },
        () => 'ok',
        { resource: 'user:123', details: { table: 'users' } }
      );

      const records = auditor.getRecords({ outcome: 'success' });
      expect(records[0].resource).toBe('user:123'); // options 覆盖
      expect(records[0].details).toEqual({ table: 'users' }); // options details
    });
  });

  describe('审计记录', () => {
    let auditor: SecurityAuditor;

    beforeEach(() => {
      auditor = new SecurityAuditor({ maxRecords: 100 });
    });

    afterEach(() => {
      auditor.dispose();
    });

    it('should record audit entry with generated id/timestamp', () => {
      const record = auditor.record({
        action: 'login',
        outcome: 'success',
        actor: 'user-1',
        resource: 'session:abc',
      });

      expect(record.id).toMatch(/^audit-/);
      expect(record.timestamp).toBeGreaterThan(0);
      expect(record.action).toBe('login');
    });

    it('should sanitize sensitive keys in details (default list)', () => {
      const record = auditor.record({
        action: 'login',
        outcome: 'success',
        actor: 'user-1',
        details: { username: 'alice', password: 'secret123', token: 'tok-abc', ip: '1.2.3.4' },
      });

      // 默认敏感键脱敏
      expect((record.details as any).password).toBe('[REDACTED]');
      expect((record.details as any).token).toBe('[REDACTED]');
      // 非敏感键保留
      expect((record.details as any).username).toBe('alice');
      expect((record.details as any).ip).toBe('1.2.3.4');
    });

    it('should support custom sensitiveKeys', () => {
      const m = new SecurityAuditor({ sensitiveKeys: ['ssn', 'creditCard'] });

      const record = m.record({
        action: 'data:access',
        outcome: 'success',
        actor: 'user-1',
        details: { ssn: '123-45-6789', creditCard: '4111...', name: 'alice', password: 'not-sensitive-here' },
      });

      expect((record.details as any).ssn).toBe('[REDACTED]');
      expect((record.details as any).creditCard).toBe('[REDACTED]');
      expect((record.details as any).name).toBe('alice');
      expect((record.details as any).password).toBe('not-sensitive-here'); // 不在自定义列表

      m.dispose();
    });

    it('should not record when enabled=false', () => {
      const m = new SecurityAuditor({ enabled: false });

      m.record({ action: 'login', outcome: 'success', actor: 'u1' });
      expect(m.getRecords()).toHaveLength(0); // 未记录
      expect(m.getStats().totalRecordCount).toBe(1); // 但计数

      m.dispose();
    });

    it('should respect maxRecords ring buffer (drop oldest)', () => {
      const m = new SecurityAuditor({ maxRecords: 5 });

      for (let i = 0; i < 10; i++) {
        m.record({ action: 'login', outcome: 'success', actor: `user-${i}` });
      }

      expect(m.getRecords()).toHaveLength(5); // 环形缓冲上限
      expect(m.getStats().totalRecordCount).toBe(10); // 累计计数
      // 最旧 5 条已丢弃，最近 5 条保留
      const records = m.getRecords();
      expect(records[0].actor).toBe('user-5');
      expect(records[4].actor).toBe('user-9');

      m.dispose();
    });

    it('should filter records by action/outcome/actor/resourcePrefix', () => {
      auditor.record({ action: 'login', outcome: 'success', actor: 'u1' });
      auditor.record({ action: 'login', outcome: 'failure', actor: 'u2' });
      auditor.record({ action: 'data:delete', outcome: 'denied', actor: 'u1', resource: 'user:123' });
      auditor.record({ action: 'data:delete', outcome: 'success', actor: 'u3', resource: 'user:456' });

      expect(auditor.getRecords({ action: 'login' })).toHaveLength(2);
      expect(auditor.getRecords({ outcome: 'denied' })).toHaveLength(1);
      expect(auditor.getRecords({ actor: 'u1' })).toHaveLength(2);
      expect(auditor.getRecords({ resourcePrefix: 'user:' })).toHaveLength(2);
      // 组合过滤
      expect(auditor.getRecords({ action: 'data:delete', outcome: 'success' })).toHaveLength(1);

      auditor.dispose();
    });

    it('should limit records to recent N', () => {
      for (let i = 0; i < 10; i++) {
        auditor.record({ action: 'login', outcome: 'success', actor: `u${i}` });
      }

      const recent = auditor.getRecords(undefined, 3);
      expect(recent).toHaveLength(3);
      expect(recent[2].actor).toBe('u9'); // 最近 3 条
    });

    it('should return deep copy (no mutation of internal state)', () => {
      auditor.record({ action: 'login', outcome: 'success', actor: 'u1', details: { ip: '1.2.3.4' } });

      const records = auditor.getRecords();
      (records[0].details as any).ip = 'hacked';

      // 内部状态未受影响
      expect(auditor.getRecords()[0].details).toEqual({ ip: '1.2.3.4' });
    });

    it('should clear records', () => {
      auditor.record({ action: 'login', outcome: 'success', actor: 'u1' });
      auditor.clearRecords();

      expect(auditor.getRecords()).toHaveLength(0);
      expect(auditor.getStats().totalRecordCount).toBe(1); // 累计计数保留
    });

    it('should fire onRecord callback', () => {
      const recorded: AuditRecord[] = [];
      const m = new SecurityAuditor({ onRecord: (r) => recorded.push(r) });

      m.record({ action: 'login', outcome: 'success', actor: 'u1' });

      expect(recorded).toHaveLength(1);
      expect(recorded[0].actor).toBe('u1');

      m.dispose();
    });

    it('should not break when onRecord throws', () => {
      const m = new SecurityAuditor({ onRecord: () => { throw new Error('callback broken'); } });

      expect(() => m.record({ action: 'login', outcome: 'success', actor: 'u1' })).not.toThrow();
      expect(m.getRecords()).toHaveLength(1); // 仍记录

      m.dispose();
    });
  });

  describe('合规报告', () => {
    let auditor: SecurityAuditor;
    const now = Date.now();

    beforeEach(() => {
      auditor = new SecurityAuditor();
      // 填充时间段内记录
      auditor.record({ action: 'login', outcome: 'success', actor: 'u1' });
      auditor.record({ action: 'login', outcome: 'success', actor: 'u2' });
      auditor.record({ action: 'login', outcome: 'failure', actor: 'u3', error: 'bad password' });
      auditor.record({ action: 'permission:change', outcome: 'denied', actor: 'u4', denyReason: 'not-admin' });
      auditor.record({ action: 'data:delete', outcome: 'success', actor: 'u1' });
    });

    afterEach(() => {
      auditor.dispose();
    });

    it('should aggregate by action/outcome/actor', () => {
      const report = auditor.getComplianceReport(now - 1000, now + 1000);

      expect(report.totalRecords).toBe(5);
      expect(report.byAction.login).toBe(3);
      expect(report.byAction['permission:change']).toBe(1);
      expect(report.byAction['data:delete']).toBe(1);
      expect(report.byOutcome.success).toBe(3);
      expect(report.byOutcome.failure).toBe(1);
      expect(report.byOutcome.denied).toBe(1);
      expect(report.byActor.u1).toBe(2); // u1 两次操作
    });

    it('should list denied and failed records', () => {
      const report = auditor.getComplianceReport(now - 1000, now + 1000);

      expect(report.deniedRecords).toHaveLength(1);
      expect(report.deniedRecords[0].actor).toBe('u4');
      expect(report.failedRecords).toHaveLength(1);
      expect(report.failedRecords[0].error).toBe('bad password');
    });

    it('should compute denyRate and failureRate', () => {
      const report = auditor.getComplianceReport(now - 1000, now + 1000);

      expect(report.denyRate).toBeCloseTo(0.2, 1); // 1/5
      expect(report.failureRate).toBeCloseTo(0.2, 1); // 1/5
    });

    it('should identify topAction', () => {
      const report = auditor.getComplianceReport(now - 1000, now + 1000);
      expect(report.topAction).toBe('login'); // 3 次最多
    });

    it('should filter by time range', () => {
      // 仅查询未来时间段（无记录）
      const report = auditor.getComplianceReport(now + 10000, now + 20000);
      expect(report.totalRecords).toBe(0);
      expect(report.denyRate).toBe(0); // 无记录 → 0
    });

    it('should handle empty period (no records)', () => {
      const m = new SecurityAuditor();
      const report = m.getComplianceReport(now, now + 1000);

      expect(report.totalRecords).toBe(0);
      expect(report.topAction).toBeUndefined();

      m.dispose();
    });
  });

  describe('事件订阅', () => {
    it('should fire onEvent for record/permission-check/policy-change', () => {
      const events: string[] = [];
      const auditor = new SecurityAuditor({
        policies: rbacPolicies,
        onEvent: (e) => events.push(e.type),
      });

      auditor.record({ action: 'login', outcome: 'success', actor: 'u1' }); // record
      auditor.checkPermission({ actor: 'u1', action: 'login' }); // permission-check
      auditor.addPolicy({ name: 'new-policy', effect: 'allow' }); // policy-change

      expect(events).toContain('record');
      expect(events).toContain('permission-check');
      expect(events).toContain('policy-change');

      auditor.dispose();
    });

    it('should fire permission-check event with denied record', () => {
      const events: any[] = [];
      const auditor = new SecurityAuditor({
        policies: rbacPolicies,
        onEvent: (e) => events.push(e),
      });

      // 拒绝的权限检查
      auditor.checkPermission({ actor: 'u1', action: 'permission:change', attributes: { role: 'user' } });

      const checkEvent = events.find((e) => e.type === 'permission-check');
      expect(checkEvent).toBeDefined();
      expect(checkEvent.check.allowed).toBe(false);

      // 拒绝同时产生 denied 审计记录
      const recordEvent = events.find((e) => e.type === 'record' && e.record?.outcome === 'denied');
      expect(recordEvent).toBeDefined();

      auditor.dispose();
    });

    it('should not fire permission-check event when recordPermissionChecks=false', () => {
      const events: string[] = [];
      const auditor = new SecurityAuditor({
        policies: rbacPolicies,
        recordPermissionChecks: false,
        onEvent: (e) => events.push(e.type),
      });

      auditor.checkPermission({ actor: 'u1', action: 'login' });

      expect(events).not.toContain('permission-check');

      auditor.dispose();
    });

    it('should fire policy-change with added/removed/updated', () => {
      const changes: Array<{ policy: string; effect: string }> = [];
      const auditor = new SecurityAuditor({
        onEvent: (e) => {
          if (e.type === 'policy-change' && e.policyChange) {
            changes.push({ policy: e.policyChange.policy, effect: e.policyChange.effect });
          }
        },
      });

      auditor.addPolicy({ name: 'p1', effect: 'allow' }); // added
      auditor.addPolicy({ name: 'p1', effect: 'deny' }); // updated（同名覆盖）
      auditor.removePolicy('p1'); // removed

      expect(changes).toEqual([
        { policy: 'p1', effect: 'added' },
        { policy: 'p1', effect: 'updated' },
        { policy: 'p1', effect: 'removed' },
      ]);

      auditor.dispose();
    });
  });

  describe('统计与生命周期', () => {
    it('should report stats correctly', () => {
      const auditor = new SecurityAuditor({ policies: rbacPolicies });

      auditor.record({ action: 'login', outcome: 'success', actor: 'u1' });
      auditor.checkPermission({ actor: 'u1', action: 'login' }); // allowed
      auditor.checkPermission({ actor: 'u2', action: 'permission:change', attributes: { role: 'user' } }); // denied

      const stats = auditor.getStats();
      expect(stats.enabled).toBe(true);
      // denied 权限检查也产生 denied 审计记录（设计行为）：1 手动 + 1 denied-check = 2
      expect(stats.recordCount).toBe(2);
      expect(stats.totalRecordCount).toBe(2);
      expect(stats.permissionCheckCount).toBe(2);
      expect(stats.deniedCount).toBe(1); // 1 次权限拒绝（deniedCount 仅计权限检查拒绝）
      expect(stats.policyCount).toBe(3);
      expect(stats.enabledPolicyCount).toBe(3);

      auditor.dispose();
    });

    it('should dispose cleanly (idempotent)', () => {
      const auditor = new SecurityAuditor({ policies: rbacPolicies });
      auditor.record({ action: 'login', outcome: 'success', actor: 'u1' });
      auditor.dispose();

      expect(auditor.getRecords()).toHaveLength(0); // 记录已清
      expect(auditor.listPolicies()).toHaveLength(0); // 策略已清
      expect(() => auditor.dispose()).not.toThrow(); // 幂等
    });

    it('should create via factory function', () => {
      const auditor = createSecurityAuditor({ policies: rbacPolicies });
      expect(auditor.listPolicies()).toHaveLength(3);
      auditor.dispose();
    });

    it('should not operate after dispose', () => {
      const auditor = new SecurityAuditor({ policies: rbacPolicies });
      auditor.dispose();

      // dispose 后操作透传（不抛错）
      auditor.addPolicy({ name: 'post-dispose', effect: 'allow' });
      expect(auditor.getPolicy('post-dispose')).toBeUndefined(); // 未注册
    });
  });
});