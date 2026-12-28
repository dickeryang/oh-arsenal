/**
 * 示例验证入口（Node 环境可直接运行，不依赖 DevEco Studio / 模拟器）
 *
 * 依次运行 counter / todo-list / e-commerce 三个示例的 Store 逻辑，
 * 验证状态变更、getters、事件总线、依赖注入、持久化与 DevTools 快照。
 *
 * 运行：
 *   node node_modules/typescript/bin/tsc -p samples/tsconfig.json
 *   node .demo-dist/samples/verify-demos.js
 */

import assert from 'assert';
import { DevTools } from '../oh-devtools/src';
import { counterStore } from './counter/store';
import { todoStore, todoChannel, type Todo } from './todo-list/store';
import {
  productStore,
  cartStore,
  orderStore,
  cartChannel,
  orderChannel,
  type Product,
  type Order,
} from './e-commerce/store';
import { container, CartRepository } from './e-commerce/repositories';
import { runEnterpriseScenario, disposeEnterpriseSample } from './enterprise-config/config';
import { runObservabilityScenario, disposeObservabilitySample, healthStore, DEVTOOLS_METHODS } from './observability/monitoring';
import { runAdvancedScenario, disposeAdvancedSample, profileStore } from './advanced-patterns/patterns';

function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve().then(fn).then(() => {
    console.log(`  [PASS] ${name}`);
  });
}

async function main(): Promise<void> {
  try {
    await runAllSamples();
  } finally {
    // 无论成功或失败都清理延迟持久化定时器与示例资源
    await Promise.all([
      counterStore.clear(),
      todoStore.clear(),
      cartStore.clear(),
      healthStore.clear(),
      profileStore.clear(),
    ]);
    disposeEnterpriseSample();
    disposeObservabilitySample();
    disposeAdvancedSample();
    DevTools.dispose();
  }
  console.log('\n全部示例验证通过！');
}

async function runAllSamples(): Promise<void> {
  console.log('=== 1. counter 示例 ===');
  await check('increment / decrement / reset + getters', () => {
    counterStore.callAction('increment');
    counterStore.callAction('increment');
    assert.strictEqual(counterStore.state.count, 2);
    assert.strictEqual(counterStore.getGetter('double'), 4);
    assert.strictEqual(counterStore.getGetter('isPositive'), true);
    counterStore.callAction('decrement');
    assert.strictEqual(counterStore.state.count, 1);
    counterStore.callAction('reset');
    assert.strictEqual(counterStore.state.count, 0);
  });
  await check('history undo / redo', async () => {
    counterStore.callAction('increment');
    counterStore.callAction('increment');
    // 历史快照在微任务中合并推入（同一轮两次 increment 合并为一个快照）
    await Promise.resolve();
    assert.strictEqual(counterStore.canUndo(), true);
    counterStore.undo();
    assert.strictEqual(counterStore.state.count, 0);
    counterStore.redo();
    assert.strictEqual(counterStore.state.count, 2);
  });
  await check('persist / load', async () => {
    counterStore.state.count = 42;
    await counterStore.persist();
    // 直接修改响应式状态模拟应用重启前的内存态（不触发自动持久化）
    counterStore.state.count = 0;
    await counterStore.callAction('loadPersisted');
    assert.strictEqual(counterStore.state.count, 42);
  });

  console.log('=== 2. todo-list 示例 ===');
  const added: string[] = [];
  const removed: string[] = [];
  todoChannel.subscribe('todo:added', (e) => { added.push(e.todo.text); });
  todoChannel.subscribe('todo:removed', (e) => { removed.push(e.id); });
  await check('addItem + 事件发布', () => {
    todoStore.callAction('addItem', '学习 oh-state');
    todoStore.callAction('addItem', '  完成示例  ');
    todoStore.callAction('addItem', '   ');
    assert.strictEqual(todoStore.getGetter('totalCount'), 2);
    assert.strictEqual(added[0], '学习 oh-state');
    assert.strictEqual(added[1], '完成示例');
  });
  await check('toggleItem + getters 筛选', () => {
    const first = (todoStore.getGetter('filteredItems') as Todo[])[0];
    todoStore.callAction('toggleItem', first.id);
    assert.strictEqual(todoStore.getGetter('activeCount'), 1);
    assert.strictEqual(todoStore.getGetter('completedCount'), 1);
    todoStore.callAction('setFilter', 'completed');
    assert.strictEqual((todoStore.getGetter('filteredItems') as Todo[]).length, 1);
    todoStore.callAction('setFilter', 'all');
  });
  await check('removeItem + clearCompleted + 持久化', async () => {
    const active = (todoStore.getGetter('filteredItems') as Todo[]).find((t) => !t.done)!;
    todoStore.callAction('removeItem', active.id);
    assert.strictEqual(removed.length, 1);
    todoStore.callAction('clearCompleted');
    assert.strictEqual(todoStore.getGetter('totalCount'), 0);
    await todoStore.persist();
    todoStore.state.items.push({ id: 'tmp', text: '未持久化', done: false, createdAt: 0 });
    await todoStore.callAction('loadPersisted');
    assert.strictEqual(todoStore.getGetter('totalCount'), 0);
  });

  console.log('=== 3. e-commerce 示例 ===');
  const cartUpdates: number[] = [];
  let createdOrder: Order | null = null;
  cartChannel.subscribe('cart:updated', (e) => { cartUpdates.push(e.itemCount); });
  orderChannel.subscribe('order:created', (e) => {
    createdOrder = e.order;
  });
  await check('DI ProductRepository + fetchProducts', async () => {
    await productStore.callAction('fetchProducts');
    assert.strictEqual(productStore.state.products.length, 6);
    assert.strictEqual((productStore.getGetter('featuredProducts') as Product[]).length, 3);
    assert.strictEqual(productStore.state.loading, false);
  });
  await check('cart add / update / remove + 持久化', async () => {
    const p = productStore.state.products[0];
    cartStore.callAction('addItem', p);
    cartStore.callAction('addItem', p);
    assert.strictEqual(cartStore.getGetter('itemCount'), 2);
    assert.strictEqual(cartStore.getGetter('totalPrice'), p.price * 2);
    cartStore.callAction('updateQuantity', p.id, 3);
    assert.strictEqual(cartStore.getGetter('itemCount'), 3);
    assert.ok(cartUpdates.length >= 3);
    assert.strictEqual(container.resolve<CartRepository>('cartRepo').getLastSnapshot().length, 1);
    await cartStore.persist();
    cartStore.state.items = [];
    await cartStore.callAction('loadPersisted');
    assert.strictEqual(cartStore.state.items.length, 1);
    assert.strictEqual(cartStore.state.items[0].quantity, 3);
  });
  await check('createOrder 联动清空购物车 + 事件广播', async () => {
    const expectedTotal = cartStore.getGetter('totalPrice') as number;
    const order = await orderStore.callAction('createOrder') as Order;
    assert.ok(order);
    assert.strictEqual(order.total, expectedTotal);
    assert.strictEqual(cartStore.getGetter('itemCount'), 0);
    assert.strictEqual(createdOrder, order);
    assert.strictEqual(orderStore.getGetter('latestOrder'), order);
  });

  console.log('=== 4. DevTools 快照 ===');
  await check('四模块均已注册', () => {
    const snap = DevTools.snapshot();
    assert.ok((snap.modules.state?.length ?? 0) >= 5);
    assert.ok(snap.modules.inject !== undefined);
    assert.ok(snap.modules.bridge !== undefined);
    assert.ok((snap.modules.persist?.length ?? 0) >= 3);
    console.log(`  已注册模块: ${snap.registeredModules.join(', ')}`);
  });

  console.log('=== 5. enterprise-config 示例 ===');
  await check('配置分层 / 开关 / AB / 远程回退 / 安全审计', async () => {
    const result = await runEnterpriseScenario();
    assert.strictEqual(result.apiUrl, 'https://api.example.com');
    assert.strictEqual(result.apiTimeout, 3000);
    assert.strictEqual(result.checkoutEnabled, true);
    assert.strictEqual(result.adminConsoleEnabled, true);
    assert.strictEqual(result.variant, 'control');
    assert.strictEqual(result.fallbackLimit, 256);
    assert.strictEqual(result.remoteLimit, 1024);
    assert.strictEqual(result.allowedDoc, 'public-content');
    assert.strictEqual(result.deniedDoc, true);
  });

  console.log('=== 6. observability 示例 ===');
  await check('Profiler / ErrorBoundary / ReporterCenter / StabilityMonitor / 远程 RPC', async () => {
    const result = await runObservabilityScenario();
    assert.strictEqual(result.protocolVersion, '1.0');
    assert.deepStrictEqual(result.methods, DEVTOOLS_METHODS);
    assert.ok(result.snapshotModules.includes('state'));
    assert.ok(result.snapshotModules.includes('profiler'));
    assert.strictEqual(result.recoveredEmpty, true);
    assert.ok(result.reportMessages.includes('recovered-by-boundary'));
    assert.ok(result.reportMessages.includes('sample-request-failed'));
    assert.ok(result.crashOperations.includes('before-request'));
    assert.strictEqual(result.requestDurationRecorded, true);
  });

  console.log('=== 7. advanced-patterns 示例 ===');
  await check('条件注入 / 回放中间件过滤 / 组合持久化 / 装饰器多实例', async () => {
    const result = await runAdvancedScenario();
    assert.strictEqual(result.storageProvider, 'remote-storage');
    assert.strictEqual(result.doubled, 8);
    assert.strictEqual(result.lazyLoaded, 'analytics-ready');
    assert.deepStrictEqual(result.dynamicPlugin, { id: 'loaded:analytics-plugin@1.0' });
    assert.deepStrictEqual(result.replayedAndLive, [6, 10]);
    assert.strictEqual(result.persistedEvents, 2);
    assert.deepStrictEqual(result.listenerReceived, [6, 10]);
    assert.ok(result.encryptedRaw?.startsWith('ENC:'));
    assert.ok(!(result.encryptedRaw ?? '').includes('super-secret'));
    assert.strictEqual(result.migratedName, 'bob:0');
    assert.ok(result.historyCount >= 2);
  });

}

main().catch((error) => {
  console.error('示例验证失败:', error);
  process.exitCode = 1;
});
