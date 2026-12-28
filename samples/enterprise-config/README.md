# 企业配置与安全示例

> 使用 `oh-core` 的企业级能力：多环境配置中心、功能开关、A/B 实验、远程配置回退与安全审计

**难度**: ⭐⭐⭐ 进阶 | **涉及模块**: `oh-core`

---

## 功能特性

- ✅ `ConfigCenter`：base → default → 环境层 → 远程源分层合并，点路径读取与变更订阅
- ✅ `FeatureFlagCenter`：环境、属性、百分比灰度规则组合
- ✅ `ABTestManager`：稳定哈希分流、分支配置与指标显著性报告
- ✅ `RemoteConfigProvider`：远程成功 → 陈旧缓存 → fallback 三级回退
- ✅ `SecurityAuditor`：按 priority 评估策略、默认拒绝、`guard` 审计闭环

---

## 代码实现

完整实现见 [`config.ts`](./config.ts)。

```typescript
import { ConfigCenter } from '../../oh-core/src/config-center';
import { FeatureFlagCenter } from '../../oh-core/src/feature-flag';
import { ABTestManager } from '../../oh-core/src/abtest';
import { RemoteConfigProvider } from '../../oh-core/src/remote-config';
import { SecurityAuditor } from '../../oh-core/src/security-auditor';

const config = new ConfigCenter({
  environment: 'production',
  base: { api: { url: 'https://base.example.com', timeout: 1000 } },
  layers: { production: { api: { url: 'https://api.example.com' } } },
});
config.get('api.url'); // 'https://api.example.com'

const flags = new FeatureFlagCenter({
  flags: [{ key: 'new-checkout', defaultValue: false, rules: [
    { conditions: [{ type: 'environment', values: ['production'] }], value: true },
  ] }],
});

const ab = new ABTestManager();
ab.defineExperiment({
  key: 'checkout-redesign',
  status: 'running',
  variants: [{ value: 'control', weight: 50 }, { value: 'treatment', weight: 50 }],
});
ab.getVariant('checkout-redesign', 'u-42');
ab.trackMetric('checkout-redesign', 'u-42', 'conversion', 1);
```

---

## 运行验证

本示例已纳入 `samples/verify-demos.ts`：

```bash
node node_modules/typescript/bin/tsc -p samples/tsconfig.json
node .demo-dist/samples/verify-demos.js
```

---

## 扩展方向

- 将 `ConfigCenter.remote` 接入真实 HTTP/WebSocket 配置服务
- 将 `ABTestManager.getVariantConfig()` 的分支配置注入 `FeatureFlagCenter`
- 接入 `SecurityAuditor.onRecord` 导出合规审计日志
