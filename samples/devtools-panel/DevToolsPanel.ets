/**
 * OH-Arsenal DevTools 状态可视化面板（ArkTS 组件示例）
 *
 * 消费 @oh-arsenal/devtools 的快照注册表，渲染四模块运行时状态。
 * 本文件为 ArkUI 声明式组件示例，需在 DevEco Studio 中编译运行。
 *
 * 使用方式：
 * 1. 在应用入口注册各模块到 DevTools（见 samples/devtools-panel/README.md）
 * 2. 在调试页面引入本组件
 *
 * @see ../../oh-devtools/src/devtools.ts
 */

import { DevTools } from '../../oh-devtools/src';
import type { DevToolsSnapshot, StoreSnapshot } from '../../oh-devtools/src';

/**
 * 模块页签定义
 */
interface ModuleTab {
  key: string;
  label: string;
  color: string;
}

const MODULE_TABS: ModuleTab[] = [
  { key: 'state', label: '状态', color: '#007DFF' },
  { key: 'inject', label: '注入', color: '#7C4DFF' },
  { key: 'bridge', label: '事件', color: '#00C853' },
  { key: 'persist', label: '持久化', color: '#FF9100' },
];

/**
 * DevTools 面板组件
 *
 * 功能：
 * - 顶部模块页签切换（状态/注入/事件/持久化）
 * - Store 列表：状态键值、actions、getters、订阅数
 * - 快照手动刷新 + 自动刷新开关
 * - 空状态提示（未注册模块时引导接入）
 */
@Component
export struct DevToolsPanel {
  @State activeTab: string = 'state';
  @State snapshot: DevToolsSnapshot | null = null;
  @State autoRefresh: boolean = false;
  private refreshTimer: number = -1;

  aboutToAppear(): void {
    this.refresh();
    // 订阅快照变化（注册/注销时自动刷新）
    DevTools.subscribe(() => this.refresh());
  }

  aboutToDisappear(): void {
    this.stopAutoRefresh();
  }

  /**
   * 手动刷新快照
   */
  refresh(): void {
    this.snapshot = DevTools.snapshot();
  }

  /**
   * 切换自动刷新（1 秒间隔）
   */
  toggleAutoRefresh(): void {
    this.autoRefresh = !this.autoRefresh;
    if (this.autoRefresh) {
      DevTools.configure({ autoRefreshInterval: 1000 });
    } else {
      this.stopAutoRefresh();
    }
  }

  private stopAutoRefresh(): void {
    DevTools.configure({ autoRefreshInterval: 0 });
    if (this.refreshTimer !== -1) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = -1;
    }
  }

  build() {
    Column({ space: 12 }) {
      // ===== 顶部栏：标题 + 刷新 + 自动刷新开关 =====
      Row {
        Text('DevTools')
          .fontSize(18)
          .fontWeight(FontWeight.Bold)
          .layoutWeight(1)

        Toggle({ type: ToggleType.Switch, isOn: this.autoRefresh })
          .selectedColor('#007DFF')
          .onChange((isOn: boolean) => {
            this.autoRefresh = isOn;
            if (isOn) {
              DevTools.configure({ autoRefreshInterval: 1000 });
            } else {
              DevTools.configure({ autoRefreshInterval: 0 });
            }
          })

        Text('自动')
          .fontSize(12)
          .fontColor('#718096')
          .margin({ right: 12 })

        Button('刷新')
          .fontSize(13)
          .height(32)
          .backgroundColor('#007DFF')
          .onClick(() => this.refresh())
      }
      .width('100%')

      // ===== 模块页签 =====
      Row({ space: 8 }) {
        ForEach(MODULE_TABS, (tab: ModuleTab) => {
          Text(tab.label)
            .fontSize(13)
            .fontWeight(this.activeTab === tab.key ? FontWeight.Bold : FontWeight.Normal)
            .fontColor(this.activeTab === tab.key ? '#FFFFFF' : tab.color)
            .backgroundColor(this.activeTab === tab.key ? tab.color : '#F5F5F5')
            .borderRadius(14)
            .padding({ left: 14, right: 14, top: 6, bottom: 6 })
            .onClick(() => {
              this.activeTab = tab.key;
            })
        }, (tab: ModuleTab) => tab.key)
      }
      .width('100%')

      // ===== 内容区：按页签渲染 =====
      if (this.snapshot === null) {
        // 快照未就绪
        Text('正在加载快照...')
          .fontSize(14)
          .fontColor('#999999')
          .margin({ top: 40 })
      } else if (this.activeTab === 'state') {
        this.StateTabContent()
      } else if (this.activeTab === 'inject') {
        this.InjectTabContent()
      } else if (this.activeTab === 'bridge') {
        this.BridgeTabContent()
      } else {
        this.PersistTabContent()
      }
    }
    .width('100%')
    .padding(16)
    .alignItems(HorizontalAlign.Start)
  }

  /**
   * 状态页签：Store 列表
   */
  @Builder
  StateTabContent() {
    if (this.snapshot!.modules.state === undefined || this.snapshot!.modules.state.length === 0) {
      this.EmptyHint('尚未注册 Store', '调用 DevTools.registerStore(name, store) 接入')
    } else {
      List({ space: 10 }) {
        ForEach(this.snapshot!.modules.state, (store: StoreSnapshot) => {
          ListItem() {
            Column({ space: 8 }) {
              // Store 名称 + 订阅数
              Row {
                Text(store.name)
                  .fontSize(15)
                  .fontWeight(FontWeight.Bold)
                  .fontColor('#007DFF')
                Blank()
                Text(`${store.subscriberCount} 订阅`)
                  .fontSize(11)
                  .fontColor('#999999')
              }
              .width('100%')

              // 状态键值
              ForEach(this.stateEntries(store), (entry: string[]) => {
                Row {
                  Text(entry[0])
                    .fontSize(12)
                    .fontColor('#4A5568')
                    .layoutWeight(1)
                  Text(this.formatValue(entry[1]))
                    .fontSize(12)
                    .fontColor('#007DFF')
                    .fontFamily('monospace')
                    .layoutWeight(1)
                    .textAlign(TextAlign.End)
                }
                .width('100%')
                .padding({ left: 8, right: 8, top: 4, bottom: 4 })
              }, (entry: string[]) => entry[0])

              // actions / getters 标签
              FlowRow({ space: 6 }) {
                ForEach(store.actions, (action: string) => {
                  Text(action)
                    .fontSize(11)
                    .fontColor('#00C853')
                    .backgroundColor('#E8F5E9')
                    .borderRadius(4)
                    .padding({ left: 8, right: 8, top: 2, bottom: 2 })
                }, (action: string) => `a-${action}`)
                ForEach(store.getters, (getter: string) => {
                  Text(getter)
                    .fontSize(11)
                    .fontColor('#7C4DFF')
                    .backgroundColor('#EDE7F6')
                    .borderRadius(4)
                    .padding({ left: 8, right: 8, top: 2, bottom: 2 })
                }, (getter: string) => `g-${getter}`)
              }
            }
            .width('100%')
            .padding(12)
            .backgroundColor('#FAFAFA')
            .borderRadius(10)
          }
        }, (store: StoreSnapshot) => store.name)
      }
      .width('100%')
      .layoutWeight(1)
    }
  }

  /**
   * 注入页签：Container 统计
   */
  @Builder
  InjectTabContent() {
    if (this.snapshot!.modules.inject === undefined) {
      this.EmptyHint('尚未注册 Container', '调用 DevTools.registerContainer(name, container) 接入')
    } else {
      Column({ space: 10 }) {
        this.StatRow('Provider 数量', `${this.snapshot!.modules.inject.providerCount}`)
        this.StatRow('缓存实例', `${this.snapshot!.modules.inject.instanceCount}`)
        this.StatRow('解析次数', `${this.snapshot!.modules.inject.resolveCount}`)
        this.StatRow('缓存命中率', `${(this.snapshot!.modules.inject.cacheHitRate * 100).toFixed(1)}%`)

        if (this.snapshot!.modules.inject.providerNames.length > 0) {
          Text('已注册 Provider')
            .fontSize(13)
            .fontWeight(FontWeight.Bold)
            .margin({ top: 8 })
          FlowRow({ space: 6 }) {
            ForEach(this.snapshot!.modules.inject.providerNames, (name: string) => {
              Text(name)
                .fontSize(11)
                .fontColor('#7C4DFF')
                .backgroundColor('#EDE7F6')
                .borderRadius(4)
                .padding({ left: 8, right: 8, top: 2, bottom: 2 })
            }, (name: string) => name)
          }
        }
      }
      .width('100%')
      .padding(12)
      .backgroundColor('#FAFAFA')
      .borderRadius(10)
    }
  }

  /**
   * 事件页签：EventBus 统计 + Channel 列表
   */
  @Builder
  BridgeTabContent() {
    if (this.snapshot!.modules.bridge === undefined) {
      this.EmptyHint('尚未注册 EventBus', '调用 DevTools.registerEventBus(name, eventBus) 接入')
    } else {
      Column({ space: 10 }) {
        this.StatRow('Channel 数量', `${this.snapshot!.modules.bridge.channelCount}`)
        this.StatRow('发布次数', `${this.snapshot!.modules.bridge.publishCount}`)
        this.StatRow('订阅次数', `${this.snapshot!.modules.bridge.subscribeCount}`)
        this.StatRow('平均耗时', `${this.snapshot!.modules.bridge.avgDuration.toFixed(2)}ms`)

        ForEach(this.snapshot!.modules.bridge.channels, (channel) => {
          Column({ space: 6 }) {
            Row {
              Text(channel.name)
                .fontSize(13)
                .fontWeight(FontWeight.Bold)
                .fontColor('#00C853')
              Blank()
              Text(`${channel.listenerCount} 监听器`)
                .fontSize(11)
                .fontColor('#999999')
            }
            .width('100%')

            ForEach(channel.eventNames, (eventName: string) => {
              Row {
                Text(eventName)
                  .fontSize(12)
                  .fontColor('#4A5568')
                  .layoutWeight(1)
                Text(`${channel.listenersByEvent[eventName] ?? 0}`)
                  .fontSize(12)
                  .fontColor('#00C853')
              }
              .width('100%')
              .padding({ left: 8, right: 8 })
            }, (eventName: string) => `${channel.name}-${eventName}`)
          }
          .width('100%')
          .padding(10)
          .backgroundColor('#F1F8E9')
          .borderRadius(8)
        }, (channel) => channel.name)
      }
      .width('100%')
      .padding(12)
      .backgroundColor('#FAFAFA')
      .borderRadius(10)
    }
  }

  /**
   * 持久化页签：Persistor 列表
   */
  @Builder
  PersistTabContent() {
    if (this.snapshot!.modules.persist === undefined || this.snapshot!.modules.persist.length === 0) {
      this.EmptyHint('尚未注册 Persistor', '调用 DevTools.registerPersistor(name, persistor) 接入')
    } else {
      List({ space: 10 }) {
        ForEach(this.snapshot!.modules.persist, (persistor) => {
          ListItem() {
            Column({ space: 6 }) {
              Row {
                Text(persistor.key)
                  .fontSize(14)
                  .fontWeight(FontWeight.Bold)
                  .fontColor('#FF9100')
                Blank()
                Text(`${persistor.adapter} · ${persistor.strategy}`)
                  .fontSize(11)
                  .fontColor('#999999')
              }
              .width('100%')

              this.StatRow('持久化次数', `${persistor.persistCount}`)
              this.StatRow('加载次数', `${persistor.loadCount}`)
              this.StatRow('存储大小', this.formatBytes(persistor.storageSize))
            }
            .width('100%')
            .padding(12)
            .backgroundColor('#FFF8E1')
            .borderRadius(10)
          }
        }, (persistor) => persistor.key)
      }
      .width('100%')
      .layoutWeight(1)
    }
  }

  /**
   * 统计行（标签 + 值）
   */
  @Builder
  StatRow(label: string, value: string) {
    Row {
      Text(label)
        .fontSize(13)
        .fontColor('#4A5568')
        .layoutWeight(1)
      Text(value)
        .fontSize(13)
        .fontWeight(FontWeight.Bold)
        .fontColor('#1A1A2E')
        .fontFamily('monospace')
    }
    .width('100%')
    .padding({ left: 8, right: 8, top: 4, bottom: 4 })
  }

  /**
   * 空状态提示
   */
  @Builder
  EmptyHint(title: string, hint: string) {
    Column({ space: 8 }) {
      Text(title)
        .fontSize(15)
        .fontColor('#999999')
      Text(hint)
        .fontSize(12)
        .fontColor('#BBBBBB')
        .fontFamily('monospace')
    }
    .width('100%')
    .padding({ top: 40, bottom: 40 })
    .justifyContent(FlexAlign.Center)
  }

  /**
   * 状态对象转键值对数组（面板渲染用）
   */
  private stateEntries(store: StoreSnapshot): string[][] {
    const entries: string[][] = [];
    const state = store.state as Record<string, unknown>;
    for (const key of Object.keys(state)) {
      entries.push([key, String(state[key])]);
    }
    return entries;
  }

  /**
   * 值格式化（截断长字符串）
   */
  private formatValue(value: string): string {
    return value.length > 24 ? `${value.substring(0, 24)}...` : value;
  }

  /**
   * 字节数格式化
   */
  private formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }
}