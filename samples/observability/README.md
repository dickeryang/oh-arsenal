# 可观测性与远程调试示例

> 使用 `oh-core` 的监控/上报能力与 `oh-devtools` 的远程 RPC 协议，构建本地可观测闭环

**难度**: ⭐⭐⭐ 进阶 | **涉及模块**: `oh-core` `oh-devtools` `oh-inject` `oh-state` `oh-bridge` `oh-persist`

---

## 功能特性

- ✅ `ProfilerImpl`：为 Store action 计时，按 operation 聚合统计与阈值告警
- ✅ `ErrorBoundary` + `ReporterCenterImpl`：捕获/恢复错误并按优先级分发上报
- ✅ `StabilityMonitor`：记录最近操作，崩溃时附带操作上下文
- ✅ `DevToolsImpl`：聚合四模块 + Profiler 快照
- ✅ `DevToolsRemoteBridge`：JSON-RPC 2.0 协议（`DevTools.getInfo` / `getSnapshot` / `getHistory` / `clearHistory`）

---

## 代码实现

完整实现见 [`monitoring.ts`](./monitoring.ts)。

```typescript
import { DevToolsImpl } from '../../oh-devtools/src/devtools';
import { DevToolsRemoteBridge } from '../../oh-devtools/src/remote-bridge';

const devTools = new DevToolsImpl({ enabled: true });
devTools.registerStore('health', healthStore);
devTools.registerProfiler(profiler);

const bridge = new DevToolsRemoteBridge(transport, devTools);
bridge.start();
// 入站：{"jsonrpc":"2.0","id":1,"method":"DevTools.getSnapshot"}
```

---

## 本地远程调试

```bash
npm run devtools:bridge
# 在 Chrome 加载 chrome-extension/ 目录，连接 ws://127.0.0.1:9229
```

传输层 `DevToolsTransport` 不耦合 WebSocket/hdc/HTTP，示例中使用内存传输便于无设备验证。

---

## 运行验证

本示例已纳入 `samples/verify-demos.ts`：

```bash
node node_modules/typescript/bin/tsc -p samples/tsconfig.json
node .demo-dist/samples/verify-demos.js
```
