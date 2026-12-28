/**
 * 计数器示例 - Store 定义
 *
 * 使用 oh-state 的 defineStore + oh-persist 的 createPersistor，
 * 并通过 persist.persistor 工厂将真实持久化器注入 Store，
 * 使 store.persist() / store.load() 具备实际读写能力；
 * persist.strategy='lazy' 时状态变更由 Store 自动合并并延迟持久化，无需在 action 中手动调用。
 *
 * 注意：oh-persist 的 PreferencesAdapter 当前为内存实现，
 * 在 HarmonyOS 设备上可替换为 @ohos.data.preferences 适配实现。
 */

import { defineStore } from '../../oh-state/src';
import { createPersistor } from '../../oh-persist/src';
import { DevTools } from '../../oh-devtools/src';

export interface CounterState extends Record<string, unknown> {
  count: number;
}

export const counterPersistor = createPersistor({
  adapter: 'preferences',
  key: 'counter_store',
  strategy: 'lazy',
  delay: 500,
  version: 1,
});

export const counterStore = defineStore<CounterState>('counter', {
  state: () => ({
    count: 0,
  }),

  actions: {
    increment() {
      this.state.count++;
    },

    decrement() {
      this.state.count--;
    },

    reset() {
      this.state.count = 0;
    },

    async loadPersisted() {
      await this.load();
    },
  },

  getters: {
    isPositive() {
      return this.state.count > 0;
    },
    isNegative() {
      return this.state.count < 0;
    },
    double() {
      return this.state.count * 2;
    },
  },

  persist: {
    adapter: 'preferences',
    key: 'counter_store',
    strategy: 'lazy',
    delay: 500,
    version: 1,
    // 复用同一个 Persistor 实例，确保 DevTools 观测到的统计与 Store 实际写入一致
    persistor: () => counterPersistor,
  },

  // 启用状态历史：支持撤销/重做
  history: { maxSize: 50 },
});

DevTools.registerStore('counter', counterStore);
DevTools.registerPersistor('counter', counterPersistor);
