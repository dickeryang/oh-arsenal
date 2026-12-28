# OH-Arsenal 示例集合

> **约定：所有示例项目必须放在 `samples/` 目录下**，每个示例独立子目录，包含源码、页面（ArkTS 示例）与 `README.md`。

本目录同时提供无需真机的 Node 验证入口 `verify-demos.ts`，覆盖全部示例的核心链路。

---

## 示例索引

| 目录 | 难度 | 涉及模块 | 说明 |
|------|------|----------|------|
| [`counter/`](./counter) | ⭐ 入门 | `oh-state` `oh-persist` `oh-devtools` | Store、getters、历史撤销/重做、延迟持久化 |
| [`todo-list/`](./todo-list) | ⭐⭐ 进阶 | `oh-state` `oh-bridge` `oh-persist` `oh-devtools` | 类型化 Channel、`@Subscribe` 装饰器、筛选与持久化 |
| [`e-commerce/`](./e-commerce) | ⭐⭐⭐ 实战 | 全部核心模块 | DI 仓储解耦、三 Store 协作、三 Channel 隔离、下单联动 |
| [`devtools-panel/`](./devtools-panel) | ⭐⭐ 进阶 | `oh-devtools` | ArkTS 状态可视化面板组件（四模块页签 + 性能分析） |
| [`enterprise-config/`](./enterprise-config) | ⭐⭐⭐ 进阶 | `oh-core` | 多环境配置、功能开关、A/B 实验、远程配置回退、安全审计 |
| [`observability/`](./observability) | ⭐⭐⭐ 进阶 | `oh-core` `oh-devtools` | Profiler、错误边界、上报中心、稳定性监控、远程 RPC |
| [`advanced-patterns/`](./advanced-patterns) | ⭐⭐⭐ 实战 | `oh-inject` `oh-bridge` `oh-persist` `oh-state` | 条件/动态注入、回放与过滤链、组合持久化、跨标签页同步、多实例装饰器 |

---

## 运行全部示例验证（无需真机 / DevEco Studio）

```bash
npm run verify:samples
```

或分步执行：

```bash
node node_modules/typescript/bin/tsc -p samples/tsconfig.json
node .demo-dist/samples/verify-demos.js
```

验证入口会依次执行 7 个示例的业务链路，并在 `finally` 中清理所有持久化定时器与远程订阅，确保进程正常退出。

---

## ArkTS 页面示例

`counter/index.ets`、`todo-list/index.ets`、`e-commerce/index.ets` 与 `devtools-panel/DevToolsPanel.ets` 为 ArkUI 组件源码，可在 DevEco Studio 中接入 OpenHarmony SDK 编译；其对应的 Store / 业务逻辑由 `verify-demos.ts` 在 Node 环境验证。

---

## 新增示例规范

1. 在 `samples/` 下创建独立目录，例如 `samples/my-feature/`。
2. 至少包含 `README.md` 与可运行源码（`*.ts` 或 `*.ets`）。
3. 若有可验证的逻辑，导出 `run*Scenario()` 并在 `samples/verify-demos.ts` 中增加断言与资源清理。
4. 更新本索引表；不得在 `samples/` 之外新增示例项目。
