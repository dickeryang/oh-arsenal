/**
 * 计数器示例页面（ArkUI / ArkTS）
 *
 * 通过 store.subscribe 将 Store 状态同步到 @State 驱动 UI 刷新，
 * 无需依赖尚未提供的 @UseStore 装饰器。
 */

import { counterStore } from './store';
import { DevToolsPanel } from '../devtools-panel/DevToolsPanel';

@Entry
@Component
struct CounterPage {
  @State count: number = 0;
  @State showDevTools: boolean = false;
  private unsubscribe: (() => void) | null = null;

  aboutToAppear(): void {
    this.unsubscribe = counterStore.subscribe((state) => {
      this.count = state.count;
    }, { immediate: true });
    // 恢复上次持久化的计数
    void counterStore.callAction('loadPersisted');
  }

  aboutToDisappear(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private countColor(): string {
    if (this.count > 0) {
      return '#007DFF';
    }
    if (this.count < 0) {
      return '#FA2A2D';
    }
    return '#182431';
  }

  build() {
    Column({ space: 20 }) {
      Text('OH-Arsenal 计数器')
        .fontSize(20)
        .fontWeight(FontWeight.Bold)

      // 显示计数
      Text(`${this.count}`)
        .fontSize(60)
        .fontWeight(FontWeight.Bold)
        .fontColor(this.countColor())

      Text(`双倍值: ${this.count * 2}`)
        .fontSize(14)
        .fontColor('#999999')

      // 控制按钮
      Row({ space: 20 }) {
        Button('-')
          .fontSize(30)
          .width(60)
          .height(60)
          .onClick(() => counterStore.callAction('decrement'))

        Button('0')
          .fontSize(20)
          .width(60)
          .height(60)
          .backgroundColor('#E5E5E5')
          .fontColor('#182431')
          .onClick(() => counterStore.callAction('reset'))

        Button('+')
          .fontSize(30)
          .width(60)
          .height(60)
          .onClick(() => counterStore.callAction('increment'))
      }

      // 状态历史（undo/redo）
      Row({ space: 12 }) {
        Button('撤销')
          .enabled(counterStore.canUndo())
          .onClick(() => counterStore.undo())
        Button('重做')
          .enabled(counterStore.canRedo())
          .onClick(() => counterStore.redo())
        Button('DevTools')
          .backgroundColor('#7C4DFF')
          .onClick(() => {
            this.showDevTools = !this.showDevTools;
          })
      }

      if (this.showDevTools) {
        DevToolsPanel()
          .height(320)
      }

      Text('使用 OH-Arsenal 状态管理、持久化与历史记录')
        .fontSize(14)
        .fontColor('#999999')
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
    .padding(20)
  }
}
