/**
 * 待办清单示例页面（ArkUI / ArkTS）
 *
 * 知识点：
 * - store.subscribe 驱动 @State 刷新 UI
 * - @Subscribe 装饰器订阅 Channel 事件（自动管理生命周期）
 * - getters 派生筛选列表与计数
 */

import { Subscribe } from '../../oh-bridge/src';
import { todoStore, todoChannel, Todo, TodoFilter } from './store';

@Entry
@Component
struct TodoListPage {
  @State items: Todo[] = [];
  @State filter: TodoFilter = 'all';
  @State activeCount: number = 0;
  @State completedCount: number = 0;
  @State newTodoText: string = '';
  @State lastEvent: string = '';
  private unsubscribe: (() => void) | null = null;

  aboutToAppear(): void {
    this.unsubscribe = todoStore.subscribe((state) => {
      this.items = todoStore.getGetter('filteredItems') as Todo[];
      this.filter = state.filter;
      this.activeCount = todoStore.getGetter('activeCount') as number;
      this.completedCount = todoStore.getGetter('completedCount') as number;
    }, { immediate: true });
    void todoStore.callAction('loadPersisted');
  }

  aboutToDisappear(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  @Subscribe(todoChannel, 'todo:added')
  onTodoAdded(event: { todo: Todo }) {
    this.lastEvent = `已添加: ${event.todo.text}`;
  }

  @Subscribe(todoChannel, 'todo:toggled')
  onTodoToggled(event: { todo: Todo }) {
    this.lastEvent = `已${event.todo.done ? '完成' : '恢复'}: ${event.todo.text}`;
  }

  @Subscribe(todoChannel, 'todo:removed')
  onTodoRemoved(event: { id: string }) {
    this.lastEvent = '已删除待办';
  }

  @Builder
  FilterButton(label: string, value: TodoFilter) {
    Button(label)
      .fontSize(13)
      .backgroundColor(this.filter === value ? '#007DFF' : '#E5E5E5')
      .fontColor(this.filter === value ? '#FFFFFF' : '#182431')
      .onClick(() => todoStore.callAction('setFilter', value))
  }

  build() {
    Column({ space: 12 }) {
      Text('待办清单')
        .fontSize(24)
        .fontWeight(FontWeight.Bold)
        .width('100%')

      Row({ space: 16 }) {
        Text(`总计: ${this.items.length}`)
        Text(`活跃: ${this.activeCount}`)
        Text(`完成: ${this.completedCount}`)
      }
      .fontSize(14)
      .fontColor('#666666')

      // 输入与添加
      Row({ space: 10 }) {
        TextInput({
          placeholder: '输入待办事项...',
          text: this.newTodoText,
        })
          .layoutWeight(1)
          .onChange((value: string) => {
            this.newTodoText = value;
          })

        Button('添加')
          .onClick(() => {
            if (this.newTodoText.trim()) {
              todoStore.callAction('addItem', this.newTodoText.trim());
              this.newTodoText = '';
            }
          })
      }
      .width('100%')

      // 筛选
      Row({ space: 10 }) {
        this.FilterButton('全部', 'all')
        this.FilterButton('活跃', 'active')
        this.FilterButton('完成', 'completed')
        Blank()
        Button('清除已完成')
          .fontSize(12)
          .backgroundColor('#FF9100')
          .enabled(this.completedCount > 0)
          .onClick(() => todoStore.callAction('clearCompleted'))
      }
      .width('100%')

      if (this.items.length === 0) {
        Column({ space: 8 }) {
          Text('暂无待办事项')
            .fontSize(16)
            .fontColor('#999999')
          Text(this.lastEvent)
            .fontSize(12)
            .fontColor('#BBBBBB')
        }
        .width('100%')
        .layoutWeight(1)
        .justifyContent(FlexAlign.Center)
      } else {
        List({ space: 8 }) {
          ForEach(this.items, (todo: Todo) => {
            ListItem() {
              Row({ space: 10 }) {
                Checkbox()
                  .select(todo.done)
                  .onChange(() => {
                    todoStore.callAction('toggleItem', todo.id);
                  })

                Text(todo.text)
                  .fontSize(16)
                  .fontColor(todo.done ? '#999999' : '#182431')
                  .decoration(todo.done
                    ? { type: TextDecorationType.LineThrough, color: '#999999' }
                    : { type: TextDecorationType.None })
                  .layoutWeight(1)

                Button('删除')
                  .fontSize(12)
                  .backgroundColor('#FA2A2D')
                  .onClick(() => todoStore.callAction('removeItem', todo.id))
              }
              .padding(10)
              .backgroundColor('#F5F5F5')
              .borderRadius(8)
            }
          }, (todo: Todo) => todo.id)
        }
        .layoutWeight(1)
        .width('100%')
      }

      if (this.lastEvent.length > 0) {
        Text(this.lastEvent)
          .fontSize(11)
          .fontColor('#00C853')
      }
    }
    .width('100%')
    .height('100%')
    .padding(20)
  }
}
