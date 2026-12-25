import { defineStore, UseStore } from '@oh-arsenal/state';

/**
 * 计数器 Store
 */
const counterStore = defineStore('counter', {
  state: () => ({
    count: 0
  }),
  
  actions: {
    increment() {
      this.count++;
    },
    
    decrement() {
      this.count--;
    },
    
    reset() {
      this.count = 0;
    }
  }
});

/**
 * 计数器页面
 */
@Entry
@Component
struct CounterPage {
  @UseStore counterStore;
  
  build() {
    Column({ space: 20 }) {
      // 显示计数
      Text(`${this.counterStore.count}`)
        .fontSize(60)
        .fontWeight(FontWeight.Bold)
        .fontColor(this.counterStore.count > 0 ? '#007DFF' : 
                   this.counterStore.count < 0 ? '#FA2A2D' : '#182431')
      
      // 控制按钮
      Row({ space: 20 }) {
        Button('-')
          .fontSize(30)
          .width(60)
          .height(60)
          .onClick(() => {
            this.counterStore.decrement();
          })
        
        Button('0')
          .fontSize(20)
          .width(60)
          .height(60)
          .backgroundColor('#E5E5E5')
          .fontColor('#182431')
          .onClick(() => {
            this.counterStore.reset();
          })
        
        Button('+')
          .fontSize(30)
          .width(60)
          .height(60)
          .onClick(() => {
            this.counterStore.increment();
          })
      }
      
      // 说明文本
      Text('使用 OH-Arsenal 状态管理')
        .fontSize(14)
        .fontColor('#999999')
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
    .padding(20)
  }
}