import { ohState, ohInject, ohBridge, ohCore, ohDevtools } from '@oh-arsenal/core';
import { probe } from 'liboharsenal_napi.so';

interface CounterState {
  count: number;
}

/** DevTools StoreLike 适配器（显式类型，满足 ArkTS 严格静态类型约束） */
class CounterStoreAdapter implements ohDevtools.StoreLike {
  public state: CounterState;

  constructor(state: CounterState) {
    this.state = state;
  }

  getActions(): string[] {
    return ['inc'];
  }

  getGetters(): string[] {
    return [];
  }

  getSubscriberCount(): number {
    return 0;
  }

  subscribe(callback: () => void): () => void {
    void callback;
    return (): void => {};
  }
}

/**
 * OH-Arsenal 云测宿主页面
 *
 * 触发 Store / DI / EventBus / Profiler / DevTools / NAPI 关键路径，
 * 并提供循环压力入口，用于 AGC 云测试的兼容性与稳定性（内存泄漏）验证。
 */
@Entry
@Component
struct Index {
  @State private logs: string[] = [];
  @State private rounds: number = 0;

  private readonly state: CounterState = ohState.createReactiveState<CounterState>({ count: 0 });
  private readonly container: ohInject.Container = new ohInject.Container();
  private readonly bus: ohBridge.EventBus = ohBridge.createEventBus();
  private readonly channel = this.bus.channel('cloudtest');

  aboutToAppear(): void {
    this.container.register<string>('label', (): string => 'oh-arsenal');
    this.channel.subscribe('tick', (payload: object): void => {
      const seq: number = (payload as CounterState).count;
      if (seq % 100 === 0) {
        this.append(`event tick seq=${seq}`);
      }
    });
    ohDevtools.DevTools.registerStore('cloudtest', new CounterStoreAdapter(this.state));
    ohDevtools.DevTools.registerProfiler(ohCore.Profiler);
    this.runSelfCheck();
  }

  aboutToDisappear(): void {
    this.bus.clear();
    ohDevtools.DevTools.dispose();
  }

  private append(message: string): void {
    const stamp: string = new Date().toLocaleTimeString();
    this.logs = [`[${stamp}] ${message}`, ...this.logs].slice(0, 60);
  }

  private runCycle(round: number): void {
    this.state.count += 1;
    const value: string = this.container.resolve<string>('label');
    const payload: CounterState = { count: round };
    this.channel.publish('tick', payload);
    const sum: number = ohCore.Profiler.time<number>('cycle', 'cloudtest', (): number => {
      let acc: number = 0;
      for (let i: number = 0; i < 50; i++) {
        acc += i;
      }
      return acc;
    });
    void value;
    void sum;
  }

  private runSelfCheck(): void {
    try {
      const napiResult: number = probe();
      this.runCycle(1);
      const snap: ohDevtools.DevToolsSnapshot = ohDevtools.DevTools.snapshot();
      this.append(`NAPI probe=${napiResult}, modules=${snap.registeredModules.length}, count=${this.state.count}`);
    } catch (err) {
      const message: string = err instanceof Error ? err.message : String(err);
      this.append(`self-check failed: ${message}`);
    }
  }

  private runStress(rounds: number): void {
    let round: number = 1;
    const step = (): void => {
      const end: number = Math.min(round + 25, rounds);
      for (; round <= end; round++) {
        this.runCycle(round);
      }
      this.rounds = round - 1;
      if (round <= rounds) {
        setTimeout(step, 10);
      } else {
        const snap: ohDevtools.DevToolsSnapshot = ohDevtools.DevTools.snapshot();
        this.append(`stress done: ${this.rounds} rounds, modules=${snap.registeredModules.length}, count=${this.state.count}`);
      }
    };
    step();
  }

  build() {
    Column({ space: 12 }) {
      Text('OH-Arsenal Cloud Test Host')
        .fontSize(20)
        .fontWeight(FontWeight.Bold)

      Text(`已完成轮次: ${this.rounds}`)
        .fontSize(14)

      Row({ space: 8 }) {
        Button('运行自检')
          .onClick(() => this.runSelfCheck())
        Button('稳定性压测 500 轮')
          .onClick(() => this.runStress(500))
      }

      Scroll() {
        Column({ space: 4 }) {
          ForEach(this.logs, (line: string) => {
            Text(line).fontSize(12).fontFamily('monospace')
          }, (line: string) => line)
        }
        .alignItems(HorizontalAlign.Start)
        .width('100%')
      }
      .width('100%')
      .layoutWeight(1)
    }
    .padding(16)
    .width('100%')
    .height('100%')
  }
}
