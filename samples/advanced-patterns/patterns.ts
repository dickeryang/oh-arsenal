/**
 * 进阶模式示例
 *
 * 覆盖 v0.3.x ~ v0.4.0 的高级能力：
 * - 条件注入 / 异步懒加载 / 动态模块加载 / 工厂装饰器组合
 * - 事件回放 + 中间件 + 过滤链 + 事件持久化审计
 * - 敏感数据脱敏 + 字段过滤 + 版本迁移 + 内置加密的组合持久化
 * - Store 历史 + 跨标签页同步 + @Subscribe 装饰器组件生命周期
 */

import { Container, memoizeFactory, validateFactory, wrapFactoryErrors } from '../../oh-inject/src';
import { createEventBus, createInMemoryEventStore, Subscribe } from '../../oh-bridge/src';
import { createPersistor } from '../../oh-persist/src';
import { AdapterFactory } from '../../oh-persist/src/adapter';
import { createSensitiveDataPlugin } from '../../oh-persist/src/sensitive-data-plugin';
import { createFieldFilterPlugin, createMigrationPlugin } from '../../oh-persist/src/builtin-plugins';
import { defineStore } from '../../oh-state/src/store';
import { createSyncManager } from '../../oh-state/src/sync-manager';
import { createMemoryEventTarget, createMemoryStorage, createStorageEventBridge } from '../../oh-state/src/storage-event-bridge';

/** 1. 条件注入 + 懒加载 + 动态模块 + 工厂组合 */
export const advancedContainer = new Container({
  dynamicModule: {
    loader: {
      // ModuleLoader 返回命名空间对象时自动提取 default 导出
      load: async (moduleId: string) => ({ default: { id: `loaded:${moduleId}` } }),
    },
    retryCount: 1,
  },
});

const doubleFactory = wrapFactoryErrors(
  validateFactory(
    memoizeFactory((args?: Record<string, any>) => ({ value: Number(args?.n) * 2 })),
    (args) => typeof args?.n === 'number' && args.n > 0
  ),
  'double'
);

advancedContainer.register('env', () => 'production', 'singleton');
advancedContainer.register('double', (args?: Record<string, any>) => doubleFactory(args), 'transient');
advancedContainer.registerConditional<string>(
  'storage',
  (c) => c.resolve<string>('env') === 'production',
  () => 'remote-storage',
  'singleton',
  [],
  0
);
advancedContainer.registerConditional<string>('storage', () => true, () => 'local-storage', 'singleton', [], 1);
advancedContainer.registerLazy<string>('heavy-analytics', async () => 'analytics-ready', 'singleton');
advancedContainer.registerDynamic<{ id: string }>('analytics-plugin', 'analytics-plugin@1.0', 'singleton');

/** 2. 回放 + 中间件 + 过滤链 + 内存审计存储 */
export interface AuditEvents {
  'audit:hit': { seq: number };
}

export const auditEventStore = createInMemoryEventStore({ maxSize: 20 });
export const advancedBus = createEventBus();
export const auditChannel = advancedBus.channel<AuditEvents>('audit', {
  replay: { enabled: true, maxSize: 10 },
  eventPersistence: { enabled: true, store: auditEventStore },
});

auditChannel.useMiddleware('normalize', (ctx) => {
  ctx.payload = { seq: (ctx.payload as { seq: number }).seq * 2 };
});
auditChannel.addFilter('even-only', (payload) => (payload as { seq: number }).seq % 2 === 0);

/** 3. 脱敏 + 过滤 + 迁移 + 加密的组合持久化 */
export const secureStorage = new Map<string, string | Uint8Array>();
AdapterFactory.register('custom', {
  async set(k: string, v: string | Uint8Array) { secureStorage.set(k, v); },
  async get(k: string) { return secureStorage.get(k) ?? null; },
  async delete(k: string) { secureStorage.delete(k); },
  async has(k: string) { return secureStorage.has(k); },
  async clear() { secureStorage.clear(); },
});

export const securePersistor = createPersistor({
  adapter: 'custom',
  key: 'secure_profile',
  strategy: 'immediate',
  encrypt: true,
  encryptionKey: 'sample-key',
  cipher: {
    encrypt: (data) => `ENC:${String(data)}`,
    decrypt: (data) => String(data).replace(/^ENC:/, ''),
  },
  plugins: [
    createSensitiveDataPlugin({ rules: [{ pattern: 'token', strategy: 'mask' }] }),
    createFieldFilterPlugin({ omit: ['temp'] }),
    createMigrationPlugin({ version: 2, migrate: (state) => ({ ...state, migrated: true }) }),
  ],
});

/** 4. Store 历史 + 跨标签页同步 */
export interface ProfileState {
  name: string;
  token: string;
  counter: number;
  temp: number;
}

export const syncManager = createSyncManager({
  bridge: createStorageEventBridge({
    storage: createMemoryStorage(),
    eventTarget: createMemoryEventTarget(),
    storageKey: 'oh-arsenal:advanced-sample',
  }),
});

export const profileStore = defineStore<ProfileState>('profile', {
  state: () => ({ name: 'alice', token: 'abcdef', counter: 0, temp: 99 }),
  actions: {
    rename(name: string) { this.state.name = name; },
    bump() { this.state.counter += 1; },
    async loadPersisted() { await this.load(); },
  },
  getters: {
    label(): string { return `${this.state.name}:${this.state.counter}`; },
  },
  history: { maxSize: 20 },
  sync: { manager: syncManager },
  persist: {
    adapter: 'file',
    key: 'secure_profile',
    strategy: 'immediate',
    persistor: () => securePersistor,
  },
});

/** 5. @Subscribe 装饰器组件（多实例各自接收事件，销毁时全量退订） */
export class ProfileListener {
  readonly received: number[] = [];
  prefix = 'listener';

  @Subscribe(auditChannel, 'audit:hit')
  onHit(payload: { seq: number }): void {
    this.received.push(payload.seq);
  }

  aboutToAppear(): void {
    // 组件挂载时由装饰器登记实例
  }

  aboutToDisappear(): void {
    // 组件销毁时由装饰器取消订阅
  }
}

export interface AdvancedScenarioResult {
  storageProvider: string;
  doubled: number;
  lazyLoaded: string;
  dynamicPlugin: { id: string };
  replayedAndLive: number[];
  persistedEvents: number;
  listenerReceived: number[];
  encryptedRaw: string | undefined;
  migratedName: string;
  historyCount: number;
}

/** 运行端到端场景，供 samples/verify-demos.ts 断言 */
export async function runAdvancedScenario(): Promise<AdvancedScenarioResult> {
  // DI
  const storageProvider = advancedContainer.resolve<string>('storage');
  const doubled = advancedContainer.resolveWithArgs<{ value: number }>('double', { n: 4 }).value;
  const lazyLoaded = await advancedContainer.resolveAsync<string>('heavy-analytics');
  const dynamicPlugin = await advancedContainer.resolveDynamic<{ id: string }>('analytics-plugin');

  // 事件：创建多实例组件 → 发布 3（转换为 6）→ 新订阅者回放 → 发布 5（转换为 10）
  const listenerA = new ProfileListener();
  const listenerB = new ProfileListener();
  listenerA.aboutToAppear();
  listenerB.aboutToAppear();
  void listenerA.onHit;
  void listenerB.onHit;
  auditChannel.publish('audit:hit', { seq: 3 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  auditChannel.subscribe('audit:hit', (p) => { void p; }, { replay: true });
  await new Promise((resolve) => setTimeout(resolve, 5));
  auditChannel.publish('audit:hit', { seq: 5 });
  await new Promise((resolve) => setTimeout(resolve, 5));

  const listenerReceived = listenerA.received.slice();
  const multiInstanceOk = listenerB.received.length === listenerReceived.length;
  listenerA.aboutToDisappear();
  listenerB.aboutToDisappear();
  if (!multiInstanceOk) throw new Error('Multi-instance @Subscribe delivery mismatch');

  // 持久化：脱敏 + 过滤 + 加密（含非加密插件时内置 cipher 仍生效）
  profileStore.callAction('rename', 'bob');
  await profileStore.persist();
  const encryptedRaw = secureStorage.get('secure_profile') !== undefined
    ? String(secureStorage.get('secure_profile'))
    : undefined;
  await profileStore.callAction('loadPersisted');
  const migratedName = profileStore.getGetter('label') as string;

  return {
    storageProvider,
    doubled,
    lazyLoaded,
    dynamicPlugin,
    replayedAndLive: auditChannel.getRecordedEvents().map((e) => e.payload.seq),
    persistedEvents: await auditChannel.countPersistedEvents() ?? 0,
    listenerReceived,
    encryptedRaw,
    migratedName,
    historyCount: profileStore.historyCount(),
  };
}

export function disposeAdvancedSample(): void {
  advancedContainer.clear();
  advancedBus.clear();
  syncManager.dispose();
  AdapterFactory.clear();
}
