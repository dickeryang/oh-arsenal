import { DevToolsImpl, type StoreLike } from '../src/devtools';
import {
  DevToolsRemoteBridge,
  DEVTOOLS_METHODS,
  REMOTE_PROTOCOL_VERSION,
  RPC_ERROR,
  type DevToolsRpcResponse,
  type DevToolsTransport,
} from '../src/remote-bridge';
import { VERSION } from '../src/version';

function createMemoryTransport(): DevToolsTransport & {
  sent: string[];
  receive(raw: string): void;
  listenerCount(): number;
} {
  const listeners: Array<(message: string) => void> = [];
  const sent: string[] = [];
  return {
    sent,
    receive(raw: string) {
      for (const listener of [...listeners]) listener(raw);
    },
    listenerCount() {
      return listeners.length;
    },
    send(message: string) {
      sent.push(message);
    },
    onMessage(listener: (message: string) => void) {
      listeners.push(listener);
      return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
      };
    },
  };
}

function lastResponse(transport: { sent: string[] }): DevToolsRpcResponse {
  return JSON.parse(transport.sent[transport.sent.length - 1]) as DevToolsRpcResponse;
}

function request(id: number | string, method: string): string {
  return JSON.stringify({ jsonrpc: '2.0', id, method });
}

class MockStore implements StoreLike {
  constructor(public state: Record<string, unknown>) {}
  getActions(): string[] { return []; }
  getGetters(): string[] { return []; }
  getSubscriberCount(): number { return 0; }
  subscribe(): () => void { return () => {}; }
}

describe('DevToolsRemoteBridge', () => {
  let registry: DevToolsImpl;
  let transport: ReturnType<typeof createMemoryTransport>;
  let bridge: DevToolsRemoteBridge;

  beforeEach(() => {
    registry = new DevToolsImpl({ enabled: true });
    registry.registerStore('counter', new MockStore({ count: 7 }));
    transport = createMemoryTransport();
    bridge = new DevToolsRemoteBridge(transport, registry);
    bridge.start();
  });

  afterEach(() => {
    bridge.stop();
    registry.dispose();
  });

  it('should respond with protocol info', () => {
    transport.receive(request(1, 'DevTools.getInfo'));
    expect(lastResponse(transport)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: {
        name: 'oh-arsenal',
        version: VERSION,
        protocolVersion: REMOTE_PROTOCOL_VERSION,
        methods: DEVTOOLS_METHODS,
      },
    });
  });

  it('should return aggregated snapshot', () => {
    transport.receive(request(2, 'DevTools.getSnapshot'));
    const res = lastResponse(transport);
    expect(res.error).toBeUndefined();
    const snapshot = res.result as { modules: { state?: Array<{ name: string; state: Record<string, unknown> }> }; registeredModules: string[] };
    expect(snapshot.registeredModules).toContain('state');
    expect(snapshot.modules.state?.[0].name).toBe('counter');
    expect(snapshot.modules.state?.[0].state).toEqual({ count: 7 });
  });

  it('should expose and clear snapshot history', () => {
    transport.receive(request(3, 'DevTools.getHistory'));
    expect(Array.isArray(lastResponse(transport).result)).toBe(true);

    transport.receive(request(4, 'DevTools.clearHistory'));
    expect(lastResponse(transport).result).toEqual({ cleared: true });

    transport.receive(request(5, 'DevTools.getHistory'));
    expect(lastResponse(transport).result).toEqual([]);
  });

  it('should return parse error for invalid JSON', () => {
    transport.receive('{bad json');
    expect(lastResponse(transport)).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: RPC_ERROR.PARSE_ERROR, message: 'Parse error' },
    });
  });

  it('should return invalid request for non-RPC payload', () => {
    transport.receive(JSON.stringify({ method: 'DevTools.getInfo' }));
    expect(lastResponse(transport).error?.code).toBe(RPC_ERROR.INVALID_REQUEST);
  });

  it('should return method not found with original id', () => {
    transport.receive(request('abc', 'Runtime.evaluate'));
    expect(lastResponse(transport)).toEqual({
      jsonrpc: '2.0',
      id: 'abc',
      error: { code: RPC_ERROR.METHOD_NOT_FOUND, message: 'Method not found: Runtime.evaluate' },
    });
  });

  it('should start idempotently and stop unsubscribing', () => {
    bridge.start();
    bridge.start();
    expect(transport.listenerCount()).toBe(1);
    transport.receive(request(6, 'DevTools.getInfo'));
    expect(transport.sent).toHaveLength(1);

    bridge.stop();
    expect(transport.listenerCount()).toBe(0);
    transport.receive(request(7, 'DevTools.getInfo'));
    expect(transport.sent).toHaveLength(1);
  });

  it('should return internal error when registry dispatch throws', () => {
    const faulty = new DevToolsRemoteBridge(transport, {
      snapshot: () => { throw new Error('snapshot boom'); },
      getHistory: () => [],
      clearHistory: () => {},
    });
    const response = JSON.parse(faulty.handleMessage(request(8, 'DevTools.getSnapshot'))!) as DevToolsRpcResponse;
    expect(response.id).toBe(8);
    expect(response.error?.code).toBe(RPC_ERROR.INTERNAL_ERROR);
    expect(response.error?.message).toBe('snapshot boom');
  });
});
