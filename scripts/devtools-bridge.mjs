#!/usr/bin/env node
/**
 * OH-Arsenal DevTools WebSocket 中继
 *
 * 将 Chrome DevTools 扩展的 JSON-RPC 请求转发给 oh-devtools 的 DevToolsRemoteBridge。
 * 先执行 npm run build 生成 dist/，再运行本脚本（npm run devtools:bridge）。
 * 默认监听 ws://127.0.0.1:9229，仅绑定本机回环地址。
 */
import WebSocket, { WebSocketServer } from 'ws';

const OPEN = WebSocket.OPEN;
import { DevToolsRemoteBridge } from '../dist/oh-devtools/src/remote-bridge.js';

const host = process.env.DEVTOOLS_BRIDGE_HOST || '127.0.0.1';
const port = Number(process.env.DEVTOOLS_BRIDGE_PORT || 9229);
const wss = new WebSocketServer({ host, port });

wss.on('connection', (socket) => {
  let listener = null;
  const transport = {
    send(message) {
      if (socket.readyState === OPEN) socket.send(message);
    },
    onMessage(handler) {
      const onMessage = (data) => handler(data.toString());
      socket.on('message', onMessage);
      listener = () => socket.off('message', onMessage);
      return listener;
    },
  };
  const bridge = new DevToolsRemoteBridge(transport);
  bridge.start();
  console.log('[oh-devtools] client connected');
  socket.on('close', () => {
    bridge.stop();
    console.log('[oh-devtools] client disconnected');
  });
  socket.on('error', () => bridge.stop());
});

wss.on('listening', () => {
  console.log(`[oh-devtools] bridge listening on ws://${host}:${port}`);
});

wss.on('error', (error) => {
  console.error('[oh-devtools] bridge error:', error.message);
  process.exitCode = 1;
});

function shutdown() {
  wss.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
