/**
 * 待办清单示例 - Store / EventBus / Persistor
 *
 * 涉及模块：oh-state、oh-bridge、oh-persist、oh-devtools
 */

import { defineStore } from '../../oh-state/src';
import { createEventBus } from '../../oh-bridge/src';
import { createPersistor } from '../../oh-persist/src';
import { DevTools } from '../../oh-devtools/src';

export interface Todo {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;
}

export type TodoFilter = 'all' | 'active' | 'completed';

export interface TodoState extends Record<string, unknown> {
  items: Todo[];
  filter: TodoFilter;
  loading: boolean;
}

export interface TodoEvents extends Record<string, Record<string, any>> {
  'todo:added': { todo: Todo };
  'todo:toggled': { todo: Todo };
  'todo:removed': { id: string };
}

export const eventBus = createEventBus();
export const todoChannel = eventBus.channel<TodoEvents>('todo');

export const todoPersistor = createPersistor({
  adapter: 'preferences',
  key: 'todo_store',
  strategy: 'lazy',
  delay: 500,
  version: 1,
});

let idSeq = 0;
function nextId(): string {
  idSeq += 1;
  return `todo_${Date.now()}_${idSeq}`;
}

export const todoStore = defineStore<TodoState>('todo', {
  state: () => ({
    items: [],
    filter: 'all' as TodoFilter,
    loading: false,
  }),

  actions: {
    addItem(text: string) {
      const trimmed = text.trim();
      if (!trimmed) {
        return;
      }
      const todo: Todo = {
        id: nextId(),
        text: trimmed,
        done: false,
        createdAt: Date.now(),
      };
      this.state.items.unshift(todo);
      todoChannel.publish('todo:added', { todo });
      void this.persist();
    },

    toggleItem(id: string) {
      const todo = this.state.items.find((item) => item.id === id);
      if (!todo) {
        return;
      }
      todo.done = !todo.done;
      todoChannel.publish('todo:toggled', { todo });
      void this.persist();
    },

    removeItem(id: string) {
      const index = this.state.items.findIndex((item) => item.id === id);
      if (index === -1) {
        return;
      }
      this.state.items.splice(index, 1);
      todoChannel.publish('todo:removed', { id });
      void this.persist();
    },

    setFilter(filter: TodoFilter) {
      this.state.filter = filter;
      void this.persist();
    },

    clearCompleted() {
      const remaining = this.state.items.filter((item) => !item.done);
      this.state.items.forEach((item) => {
        if (item.done) {
          todoChannel.publish('todo:removed', { id: item.id });
        }
      });
      this.state.items = remaining;
      void this.persist();
    },

    async loadPersisted() {
      this.state.loading = true;
      try {
        await this.load();
      } finally {
        this.state.loading = false;
      }
    },
  },

  getters: {
    filteredItems(): Todo[] {
      switch (this.state.filter) {
        case 'active':
          return this.state.items.filter((item) => !item.done);
        case 'completed':
          return this.state.items.filter((item) => item.done);
        default:
          return this.state.items.slice();
      }
    },
    activeCount(): number {
      return this.state.items.filter((item) => !item.done).length;
    },
    completedCount(): number {
      return this.state.items.filter((item) => item.done).length;
    },
    totalCount(): number {
      return this.state.items.length;
    },
  },

  persist: {
    adapter: 'preferences',
    key: 'todo_store',
    strategy: 'lazy',
    delay: 500,
    version: 1,
    persistor: (cfg) => createPersistor(cfg),
  },

  history: { maxSize: 50 },
});

DevTools.registerStore('todo', todoStore);
DevTools.registerEventBus('todo', eventBus);
DevTools.registerPersistor('todo', todoPersistor);
