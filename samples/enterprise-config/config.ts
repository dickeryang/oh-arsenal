/**
 * 企业配置与安全示例
 *
 * 涉及模块：oh-core（ConfigCenter / FeatureFlagCenter / ABTestManager /
 * RemoteConfigProvider / SecurityAuditor）
 *
 * 展示多环境配置分层、功能开关灰度、A/B 实验分流与指标、远程配置三级回退、
 * 以及基于策略的权限审计闭环。
 */

import { ConfigCenter } from '../../oh-core/src/config-center';
import { FeatureFlagCenter } from '../../oh-core/src/feature-flag';
import { ABTestManager } from '../../oh-core/src/abtest';
import { RemoteConfigProvider } from '../../oh-core/src/remote-config';
import { SecurityAuditor } from '../../oh-core/src/security-auditor';
import type { ConfigObject, ConfigValue } from '../../oh-core/src/config-types';

/** 1. 多环境分层配置 + 远程推送 */
let remoteSnapshot: ConfigObject = { api: { timeout: 3000 } };
export const configCenter = new ConfigCenter({
  environment: 'production',
  base: { api: { url: 'https://base.example.com', timeout: 1000 }, retry: 1 },
  layers: {
    default: { api: { timeout: 2000 } },
    development: { api: { url: 'http://dev.local' }, debug: true },
    production: { api: { url: 'https://api.example.com' }, debug: false },
  },
  remote: {
    load: () => remoteSnapshot,
    watch: (cb) => {
      const timer = setInterval(() => {
        remoteSnapshot = { api: { timeout: 3000 + Math.floor(Math.random() * 100) } };
        cb(remoteSnapshot);
      }, 60000);
      return () => clearInterval(timer);
    },
  },
});

/** 2. 功能开关：环境 + 属性 + 百分比灰度 */
export const featureFlags = new FeatureFlagCenter({
  flags: [
    {
      key: 'new-checkout',
      defaultValue: false,
      rules: [
        { conditions: [{ type: 'environment', values: ['production'] }, { type: 'percent', percentage: 100 }], value: true },
      ],
    },
    {
      key: 'beta-console',
      defaultValue: false,
      rules: [
        { conditions: [{ type: 'attribute', key: 'role', operator: 'eq', value: 'admin' }], value: true },
      ],
    },
  ],
});

/** 3. A/B 实验：稳定分流 + 指标收集 */
export const abTest = new ABTestManager();
abTest.defineExperiment({
  key: 'checkout-redesign',
  name: '结账页重设计',
  status: 'running',
  variants: [
    { value: 'control', weight: 50, config: { layout: 'v1' } },
    { value: 'treatment', weight: 50, config: { layout: 'v2' } },
  ],
  metrics: ['conversion'],
});

/** 4. 远程配置提供者：远程成功 → 陈旧缓存 → fallback 三级回退 */
let remoteAvailable = true;
export const remoteProvider = new RemoteConfigProvider({
  source: {
    load: async () => {
      if (!remoteAvailable) throw new Error('config service unreachable');
      return { 'feature.payloadLimit': 1024 };
    },
  },
  cacheTtl: 0,
  immediate: false,
  fallback: { 'feature.payloadLimit': 256 },
});

/** 5. 安全审计：策略优先级 + 默认拒绝 */
export const auditor = new SecurityAuditor({
  policies: [
    { name: 'allow-read', effect: 'allow', action: 'data:access', resource: 'doc:*', priority: 1 },
    { name: 'deny-secret', effect: 'deny', action: 'data:access', resource: 'doc:secret*', priority: 0 },
  ],
});

export interface EnterpriseScenarioResult {
  apiTimeout: ConfigValue | undefined;
  apiUrl: ConfigValue | undefined;
  checkoutEnabled: boolean;
  adminConsoleEnabled: boolean;
  variant: string;
  fallbackLimit: number;
  remoteLimit: number;
  allowedDoc: string;
  deniedDoc: boolean;
}

/** 运行端到端场景，供 samples/verify-demos.ts 断言 */
export async function runEnterpriseScenario(): Promise<EnterpriseScenarioResult> {
  configCenter.setEnvironment('production');
  const apiUrl = configCenter.get('api.url');
  const apiTimeout = configCenter.get('api.timeout');

  const checkoutEnabled = featureFlags.isEnabled('new-checkout', { userId: 'u-42', environment: 'production' });
  const adminConsoleEnabled = featureFlags.isEnabled('beta-console', { attributes: { role: 'admin' } });

  const assignment = abTest.getVariant('checkout-redesign', 'u-42');
  const variant = assignment?.variant ?? '';
  abTest.trackMetric('checkout-redesign', 'u-42', 'conversion', 1);

  remoteAvailable = false;
  const fallbackLimit = (await remoteProvider.load())['feature.payloadLimit'] as number;
  remoteAvailable = true;
  const remoteLimit = (await remoteProvider.load())['feature.payloadLimit'] as number;

  const allowedDoc = auditor.guard(
    { actor: 'alice', action: 'data:access', resource: 'doc:public' },
    () => 'public-content'
  );
  let deniedDoc = false;
  try {
    auditor.guard({ actor: 'alice', action: 'data:access', resource: 'doc:secret-key' }, () => 'secret');
  } catch {
    deniedDoc = true;
  }

  return {
    apiTimeout,
    apiUrl,
    checkoutEnabled,
    adminConsoleEnabled,
    variant,
    fallbackLimit,
    remoteLimit,
    allowedDoc,
    deniedDoc,
  };
}

export function disposeEnterpriseSample(): void {
  configCenter.dispose();
  featureFlags.dispose();
  abTest.dispose();
  remoteProvider.dispose();
  auditor.dispose();
}
