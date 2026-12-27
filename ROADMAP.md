# OH-Arsenal 路线图

> 项目发展规划与里程碑

---

## 目录

- [当前版本](#当前版本)
- [近期计划（v0.2 - v0.5）](#近期计划v02---v05)
- [中期计划（v1.0）](#中期计划v10)
- [长期计划（v2.0+）](#长期计划v20)
- [贡献指南](#贡献指南)

---

## 当前版本

### v0.1.0（MVP 版本）✅ 已完成

**发布时间**：2026-12-25

**核心功能**：
- ✅ oh-inject：依赖注入容器
- ✅ oh-state：响应式状态管理
- ✅ oh-bridge：事件总线
- ✅ oh-persist：状态持久化

**技术特性**：
- ✅ 类型安全的 API 设计
- ✅ Proxy 依赖追踪机制
- ✅ 批量更新优化
- ✅ 生命周期管理
- ✅ 多种持久化策略

**测试覆盖**：
- ✅ 115+ 测试用例
- ✅ 覆盖率 >80%
- ✅ 所有测试通过

**文档**：
- ✅ 4 个模块的完整 API 文档
- ✅ 快速开始指南
- ✅ 架构设计文档
- ✅ 最佳实践文档
- ✅ 3 个实战示例

---

## 近期计划（v0.2 - v0.5）

### v0.2.0（第 4-6 周）✅ 已完成（2026-12-26）

**目标**：性能优化与开发者体验提升

**完成功能**：
- [x] **开发者工具**
  - [x] 状态可视化面板（samples/devtools-panel ArkTS 组件）
  - [x] 性能分析工具（oh-core Profiler：计时/P95/P99/阈值告警 + DevTools 快照接入）
  - [x] 调试日志增强（oh-core Logger：分级/作用域/历史过滤，四模块 21 处 console 迁移）
- [x] **错误处理增强**
  - [x] 错误边界（oh-core ErrorBoundary：guard/guardAsync + 恢复策略 + 环形缓冲）
  - [x] 错误恢复机制（同步/异步恢复策略 + 冷却防抖）
  - [x] 错误上报集成（oh-core ReporterCenter：多 reporter 优先级/filter/超时/分发历史）

**延期项**（转入 v0.3.0）：
- [ ] C++ NAPI 加速引擎（依赖图/状态通知/事件调度）→ 编译链路已就绪（`npm run build:har`），待实现加速函数
- [x] Chrome DevTools 扩展 → 已在 v0.4.0 落地（JSON-RPC 协议桥 + MV3 面板 + 本地中继）

**实际成果**：
- 235 tests / 12 suites 全部通过（新增 oh-core 98 + oh-devtools 33）
- lint / type-check / build 全绿
- 新增代码 ~3,900 行（含测试）

**预期成果对照**：
- ~~性能提升 10x~~ → Profiler 提供测量基础，10x 加速依赖 C++ NAPI（延期）
- [x] 开发者工具可用（面板 + Profiler + Logger）
- [x] 错误处理更完善（边界 + 恢复 + 上报中心）

---

### v0.3.0（第 7-9 周）✅ 已完成（2026-12-27）

**目标**：高级特性与扩展性

**已完成功能**：
- [x] **高级状态管理（全部）**
  - [x] 状态历史（undo/redo）—— HistoryManager 三段式栈 + 深拷贝隔离
  - [x] 状态时间旅行（time travel）—— travelTo(index) 任意历史点跳转
  - [x] 状态持久化插件系统 —— PluginManager 6 阶段管道 + 5 内置插件（过滤/迁移/防抖/加密/压缩）+ Store persistor 委托
  - [x] 状态同步（跨标签页）—— SyncBridge 传输抽象 + SyncManager（回环抑制/序列去重）+ StorageEventBridge 内置浏览器桥 + Store sync 集成

- [x] **高级依赖注入（全部）**
  - [x] 懒加载支持—— registerLazy + resolveAsync（异步工厂 + singleton Promise 缓存 + preload 预热）
  - [x] 异步循环依赖检测—— 工厂栈直检 + pending-based 依赖图可达性（时序无关）
  - [x] 条件注入—— registerConditional（when 谓词环境感知 + priority 排序 + selectionId 身份校验 + 默认回退）
  - [x] 工厂模式增强—— factoryArgs 静态参数 + resolveWithArgs 动态覆盖 + cachePolicy 缓存策略 + decorateFactory 组合（memoize/validate/wrapErrors）
  - [x] 动态模块加载—— registerDynamic + resolveDynamic（ModuleLoader 抽象 + singleton Promise 缓存 + 失败重试 + default 提取 + 工厂模式兼容）

- [x] **高级事件总线（全部）**
  - [x] 事件回放（event replay）—— Channel 录制缓冲 + 新订阅者回放（filter/once 语义）
  - [x] 事件中间件—— publish 管道拦截/转换/短路（优先级排序 + 异步暂停）
  - [x] 事件持久化—— EventStore 接口 + InMemoryEventStore + Channel 委托（错误策略/跨重启恢复）
  - [x] 事件过滤链—— FilterChain 准入控制（优先级排序 + 拒绝短路 + 安全侧错误处理）

**延期项（转入 v0.4+）**：
- [ ] C++ NAPI 加速引擎（依赖图/状态通知/事件调度）→ 编译链路已就绪（`npm run build:har`），待实现加速函数
- [x] Chrome DevTools 扩展 → 已在 v0.4.0 落地（JSON-RPC 协议桥 + MV3 面板 + 本地中继）

**实际成果**：
- 700 tests / 22 suites 全部通过（v0.3.0 新增 339：状态历史 36 + 懒加载/循环 16 + 回放/中间件 32 + 持久化插件/委托 79 + 条件注入/工厂 47 + 事件持久化/过滤链 48 + 状态同步 47 + 动态模块 18）
- lint / type-check / build 全绿

**预期成果对照**：
- [x] 高级特性可用（状态历史/时间旅行/持久化插件/跨标签页同步/懒加载/条件注入/工厂增强/动态模块/事件回放/中间件/持久化/过滤链全部落地）
- [x] 扩展性提升（ModuleLoader/SyncBridge/PluginManager/EventStore 四大抽象层，传输/存储/加载机制均可注入替换）
- [x] 开发者体验优化（Profiler 测量基础 + Logger 分级 + ErrorBoundary 边界 + DevTools 面板 + 工厂组合工具）
- ~~C++ NAPI 加速落地（性能提升 10x 验证）~~ → 编译链路已就绪，加速函数实现转入 v0.4+（Profiler 已提供测量验证基础）

---

### v0.4.0（第 10-12 周）✅ 已完成（2026-12-27）

**目标**：企业特性与稳定性

**已完成功能**：
- [x] **企业特性（全部）**
  - [x] 多环境配置—— ConfigCenter（环境感知 + 分层合并 base/default/当前环境层 + 远程 Provider 抽象 + 变更订阅 diff + 环境切换）
  - [x] 功能开关（Feature Flag）—— FeatureFlagCenter（规则评估 environment/attribute/percent/custom + all/any/none 组合 + FNV-1a 百分比灰度 + 评估缓存）
  - [x] A/B 测试支持—— ABTestManager（FNV-1a 稳定哈希流量分配 + weight 归一化 + Welch z-test 显著性检验 + 置信区间/lift + FeatureFlag/ConfigCenter 集成）
  - [x] 远程配置—— RemoteConfigProvider（缓存 TTL + 自动轮询 + watch 推送 + 三级回退链 + 重试 + 并发互斥 + 状态订阅）

- [x] **稳定性提升（3/4，内存泄漏检测延期）**
  - [x] 错误监控—— StabilityMonitor（全局 uncaughtException/unhandledRejection 捕获 + ErrorAggregation byModule/byCode/byType 聚合 + ratePerMinute 速率 + 滑动窗口限流）
  - [x] 崩溃报告—— StabilityReport（fatal 判定 + recentOperations 崩溃上下文 + recordOperation 操作环形缓冲 + ReporterCenter 分发集成）
  - [x] 性能监控—— Profiler 已覆盖（v0.2.0：time/timeAsync 计时 + avg/min/max/P95/P99 聚合 + 阈值告警；StabilityMonitor 互补错误维度）
  - [ ] 内存泄漏检测（延期：依赖 WeakRef/FinalizationRegistry 运行时支持验证 + 真机堆快照分析工具链）

- [x] **安全增强（全部）**
  - [x] 状态加密—— Store encrypt 配置 + StateCipherShape cipher 注入（oh-persist cipher 管道集成 + 默认 base64 回退 + 插件优先级）
  - [x] 敏感数据保护—— createSensitiveDataPlugin（模式匹配：键名/点号路径/通配符/正则 + 4 种脱敏策略 redact/mask/hash/remove + 递归嵌套 + 深拷贝隔离 + field-filter 协同）
  - [x] 安全审计工具—— SecurityAuditor（RBAC/ABAC 权限检查 + guard 一体化包装 + 审计记录环形缓冲 + 敏感字段自动脱敏 + 合规报告 + 事件流订阅）

- [x] **开发者工具（Chrome DevTools 扩展）**
  - [x] `oh-devtools` Remote Debugging 协议桥（JSON-RPC 2.0：getInfo / getSnapshot / getHistory / clearHistory，传输层通过 `DevToolsTransport` 注入）
  - [x] Chrome MV3 扩展（快照树、模块过滤、统计卡片、自动刷新、历史查看）
  - [x] 本地 WebSocket 中继 `npm run devtools:bridge` 与 HAR/NAPI 交叉编译链路 `npm run build:har`

**延期项（转入 v0.5+）**：
- [ ] 内存泄漏检测 → TS 类型（`lib: ES2021`）、Node `--expose-gc` 与 AGC 云测宿主包（`npm run build:host`）已就绪；云测稳定性专项可给出内存泄漏结论，WeakRef 运行时与 rawheap 堆快照仍待本地 USB 真机/模拟器验证

**实际成果**：
- 1010 tests / 31 suites 全部通过（v0.4.0 新增 310：ConfigCenter 35 + FeatureFlagCenter 45 + StabilityMonitor 40 + ABTest 61 + RemoteConfig 29 + 敏感数据 29 + SecurityAuditor 51 + 状态加密 13 + Remote Debugging 协议桥 7）—— **1000+ 测试里程碑达成**
- lint / type-check / build 全绿

**预期成果对照**：
- [x] 企业特性可用（多环境配置 + 功能开关 + A/B 测试 + 远程配置全部落地）
- [x] 稳定性显著提升（错误监控 + 崩溃报告 + 性能监控已落地；内存泄漏检测延期）
- [x] 安全性增强（状态加密 + 敏感数据保护 + 安全审计全部落地）

---

### v0.5.0（第 13-16 周）⏳ 计划中

**目标**：社区建设与生态完善

**计划功能**：
- [ ] **社区建设**
  - [ ] OpenHarmony-SIG 孵化
  - [ ] 社区治理完善
  - [ ] 贡献者指南优化
  - [ ] 社区活动组织

- [ ] **生态完善**
  - [ ] 官方文档网站
  - [ ] 教程视频系列
  - [ ] 示例应用集合
  - [ ] 插件市场

- [ ] **企业落地**
  - [ ] 3+ 企业案例
  - [ ] 企业支持计划
  - [ ] 最佳实践分享

**预期成果**：
- 进入 OpenHarmony-SIG 官方目录
- 500+ Star
- 10+ 贡献者
- 3+ 企业案例

---

## 中期计划（v1.0）

### v1.0.0（第 17-24 周）⏳ 计划中

**目标**：稳定版发布

**计划功能**：
- [ ] **API 稳定性**
  - [ ] API 冻结（除严重 bug 外不变更）
  - [ ] 向后兼容保证
  - [ ] 长期支持（LTS）

- [ ] **性能优化（最终）**
  - [ ] 全面性能审查
  - [ ] 关键路径优化
  - [ ] 内存使用优化
  - [ ] 包体积优化

- [ ] **文档完善（最终）**
  - [ ] 完整 API 参考
  - [ ] 完整开发指南
  - [ ] 完整最佳实践
  - [ ] 多语言文档（中/英/日）

- [ ] **测试完善（最终）**
  - [ ] 100% 测试覆盖率
  - [ ] XTS 兼容性测试
  - [ ] 安全审计
  - [ ] 性能基准测试

- [ ] **发布准备**
  - [ ] 发布检查清单
  - [ ] 发布流程文档
  - [ ] 版本号规范
  - [ ] CHANGELOG 完善

**预期成果**：
- v1.0.0 稳定版发布
- 100% 测试覆盖率
- 完整的文档体系
- 3+ 企业案例

---

## 长期计划（v2.0+）

### v2.0.0（第 25-52 周）⏳ 远期规划

**目标**：跨平台扩展与生态繁荣

**计划功能**：
- [ ] **跨平台扩展**
  - [ ] Android 平台支持
  - [ ] iOS 平台支持
  - [ ] Web 平台支持
  - [ ] 跨平台 API 统一

- [ ] **生态繁荣**
  - [ ] 插件市场上线
  - [ ] 社区贡献者 50+
  - [ ] 企业案例 10+
  - [ ] 国际社区建设

- [ ] **技术演进**
  - [ ] 跟随 ArkTS 新版本
  - [ ] 新技术集成（WASM 等）
  - [ ] 性能持续优化
  - [ ] 架构持续演进

**预期成果**：
- 跨平台支持
- 生态繁荣
- 国际影响力

---

## 贡献指南

### 如何参与

我们欢迎所有形式的贡献：

1. **代码贡献**
   - 修复 Bug
   - 实现新功能
   - 性能优化
   - 代码重构

2. **文档贡献**
   - 改进文档
   - 翻译文档
   - 编写教程
   - 示例代码

3. **社区贡献**
   - 报告 Bug
   - 提出建议
   - 回答问题
   - 推广项目

4. **企业贡献**
   - 使用案例分享
   - 企业支持
   - 资金赞助
   - 技术支持

### 贡献流程

1. **Fork 仓库**
   ```bash
   git clone https://atomgit.com/dickeryang/oh-arsenal.git
   ```

2. **创建分支**
   ```bash
   git checkout -b feat/amazing-feature
   ```

3. **提交变更**
   ```bash
   git commit -m 'feat: add amazing feature'
   ```

4. **推送分支**
   ```bash
   git push origin feat/amazing-feature
   ```

5. **创建 PR**
   - 访问仓库页面
   - 点击 "New Pull Request"
   - 填写 PR 模板
   - 提交 PR

### 贡献规范

- **代码规范**：遵循项目代码规范
- **提交规范**：遵循 Conventional Commits
- **测试要求**：所有代码必须有测试
- **文档要求**：新功能必须更新文档

### 获取帮助

- **文档**：查看 `docs/` 目录
- **Issue**：提交问题或建议
- **讨论**：参与社区讨论
- **邮件**：dickeryang@foxmail.com

---

## 版本历史

| 版本 | 发布日期 | 主要特性 | 状态 |
|------|---------|---------|------|
| v0.1.0 | 2026-12-25 | MVP 版本，四大核心模块（inject/state/bridge/persist） | ✅ 已发布 |
| v0.2.0 | 2026-12-26 | 性能基准 Profiler + 错误边界/上报中心 + DevTools 面板 | ✅ 已发布 |
| v0.3.0 | 2026-12-27 | 状态历史/时间旅行/持久化插件/跨标签页同步 + 事件回放/中间件/持久化/过滤链 + 懒加载/条件注入/工厂增强/动态模块加载 | ✅ 已发布 |
| v0.4.0 | 2026-12-27 | 企业特性与稳定性（多环境、A/B 测试、监控） | ✅ 已发布 |
| v0.5.0 | 计划中 | 社区建设与生态完善（SIG 孵化、插件市场） | 🔜 计划中 |
| v1.0.0 | 计划中 | 稳定版发布（API 冻结、LTS、100% 测试覆盖） | 🔜 计划中 |
| v2.0.0 | 远期规划 | 跨平台扩展与生态繁荣（Android/iOS/Web） | 💭 远期 |

### 里程碑时间线

```mermaid
gantt
    title OH-Arsenal 版本里程碑
    dateFormat  YYYY-MM-DD
    section 已完成
    v0.1.0 MVP（四模块+文档+CI）     :done, v01, 2026-12-01, 2026-12-25
    v0.2.0 Profiler+错误中心+DevTools :done, v02, 2026-12-20, 2026-12-26
    section 计划中
    v0.3.0 高级特性（全部落地）       :done, v03, 2026-12-20, 2026-12-27
    v0.4.0 企业特性与稳定性          :v04, after v03, 14d
    v0.5.0 社区建设与生态完善        :v05, after v04, 14d
    v1.0.0 稳定版发布                :milestone, v10, after v05, 28d
```

---

## 反馈与建议

我们重视您的反馈和建议：

- **功能请求**：提交 Issue 描述您希望的功能
- **Bug 报告**：提交 Issue 报告您发现的问题
- **改进建议**：提交 Issue 提出您的改进建议
- **讨论**：参与 Discussions 讨论项目方向

---

**文档版本**：v1.0  
**最后更新**：2026-12-25  
**维护者**：行者 <dickeryang@foxmail.com>