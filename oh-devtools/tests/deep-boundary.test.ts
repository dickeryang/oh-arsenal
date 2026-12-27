import { DevToolsImpl, type StoreLike } from '../src/devtools';
import { DevToolsRemoteBridge, RPC_ERROR, type DevToolsRpcResponse } from '../src/remote-bridge';

class MockStore implements StoreLike {
  constructor(public state: Record<string, unknown>) {}
  getActions(): string[] { return ['inc']; }
  getGetters(): string[] { return []; }
}

describe('DevTools 深度边界测试', () => {
  it('dispose 后重复 dispose 幂等，且不能再注册新模块', () => {
    const tools = new DevToolsImpl({ enabled: true });
    tools.registerStore('s1', new MockStore({ count: 1 }));
    expect(tools.snapshot().modules.state).toHaveLength(1);
    tools.dispose();
    tools.dispose();
    expect(tools.snapshot().registeredModules).toEqual([]);

    tools.registerStore('s2', new MockStore({ count: 2 }));
    expect(tools.snapshot().modules.state).toBeUndefined(); // dispose 后应保持空快照
  });

  it('autoRefresh 定时通知、configure 切换与 maxHistory 环形上限', async () => {
    const tools = new DevToolsImpl({ enabled: true, autoRefreshInterval: 15, maxHistory: 3 });
    let notifications = 0;
    const off = tools.subscribe(() => { notifications++; });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(notifications).toBeGreaterThan(0);

    tools.configure({ autoRefreshInterval: 0 });
    const afterStop = notifications;
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(notifications).toBe(afterStop);

    for (let i = 0; i < 5; i++) tools.snapshot();
    expect(tools.getHistory()).toHaveLength(3);
    off();
    tools.dispose();
  });

  it('远程 RPC 批处理多条请求，id 与响应一一对齐', () => {
    const tools = new DevToolsImpl({ enabled: true });
    const bridge = new DevToolsRemoteBridge({
      send: () => {},
      onMessage: () => () => {},
    }, tools);
    const responses = [
      bridge.handleMessage(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'DevTools.getInfo' })),
      bridge.handleMessage(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'DevTools.getSnapshot' })),
      bridge.handleMessage('bad'),
      bridge.handleMessage(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'DevTools.clearHistory' })),
    ].map((raw) => JSON.parse(raw!) as DevToolsRpcResponse);

    expect(responses.map((r) => r.id)).toEqual([1, 2, null, 4]);
    expect(responses[0].result).toBeDefined();
    expect(responses[2].error?.code).toBe(RPC_ERROR.PARSE_ERROR);
    expect(responses[3].result).toEqual({ cleared: true });
    tools.dispose();
  });
});
