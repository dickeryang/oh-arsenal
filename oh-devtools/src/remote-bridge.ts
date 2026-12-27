/**
 * OH-Arsenal Remote Debugging 协议桥
 *
 * 基于 JSON-RPC 2.0 风格的 CDP 简化协议，传输层通过 DevToolsTransport 注入，
 * 不耦合 WebSocket / hdc / HTTP 等具体通道，Node、Web 与 ArkTS 运行时均可接入。
 *
 * 支持方法：
 * - DevTools.getInfo：协议版本、库版本与方法列表
 * - DevTools.getSnapshot：当前聚合快照
 * - DevTools.getHistory：最近快照历史
 * - DevTools.clearHistory：清空快照历史
 *
 * @packageDocumentation
 */

import { DevTools, type DevToolsImpl } from './devtools';
import type { DevToolsSnapshot } from './types';
import { VERSION } from './version';

/** 远程调试协议版本 */
export const REMOTE_PROTOCOL_VERSION = '1.0';

/** 支持的方法名 */
export const DEVTOOLS_METHODS = [
  'DevTools.getInfo',
  'DevTools.getSnapshot',
  'DevTools.getHistory',
  'DevTools.clearHistory',
] as const;

export type DevToolsRpcMethod = (typeof DEVTOOLS_METHODS)[number];

export interface DevToolsRpcRequest {
  jsonrpc: '2.0';
  id: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface DevToolsRpcError {
  code: number;
  message: string;
}

export interface DevToolsRpcResponse {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: unknown;
  error?: DevToolsRpcError;
}

export interface DevToolsRpcInfo {
  name: string;
  version: string;
  protocolVersion: string;
  methods: readonly DevToolsRpcMethod[];
}

/**
 * 传输抽象：由宿主环境实现（WebSocket、hdc 端口转发、内存管道等）
 */
export interface DevToolsTransport {
  /** 发送序列化后的响应消息 */
  send(message: string): void;
  /** 注册入站消息监听，返回取消订阅函数 */
  onMessage(listener: (message: string) => void): () => void;
  /** 可选：关闭底层连接 */
  close?(): void;
}

/** 协议错误码（与 JSON-RPC 2.0 对齐） */
export const RPC_ERROR = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INTERNAL_ERROR: -32603,
} as const;

/**
 * 远程调试桥接器：将入站 RPC 请求转发到 DevTools 注册表并返回结果
 */
export class DevToolsRemoteBridge {
  private unsubscribe?: () => void;

  constructor(
    private readonly transport: DevToolsTransport,
    private readonly registry: Pick<DevToolsImpl, 'snapshot' | 'getHistory' | 'clearHistory'> = DevTools,
  ) {}

  /** 开始监听传输层消息（幂等） */
  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.transport.onMessage((raw) => {
      const response = this.handleMessage(raw);
      if (response !== undefined) {
        this.transport.send(response);
      }
    });
  }

  /** 停止监听（不关闭传输层，交由调用方管理连接生命周期） */
  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  /** 处理单条原始消息；解析失败或非法请求返回错误响应 */
  handleMessage(raw: string): string | undefined {
    let request: Partial<DevToolsRpcRequest> | null = null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed !== null && typeof parsed === 'object') {
        request = parsed as Partial<DevToolsRpcRequest>;
      }
    } catch {
      return this.errorResponse(null, RPC_ERROR.PARSE_ERROR, 'Parse error');
    }

    if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      return this.errorResponse(null, RPC_ERROR.INVALID_REQUEST, 'Invalid Request');
    }

    const id = typeof request.id === 'number' || typeof request.id === 'string' ? request.id : null;
    if (!(DEVTOOLS_METHODS as readonly string[]).includes(request.method)) {
      return this.errorResponse(id, RPC_ERROR.METHOD_NOT_FOUND, `Method not found: ${request.method}`);
    }

    try {
      const result = this.dispatch(request.method as DevToolsRpcMethod);
      return JSON.stringify({ jsonrpc: '2.0', id, result } satisfies DevToolsRpcResponse);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.errorResponse(id, RPC_ERROR.INTERNAL_ERROR, message);
    }
  }

  private dispatch(method: DevToolsRpcMethod): unknown {
    switch (method) {
      case 'DevTools.getInfo':
        return {
          name: 'oh-arsenal',
          version: VERSION,
          protocolVersion: REMOTE_PROTOCOL_VERSION,
          methods: DEVTOOLS_METHODS,
        } satisfies DevToolsRpcInfo;
      case 'DevTools.getSnapshot':
        return this.registry.snapshot() as DevToolsSnapshot;
      case 'DevTools.getHistory':
        return this.registry.getHistory();
      case 'DevTools.clearHistory':
        this.registry.clearHistory();
        return { cleared: true };
    }
  }

  private errorResponse(id: number | string | null, code: number, message: string): string {
    return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } } satisfies DevToolsRpcResponse);
  }
}
