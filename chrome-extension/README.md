# OH-Arsenal DevTools Chrome 扩展

基于 `oh-devtools` 的 `DevToolsRemoteBridge`（JSON-RPC 2.0 风格 Remote Debugging 协议）实现的 DevTools 面板，可查看 Store、Container、EventBus、Persistor 与 Profiler 快照、历史记录及统计概览。

## 使用步骤

1. 启动本地 WebSocket 中继（仅监听 `127.0.0.1:9229`）：
   ```bash
   npm run devtools:bridge
   ```
   可通过环境变量 `DEVTOOLS_BRIDGE_HOST` / `DEVTOOLS_BRIDGE_PORT` 调整监听地址。

2. 加载扩展：打开 Chrome → `chrome://extensions` → 开启「开发者模式」→「加载已解压的扩展程序」→ 选择本目录 `chrome-extension/`。

3. 打开任意页面 DevTools（F12）→ 切换到 **OH-Arsenal** 面板 → 确认端点为 `ws://127.0.0.1:9229` → 点击「连接」。

## 协议

| 方法 | 说明 |
|------|------|
| `DevTools.getInfo` | 返回库版本、协议版本与方法列表 |
| `DevTools.getSnapshot` | 返回 `DevTools.snapshot()` 聚合快照 |
| `DevTools.getHistory` | 返回最近快照历史 |
| `DevTools.clearHistory` | 清空快照历史 |

请求格式：`{"jsonrpc":"2.0","id":1,"method":"DevTools.getSnapshot"}`。

## 在 ArkTS / Node 应用中接入

`DevToolsRemoteBridge` 的传输层通过 `DevToolsTransport` 注入，不依赖具体 WebSocket 实现。应用侧实现 `send()` 与 `onMessage()`（例如经 `hdc` 端口转发的 WebSocket/TCP 通道），再调用 `bridge.start()` 即可将运行时快照暴露给本面板；Node 环境可直接使用 `scripts/devtools-bridge.mjs`。
