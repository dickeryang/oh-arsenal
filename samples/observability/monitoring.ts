/**
 * 可观测性与远程调试示例
 *
 * 涉及模块：oh-core（Profiler / ErrorBoundary / ReporterCenter / StabilityMonitor）、
 * oh-devtools（DevToolsImpl / DevToolsRemoteBridge）与四模块快照注册。
 *
 * 展示性能计时与告警、错误边界恢复、崩溃报告分发、稳定操作上下文，
 * 以及通过 JSON-RPC 2.0 协议向 Chrome DevTools 扩展暴露聚合快照。
 */

import { ProfilerImpl } from '../../oh-core/src/profiler';
import { ErrorBoundary } from '../../oh-core/src/error-boundary';
import { ReporterCenterImpl } from '../../oh-core/src/reporter-center';
import { StabilityMonitor } from '../../oh-core/src/stability-monitor';
import { DevToolsImpl } from '../../oh-devtools/src/devtools';
import {
  DevToolsRemoteBridge,
  DEVTOOLS_METHODS,
  type DevToolsRpcResponse,
  type DevToolsTransport,
} from '../../oh-devtools/src/remote-bridge';
import { Container } from '../../oh-inject/src/container';
import { createEventBus } from '../../oh-bridge/src/event-bus';
import { createPersistor } from '../../oh-persist/src';
import { defineStore } from '../../oh-state/src/store';
import type { ErrorReport } from '../../oh-core/src/types';

interface HealthState {
  status: string;
  requests: number;
}

export const profiler = new ProfilerImpl({ defaultThreshold: 100, maxRecords: 50 });
export const reporterCenter = new ReporterCenterImpl();
export const handledReports: ErrorReport[] = [];

reporterCenter.register({
  name: 'sample-memory-reporter',
  priority: 1,
  handler: (report) => { handledReports.push(report); },
});

export const errorBoundary = new ErrorBoundary({
  module: 'state',
  logOnError: false,
  recovery: () => true,
  reporter: (report) => { void reporterCenter.dispatch(report); },
});

export const stabilityMonitor = new StabilityMonitor({
  enabled: true,
  logOnError: false,
  captureUncaughtException: false,
  captureUnhandledRejection: false,
  recordOperations: true,
  // 隔离全局错误源，避免示例验证影响 Node 进程
  errorSource: { capture: () => () => {} },
});

export const container = new Container();
container.register('env', () => 'production', 'singleton');

export const eventBus = createEventBus();
export const healthPersistor = createPersistor({
  adapter: 'preferences',
  key: 'observability_health',
  strategy: 'immediate',
});

export const healthStore = defineStore<HealthState>('health', {
  state: () => ({ status: 'ok', requests: 0 }),
  actions: {
    handleRequest() {
      this.state.requests += 1;
      this.state.status = 'busy';
    },
    failOnce() {
      throw new Error('sample-request-failed');
    },
  },
  getters: {
    isHealthy(): boolean {
      return this.state.status === 'ok';
    },
  },
  profiler,
  onError: (error, action) => {
    errorBoundary.report(error, { operation: action });
  },
  persist: {
    adapter: 'preferences',
    key: 'observability_health',
    strategy: 'immediate',
    persistor: () => healthPersistor,
  },
});

export const devTools = new DevToolsImpl({ enabled: true });
devTools.registerContainer('main', container);
devTools.registerStore('health', healthStore);
devTools.registerEventBus('global', eventBus);
devTools.registerPersistor('health', healthPersistor);
devTools.registerProfiler(profiler);

/** 内存传输层（真实设备可替换为 WebSocket / hdc 端口转发） */
export function createMemoryTransport(): DevToolsTransport & { sent: string[]; receive(raw: string): void } {
  const listeners: Array<(message: string) => void> = [];
  const sent: string[] = [];
  return {
    sent,
    receive(raw: string) { listeners.forEach((fn) => fn(raw)); },
    send(message: string) { sent.push(message); },
    onMessage(listener: (message: string) => void) {
      listeners.push(listener);
      return () => {
        const idx = listeners.indexOf(listener);
        if (idx >= 0) listeners.splice(idx, 1);
      };
    },
  };
}

export interface ObservabilityScenarioResult {
  protocolVersion: string;
  methods: readonly string[];
  snapshotModules: string[];
  recoveredEmpty: boolean;
  reportMessages: string[];
  crashOperations: string[];
  requestDurationRecorded: boolean;
}

/** 运行端到端场景，供 samples/verify-demos.ts 断言 */
export async function runObservabilityScenario(): Promise<ObservabilityScenarioResult> {
  stabilityMonitor.start();
  stabilityMonitor.recordOperation('before-request', 'state');

  // 1. Profiler 计时 + Store 错误上报
  profiler.time('sample:handleRequest', 'state', () => healthStore.callAction('handleRequest'));
  expectActionThrows(() => healthStore.callAction('failOnce'));
  await Promise.resolve();

  // 2. ErrorBoundary 恢复并分发到 ReporterCenter
  const recovered = await errorBoundary.guardAsync(async () => {
    throw new Error('recovered-by-boundary');
  }, { operation: 'sample:async-op' });

  // 3. StabilityMonitor 崩溃报告附带最近操作
  stabilityMonitor.captureError(new Error('sample-crash'), { module: 'state' });
  const crash = stabilityMonitor.getRecentReports()[0];

  // 4. DevTools 远程 RPC 快照
  const transport = createMemoryTransport();
  const bridge = new DevToolsRemoteBridge(transport, devTools);
  bridge.start();
  transport.receive(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'DevTools.getInfo' }));
  transport.receive(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'DevTools.getSnapshot' }));
  const info = JSON.parse(transport.sent[0]) as DevToolsRpcResponse;
  const snapshot = JSON.parse(transport.sent[1]) as DevToolsRpcResponse;
  bridge.stop();

  const infoResult = info.result as { protocolVersion: string; methods: readonly string[] };
  const snapResult = snapshot.result as { registeredModules: string[] };

  return {
    protocolVersion: infoResult.protocolVersion,
    methods: infoResult.methods,
    snapshotModules: snapResult.registeredModules,
    recoveredEmpty: recovered === undefined,
    reportMessages: handledReports.map((r) => r.message),
    crashOperations: crash?.recentOperations?.map((op) => op.name) ?? [],
    requestDurationRecorded: profiler.getStat('sample:handleRequest') !== undefined,
  };
}

function expectActionThrows(fn: () => void): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error('Expected sample action to throw');
}

export function disposeObservabilitySample(): void {
  stabilityMonitor.dispose();
  errorBoundary.dispose();
  reporterCenter.dispose();
  profiler.dispose();
  devTools.dispose();
}

export { DEVTOOLS_METHODS };
