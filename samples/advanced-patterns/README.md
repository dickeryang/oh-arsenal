# 进阶模式示例

> 聚合展示 v0.3.x ~ v0.4.0 的高级能力：条件注入、动态模块、事件管道、组合持久化与跨标签页同步

**难度**: ⭐⭐⭐ 实战 | **涉及模块**: `oh-inject` `oh-bridge` `oh-persist` `oh-state`

---

## 功能特性

- ✅ 条件注入（按 `env` 选择存储实现）、异步懒加载、动态模块加载、工厂装饰器组合
- ✅ Channel 回放 + 中间件转换 + 过滤链准入 + `InMemoryEventStore` 审计持久化
- ✅ 敏感数据脱敏 + 字段过滤 + 版本迁移 + 内置加密的组合管道（含非加密插件时加密仍生效）
- ✅ Store 历史（undo/redo）+ `SyncManager` 跨标签页同步
- ✅ `@Subscribe` 装饰器组件生命周期（多实例分发、`aboutToAppear` 登记、`aboutToDisappear` 退订）

---

## 代码实现

完整实现见 [`patterns.ts`](./patterns.ts)。

```typescript
import { Container } from '../../oh-inject/src';
import { createEventBus, Subscribe } from '../../oh-bridge/src';
import { createPersistor } from '../../oh-persist/src';
import { createSensitiveDataPlugin } from '../../oh-persist/src/sensitive-data-plugin';

const container = new Container({
  dynamicModule: { loader: { load: async (id) => ({ default: { id: `loaded:${id}` } }) } },
});
container.register('env', () => 'production', 'singleton');
container.registerConditional('storage', (c) => c.resolve('env') === 'production',
  () => 'remote-storage', 'singleton', [], 0);

const channel = createEventBus().channel<{ 'audit:hit': { seq: number } }>('audit', {
  replay: { enabled: true, maxSize: 10 },
});
channel.useMiddleware('normalize', (ctx) => { /* 转换载荷 */ });
channel.addFilter('even-only', (payload) => (payload as { seq: number }).seq % 2 === 0);
```

---

## 运行验证

本示例已纳入 `samples/verify-demos.ts`：

```bash
node node_modules/typescript/bin/tsc -p samples/tsconfig.json
node .demo-dist/samples/verify-demos.js
```
