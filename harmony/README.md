# OH-Arsenal HarmonyOS 工程与云测宿主

本目录包含两个 Hvigor 模块：

| 模块 | 类型 | 说明 |
|------|------|------|
| `har/` | HAR | 打包六个 `oh-*` 包源码 + `liboharsenal_napi.so`（NAPI 探针） |
| `entry/` | HAP | 云测宿主应用，消费 `@oh-arsenal/core` HAR 并触发 Store/DI/EventBus/Profiler/DevTools/NAPI 关键路径 |

## 一键构建

在仓库根目录执行：

```bash
npm run build:har    # 产出 dist/oh-arsenal-0.4.0.har + dist/liboharsenal_napi.so
npm run build:host   # 产出未签名 dist/oh-arsenal-testhost-0.4.0-unsigned.{hap,app}
```

脚本会自动把 `oh-*/src` 同步到 `har/src/main/ets/` 并在构建结束后清理。首次在新机器执行前，需先安装 DevEco Studio 6.1+ 与内置 OpenHarmony SDK；若 `entry/oh_modules/@oh-arsenal/core` 不存在，脚本会自动运行 `ohpm install --all`。可通过 `DEVECO_HOME` / `DEVECO_SDK_HOME` 覆盖默认路径。

## 提交华为 AGC 云测试

`build:host` 产出的是**未签名包**，不能直接上传云测/云调试。完整流程：

1. **注册应用**：在 [AppGallery Connect](https://developer.huawei.com/consumer/cn/service/josp/agc/index.html) 创建 HarmonyOS 应用，包名需与 `AppScope/app.json5` 的 `bundleName`（默认 `org.oharsenal.testhost`）一致；如需改名，同时修改 `AppScope/app.json5`。
2. **配置签名**：用 DevEco Studio 打开 `harmony/` 目录，登录华为开发者账号，在 `File > Project Structure > Signing Configs` 勾选自动签名，或手动配置 `.p12`/`.cer`/`.p7b` 三件套。API 26+ 可在上传时由 AGC 云管理证书重签。
3. **构建 Release 包**：选择 `Build Mode = release`，执行 `Build > Build Hap(s)/APP(s) > Build APP(s)`；或直接使用 `Build > Upload Product` 上传至 AGC（Testing Only / 仅测试）。
4. **创建云测任务**：在 DevEco Studio `Tools > DevEco Test Services > Cloud Test` 或 AGC 控制台「质量 > 云测试」创建任务，上传 Release `.hap`/`.app`，建议选择：
   - **兼容性测试**：安装/启动/闪退/无响应
   - **稳定性测试**：长时间遍历与随机测试，报告内存泄漏、内存越界、冻屏、崩溃（宿主页「稳定性压测 500 轮」可主动制造可观测对象分配）
   - **性能测试**：CPU、内存、时延
5. **云调试（可选）**：AGC「质量 > 云调试」申请远程真机，上传 Release 包，可查看 `hilog` 与执行 `hdc shell`；限制：仅 Release 包、HarmonyOS 5+、每日免费时长约 360 分钟、单次 ≤20 分钟、最多 2 台并发。

> **堆快照说明**：DevEco Profiler 的 Heap Snapshot 仅支持本地 USB 真机，云测/云调试不提供 rawheap 快照；若需验证 `WeakRef`/`FinalizationRegistry` 与堆分配细节，请连接本地 OpenHarmony 真机（API 12+）或在 Device Manager 下载模拟器镜像。

## 宿主页面自检项

`entry/src/main/ets/pages/Index.ets` 启动即执行 `runSelfCheck()`：

- `probe()`：加载 `liboharsenal_napi.so` 并调用 NAPI 导出的探针函数
- `createReactiveState` + `Container.resolve` + `Channel.publish` + `Profiler.time`
- `DevTools.snapshot()`：打印已注册模块数（`profiler` + `state`）

点击「稳定性压测 500 轮」分批执行 500 轮组合操作，供稳定性/内存泄漏云测采集。
