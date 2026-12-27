# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

### v0.4.0 (2026-12-27)

✅ 已发布 — 企业特性、稳定性与开发者工具

#### Added
- **oh-devtools 远程调试协议与 Chrome DevTools 扩展**
  - `DevToolsRemoteBridge`（JSON-RPC 2.0：getInfo / getSnapshot / getHistory / clearHistory，`DevToolsTransport` 传输抽象，不耦合具体通道）
  - `chrome-extension/` MV3 面板（汇总卡片、模块过滤、自动刷新、快照历史）与本地 WebSocket 中继 `npm run devtools:bridge`
- **HarmonyOS HAR / NAPI 工程与构建链路**
  - `harmony/` Hvigor 工程与 `scripts/build-har.sh`（`npm run build:har`），一次生成 HAR 与 arm64-v8a `liboharsenal_napi.so`；`tsconfig` 升级 ES2021 支持 WeakRef/FinalizationRegistry
  - `harmony/entry` AGC 云测宿主 HAP 与 `npm run build:host`，产出包含 HAR + NAPI 的未签名 `.hap`/`.app`，签名后可直接提交华为云测试
- **oh-core 配置中心（ConfigCenter）**
  - 多环境合并：base → default 层 → 当前环境层（仅合并当前环境相关层，防其他环境配置泄漏）；嵌套深合并 + 数组/基本类型浅替换
  - 环境感知：`get('api.url')` 点路径读取 + `section()` 段副本 + `has()` 存在检查 + `setEnvironment()` 运行时切换
  - 远程 Provider 抽象：ConfigSource（load/watch）——HTTP 拉取/轮询/推送均可注入，不耦合具体配置后端；远程最高优先级
  - 变更订阅：`onChange` diff 事件（键路径 + 新旧值 + 来源 layer/remote/manual）；无实际变更不通知；订阅者容错
  - `setRemoteSource`/`refresh` 手动刷新 + 异步远程源后台合并（不阻塞构造）
- **oh-core 功能开关（FeatureFlagCenter）**
  - 开关定义管理：defineFlag/removeFlag/getFlag（只读副本）/listFlags/listFlagsByTag + 同 key 覆盖
  - 规则评估引擎：4 种条件类型（environment/attribute/percent/custom）+ 3 种组合（all/any/none）+ 规则短路（首个匹配生效）
  - 百分比灰度：FNV-1a 32 位稳定哈希（同 userId 分组一致）+ hashKey 前缀（独立灰度分组）+ 自定义 hashFn（跨实例一致）
  - attribute 操作符：eq/neq/in/gt/lt（类型安全数值比较）
  - 评估缓存：enableCache + TTL + 上下文键区分（userId/attributes 变化失效）+ 定义变更自动清除
  - evaluate/evaluateBatch/isEnabled + FlagEvaluation 详情（matchedRule/duration）+ defaultContext + 统计
- **oh-state 状态加密（encrypt + cipher 注入）**
  - PersistConfig 新增 `encrypt`/`encryptionKey`/`cipher` 字段 + `StateCipherShape` 鸭子类型（结构等价 oh-persist PersistCipher，避免跨包耦合）
  - oh-persist PersistConfig 新增 `cipher` 字段 + `StateCipher` 接口；内置 encrypt/decrypt 改用 `config.cipher ?? base64Cipher`（cipher 注入端到端生效）
  - cipher 优先级：encrypt 插件（findByCapability）> config.cipher > 内置 base64（默认回退，防肉眼读取）
  - 门控语义：`encrypt && encryptionKey` 同时满足才加密；异步 cipher 支持（Promise await）
  - pick 过滤 + 加密组合：getPersistState 先过滤字段再序列化加密（仅持久化字段被加密）
  - decrypt 失败容错：损坏数据 load 返回 null（状态保持初始，不应用损坏数据）
- **oh-core 稳定性监控（StabilityMonitor）**
  - 全局错误捕获：uncaughtException（恒致命）+ unhandledRejection（默认非致命，fatalUnhandledRejection 严格模式）；GlobalErrorSource 平台抽象（Node process / 浏览器 window / 自定义注入，不耦合具体运行时）
  - 崩溃报告：StabilityReport（error/type/fatal/recentOperations 崩溃上下文）+ recordOperation 最近操作环形缓冲（「崩溃前正在执行什么操作」诊断）
  - 错误监控聚合：ErrorAggregation（byModule/byCode/byType 计数 + ratePerMinute 速率 + recentReports 环形缓冲 + rateLimited 限流标志）
  - 滑动窗口限流：rateLimit（maxPerWindow/windowMs）防崩溃风暴洪水；超出丢弃计入 droppedCount
  - ReporterCenter 集成：StabilityReport → ErrorReport 转换经 dispatch 分发到所有 reporter（Sentry/控制台/自定义）；dispatch 同步抛错/异步 reject 静默容错
  - 回调与容错：onCrash/onError 回调（抛错不中断捕获）+ sanitizeStack 堆栈裁剪（生产敏感行裁剪）+ 非 Error 值 toError 转换 + getRecentReports 深拷贝隔离
  - 生命周期：start/stop/dispose（幂等）+ enabled=false 禁用模式（仅手动 captureError）+ 未注册全局源时手动捕获仍可用
- **oh-core A/B 测试（ABTestManager）**
  - 实验定义管理：defineExperiment/removeExperiment/getExperiment（只读副本）/listExperiments/listExperimentsByStatus/listExperimentsByTag + 同 key 覆盖保留状态
  - 流量分配：FNV-1a 稳定哈希（同 userId 同实验分组恒定）+ weight 归一化累积区间映射 + 自定义 hashFn + 无 userId 随机哈希
  - 指标收集：trackMetric/trackMetricBatch + 显式 variant 归因（服务端/测试）+ 指标白名单 + 观测环形缓冲 + onObservation 实时回调
  - 显著性检验：Welch 两样本 z-test + A&S erf 正态 CDF p 值 + 逆 CDF 二分反演置信区间 + lift 相对提升 + sampleSufficient 样本充足性
  - 实验报告：variantStats（count/mean/variance/stdDev/min/max）+ significance（control vs 各 treatment）+ totalUsers 去重
  - FeatureFlag 集成：getFlagContext（分组驱动 flag 评估）+ getVariantConfig（ConfigCenter 键值下发）
  - 生命周期：draft→running→paused/completed/archived 状态机 + 非法转换拒绝 + onStatusChange
- **oh-core 远程配置（RemoteConfigProvider）**
  - ConfigSource 高层封装：缓存 TTL（命中/过期刷新/0 不缓存）+ 自动轮询（pollInterval 周期 refresh）+ watch 推送订阅（diff 检测 onUpdate）
  - 三级回退链：远程成功→新配置；失败+缓存→stale；失败+无缓存+fallback→error；失败+无缓存+无 fallback→保留当前
  - 重试机制：retryCount 单次刷新内重试（网络抖动）+ 重试间无退避
  - 并发互斥：loading 锁防并发刷新竞争（轮询+手动+watch）
  - 状态订阅：onStatusChange + onStatus(listener) 双通道 + RemoteConfigStatus 状态机（idle/connecting/connected/error/stale）
  - 职责分离：start()=监控（轮询+watch），load()=加载，immediate:true=构造加载——避免 start 加载与 watch 竞态
- **oh-persist 敏感数据保护（createSensitiveDataPlugin）**
  - 模式匹配：简单键名（任意深度）/点号路径（精确路径）/通配符（`*.secret`）/正则字符串（`/^id_/`）/RegExp 实例
  - 4 种脱敏策略：redact（[REDACTED]）/mask（首尾保留中间 *）/hash（FNV-1a 8 位 hex 关联分析）/remove（delete 字段）+ 自定义 replacement
  - 递归嵌套：recursive + maxDepth 深度限制 + 数组元素对象递归
  - 深拷贝隔离：Store 状态保持原值，仅持久化数据脱敏；load 后不还原（不可逆）
  - 与 field-filter 协同：sensitive-data（priority 9）先脱敏 → field-filter（priority 10）后过滤
- **oh-core 安全审计（SecurityAuditor）**
  - 权限检查（RBAC/ABAC）：策略按 priority 升序评估首个匹配生效 + condition 谓词（抛错跳过）+ action/resource 多重匹配 + defaultDeny 安全侧兜底
  - 资源匹配：精确（user:123）/通配符前缀（config:*）/正则（/^order:\d+$/）
  - guard 包装：权限检查+审计记录+执行一体化（拒绝抛错+denied 记录；放行执行+success/failure 记录+duration）
  - 审计记录：环形缓冲（maxRecords）+ 敏感字段自动脱敏（sensitiveKeys 默认 password/token/secret/credential）+ 过滤查询（action/outcome/actor/resourcePrefix）+ 深拷贝隔离
  - 合规报告：byAction/byOutcome/byActor 聚合 + deniedRecords/failedRecords 重点审查 + denyRate/failureRate 告警指标 + topAction
  - 事件流：onEvent 统一事件（record/permission-check/policy-change）+ denied 检查自动产生 denied 记录 + policy-change added/updated/removed 检测
  - 策略管理：addPolicy/removePolicy/getPolicy/listPolicies/setPolicyEnabled/clearPolicies + 同 key 覆盖

#### Changed
- API 文档：core.md 补充 ConfigCenter/FeatureFlagCenter/StabilityMonitor/ABTestManager/RemoteConfigProvider/SecurityAuditor 章节、state.md 补充状态加密章节 + StoreDefinition 接口更新、persist.md 补充敏感数据保护插件文档、inject.md 补充懒加载/条件注入/工厂增强、bridge.md 补充回放/中间件/持久化/过滤链
- oh-state PersistConfig 新增 `encrypt`/`encryptionKey`/`cipher`；oh-persist PersistConfig 新增 `cipher` + createSensitiveDataPlugin
- oh-core index.ts 导出 ConfigCenter/FeatureFlagCenter/StabilityMonitor/ABTestManager/RemoteConfigProvider/SecurityAuditor 及全部类型；oh-state index.ts 导出 StateCipherShape；oh-persist index.ts 导出 createSensitiveDataPlugin
- FeatureFlagCenter 与 ConfigCenter 协同模式：开关定义可远程下发（应用层 defineFlag 同步）
- StabilityMonitor 与 ReporterCenter 协同模式：崩溃报告经 ReporterCenter 分发（复用现有上报基础设施）
- ABTestManager 与 FeatureFlagCenter/ConfigCenter 协同：getFlagContext 驱动 flag 评估 + getVariantConfig 下发配置
- RemoteConfigProvider 与 ConfigCenter 协同：onUpdate 回调合并远程配置到 layers

#### Fixed
- **oh-core StabilityMonitor Logger this 绑定缺陷**（`const logFn = fatal ? Logger.error : Logger.warn` 解构引用致调用时 this 丢失 → this.emit undefined；改为直接方法调用保持绑定）
- **oh-core StabilityMonitor getRecentReports 浅拷贝缺陷**（`{ ...r }` 未嵌套克隆 error/recentOperations/extra → 外部修改污染内部状态；改为深拷贝副本）
- **oh-core reporter-boundary 测试 flaky 修复**（`expect(duration).toBe(0)` 在 Date.now() 毫秒精度下同步 handler 常跨毫秒边界 → 改为 `toBeLessThan(10)` 容差断言，语义不变：验证同步快速路径无超时竞争）
- **oh-core RemoteConfigProvider start() 与 watch 竞态缺陷**（start() 触发异步 load 同时订阅 watch，load 完成晚于推送会覆盖推送结果 → start() 职责分离为纯监控（轮询+watch），加载由 load()/immediate 负责）
- **oh-core SecurityAuditor addPolicy 存在性检测时机缺陷**（注册后才检测 policies.has → 新增误报 updated；改为注册前检测区分 added/updated）
- **oh-persist sensitive-data-plugin remove 策略缺陷**（`obj[key] = undefined` 保留键（值 undefined）→ 字段未真正删除；改为 REMOVE_SENTINEL 哨兵 + delete 字段）
- **oh-persist sensitive-data-plugin 点号路径匹配缺陷**（`'a.b'` 仅键名匹配永不命中嵌套路径 → 含点号无通配符模式改为精确路径匹配（path === pattern））

#### Metrics
- Unit tests: **1003 tests / 30 suites 全部通过**（新增 A/B 测试 61 + 远程配置 29 + 敏感数据保护 29 + 安全审计 51 + 此前 ConfigCenter 35 + FeatureFlagCenter 45 + 状态加密 13 + StabilityMonitor 40）
- lint / type-check 全绿
- **1000+ 测试里程碑达成**

### Added
- VitePress documentation site with local search, dark mode and custom brand theme
- Brand icon system (logo / favicon / PWA / social share / UI icons)
- SVG architecture diagrams (layered architecture + 4 data flows)
- GitHub Actions CI (lint + type-check + test on Node 18/20 matrix)

### Changed
- Documentation reorganized: public docs in `docs/`, internal materials kept local-only
- Architecture diagrams switched from ASCII/Mermaid to hand-crafted SVG (stable rendering)

### Fixed
- Event bus data flow diagram: overlapping nodes (once/completion) redrawn with clear spacing
- README: removed stale Star-history external chart reference

---

## Release History

### v0.3.0 (2026-12-26)

✅ Released — 高级特性与扩展性（全部特性已落地，2026-12-27 收尾）

#### Added
- **oh-state 状态历史（HistoryManager）**
  - undo/redo 三段式栈（past/present/future）+ 分支丢弃语义
  - 时间旅行 travelTo(index)：任意历史点跳转，跳转后重建 past/future
  - 深拷贝快照隔离（JSON round-trip，嵌套引用不共享）
  - 栈深上限可配置（默认 50，环形丢弃最旧）+ 历史事件订阅
  - Store 集成：`history` 配置启用，状态变更自动推入（微任务合并 + 回退抑制防死循环）
- **oh-bridge 事件回放（replay）**
  - Channel 录制缓冲（`replay: { enabled, maxSize }`，环形丢弃最旧）
  - 无监听器时发布的事件也录制（后订阅者可回放——聊天/行情场景核心需求）
  - 新订阅者回放：`subscribe(event, handler, { replay: true | N })`
  - 回放遵守 filter/once 语义；异步微任务调度不阻塞 subscribe
- **oh-bridge 事件中间件（middleware）**
  - publish 管道：按优先级顺序执行，可转换 payload / 短路后续（ctx.stopped）
  - 异步中间件暂停管道直至 resolve（顺序语义保证）
  - 中间件抛错走 handleError 策略并短路（防半转换状态扩散）
  - useMiddleware/removeMiddleware/getMiddleware/clearMiddleware + 同名覆盖保留优先级
  - 无中间件时保持 v0.2.x 同步语义（零开销快速路径）
- **oh-inject 懒加载（registerLazy + resolveAsync）**
  - 异步工厂 Provider（动态 import/远程加载/耗时初始化场景）
  - singleton Promise 缓存：并发调用共享同一次创建，失败自动清除允许重试
  - preload(key) 预热：提前触发创建，首次 resolveAsync 直接命中
  - 同步 resolve 遇异步 Provider 抛明确错误（引导 resolveAsync）
  - 异步循环依赖检测（双机制）：工厂栈直检（同步段）+ pending-based 依赖图可达性（时序无关，覆盖 await 后嵌套解析）
- **oh-persist 状态持久化插件系统（PluginManager）**
  - PersistPlugin 接口：6 阶段钩子（beforePersist/transformPersist/afterPersist/beforeLoad/transformLoad/afterLoad）+ init/dispose 生命周期
  - PluginManager：优先级排序管道、短路语义（ctx.stopped）、错误保护（钩子抛错短路防半转换扩散）、快照执行（管道期间注册/注销不影响本次）、异步钩子顺序保证
  - 5 个内置插件：字段过滤（pick/omit）、版本迁移（afterLoad）、写入防抖（IO 节流 + shouldSkip 查询）、加密（可注入 cipher，默认 base64 混淆）、压缩（可注入 compressor，默认 gzip，阈值跳过）
  - Persistor 集成：persist/load 管道编排（filterState→序列化→压缩→加密→存储→afterPersist；读取→解密→解压→反序列化→迁移管道），getPluginManager 动态注册 API
  - oh-state Store persistor 委托注入：PersistConfig 新增 persistor 工厂 + PersistorLike 鸭子类型（oh-state 不直接依赖 oh-persist，避免循环依赖），persist/load/clear 委托真实存储，load 还原状态并抑制历史推入
- **oh-bridge 事件持久化（EventStore）**
  - EventStore 接口：save/load/clear/count（鸭子类型，不耦合具体存储后端）
  - InMemoryEventStore 内置实现：环形缓冲 + 深拷贝隔离 + maxSize 容量管理
  - Channel 委托：eventPersistence 配置（enabled/store/maxSize/onError）+ replay.eventStore 快捷注入（完整控制优先）
  - 错误策略：throw（BridgeError）/log（默认）/ignore；异步存储 rejection 按策略处理不阻塞 publish
  - Channel API：isPersistenceEnabled/loadPersistedEvents/clearPersistedEvents/countPersistedEvents（存储失败静默回退）
  - 录制门控扩展：replay.enabled 或 eventPersistence 激活任一即录制（审计场景无需 replay）
- **oh-bridge 事件过滤链（FilterChain）**
  - FilterFn 类型：`(payload, event) => boolean | Promise<boolean>`，只读判定放行/拒绝（区别于中间件的转换语义）
  - Channel API：addFilter/removeFilter/getFilters/setFilterEnabled/clearFilters + 同名覆盖保留优先级与统计
  - 管道集成：中间件转换后、录制/分发前执行；拒绝短路（不录制不分发不持久化）
  - 安全侧错误处理：过滤函数抛错视为拒绝（防越权扩散）
  - 统计追踪：executedCount/rejectedCount 供诊断
  - 异步管道路由：配置过滤链后 publish 走异步管道；无管道保持 v0.2.x 同步快速路径
- **oh-inject 条件注入（registerConditional）**
  - ConditionalProvider 接口：when 谓词（接收容器引用 InjectContainerRef，环境感知）+ priority 排序 + 同名自动命名
  - selectProvider 核心选择：条件按 priority 升序评估，首个 when=true 选用并短路；无匹配回退默认 Provider；均无抛 PROVIDER_NOT_FOUND
  - when 抛错跳过（安全侧：一个坏条件不阻断解析，日志记录）
  - singleton selectionId 身份校验：缓存命中比对 selectionId（条件源 `c:<name>` / 默认源 `d`），条件变化/源切换触发重建避免过期实例
  - Container API：registerConditional/getConditionalProviders/clearConditionalProviders + has() 含条件检查
  - 异步默认回退：条件同步 + 默认 registerLazy 异步组合（条件不匹配时 resolveAsync 走异步路径）
- **oh-inject 工厂模式增强**
  - 静态工厂参数：Provider.factoryArgs（register/registerConditional 第 5/8 参数），工厂调用时首参传递
  - 动态参数覆盖：resolveWithArgs(key, args) 绕过缓存始终新建（多租户/多环境场景）
  - 缓存策略：cachePolicy（cache/no-cache/lazy-cache），no-cache 覆盖 singleton 默认缓存
  - 工厂组合：decorateFactory 装饰器组合（d1(d2(base)) 从外到内）+ 内置 memoizeFactory/validateFactory/wrapFactoryErrors
  - 组合工厂可直接注册（与 Container singleton 缓存/记忆化可叠加）
- **oh-state 状态同步（跨标签页）**
  - SyncBridge 传输层抽象：publish/subscribe/dispose（StorageEvent/BroadcastChannel/WebSocket 均可注入，不耦合具体通信机制）
  - SyncManager 核心：Store 注册表 + 状态广播 + 回环抑制（senderId 过滤 + applyingRemote 双重抑制）+ 序列去重（dedupeWindow 窗口）+ sync-request/response + 事件订阅
  - StorageEventBridge 内置浏览器桥：localStorage + storage 事件（天然回环抑制：当前标签页不触发自己的 storage 事件）+ senderId 兜底
  - Store 集成：sync 配置（manager/broadcastLocal/applyStrategy）——本地变更微任务合并广播、远端变更 replace/merge 应用、订阅者通知、不推入历史
  - Node 测试辅助：createMemoryStorage/createMemoryEventTarget（StorageLike/EventTargetLike 内存实现 + triggerStorageEvent）
  - 自定义 bridge 示例文档（WebSocket/BroadcastChannel）
- **oh-inject 动态模块加载（registerDynamic + resolveDynamic）**
  - ModuleLoader 加载器抽象：load(moduleId, options)（动态 import/远程 fetch/bundle require/热更新注册表均可注入，不耦合具体 bundler）
  - DynamicModuleConfig：loader（必填）+ retryCount（默认 1，失败重试）+ enabled
  - Provider 扩展：isDynamic/moduleId/moduleOptions（区别于 registerLazy 静态异步工厂——加载路径运行时可替换）
  - registerDynamic：字符串 moduleId（经 ModuleLoader）或工厂函数（兼容 registerLazy 语义）双模式
  - resolveDynamic：singleton Promise 缓存（并发共享加载）+ 失败清除缓存重试 + default 导出自动提取 + 同步 Provider 防御 + loader 缺失明确报错
  - onError 集成：加载失败统一经 wrapDynamicError 包装上报（ModuleLoader 原始错误保留类型，避免提前包装跳过上报）
  - 循环依赖检测复用异步机制（asyncPendingKeys）

#### Changed
- API 文档：state.md 补充历史 API/状态同步、bridge.md 补充回放/中间件/持久化/过滤链、inject.md 补充懒加载/条件注入/工厂增强/动态模块加载、persist.md 补充插件系统
- SubscribeOptions 新增 `replay` 选项；ChannelConfig 新增 `replay`/`middleware`/`eventPersistence`/`filters` 配置
- StoreDefinition 新增 `history`/`sync` 配置；Provider 新增 `isAsync`/`factoryArgs`/`cachePolicy`/`isDynamic`/`moduleId`/`moduleOptions` 标记
- InjectionConfig 新增 `dynamicModule` 配置；oh-state PersistConfig 新增 `delay`/`plugins`/`persistor` 字段；oh-persist PersistConfig 新增 `plugins` 字段
- BridgeErrorCode 新增 `PERSIST_FAILED` 枚举值
- register/registerConditional 签名扩展（factoryArgs/cachePolicy 可选参数，向后兼容）

#### Fixed
- oh-bridge handleError 双重调用（errorHandler='throw' 时 BridgeError 被外层 catch 重复处理 → onError 重复上报）
- oh-persist 版本迁移永不触发缺陷（persist 未写版本标记 → 伴生键元数据 `{key}:__meta__` 方案，状态数据纯净，旧数据向后兼容）
- oh-state HistoryManager push 栈语义（旧实现把新状态推入 past 导致 undo 弹回自身 → 改为旧 present 入 past + 清空 future）
- oh-state store.ts persist/load 占位实现替换为真实委托逻辑（persistor 注入路径 + 内置简化路径双轨）
- **oh-bridge publish 双重录制缺陷**（!hasPipeline + with-listener + replay.enabled 时 recordEvent 在早退块与同步路径各执行一次 → 移除同步路径重复录制，早退块统一录制）
- **oh-bridge eventPersistence 独立录制门控缺口**（recordEvent 仅由 replay.enabled 门控 → 审计场景无 replay 时持久化不触发；扩展为 replay.enabled || isPersistenceEnabled()）
- **oh-inject 条件 singleton 过期实例缺陷**（条件变化时工厂比较仅在 conditional 分支执行 → 默认源缓存返回过期条件实例；改为 selectionId 全源身份校验覆盖全部转换场景）
- **oh-state 远端同步污染 undo 历史缺陷**（applyState 触发的 reactive 变更被 scheduleHistoryPush 推入历史 → 远端变更非本地用户操作；scheduleHistoryPush 增加 applyingRemote 检查）

#### Metrics
- Unit tests: **700 tests / 22 suites 全部通过**（新增动态模块加载 18：加载/缓存/重试/default 提取/工厂模式/onError/条件组合）
- lint / type-check 全绿

#### Deferred（转入后续版本）
- C++ NAPI 加速引擎 → 需 OpenHarmony NAPI 交叉编译工具链
- Chrome DevTools 扩展 → 需 Remote Debugging 协议设计

---

### v0.2.0 (2026-12-26)

✅ Released — 性能优化与开发者体验提升

#### Added
- **oh-core 核心模块**
  - ErrorBoundary 错误边界（guard/guardAsync/report + 恢复策略 + 环形缓冲记录）
  - Logger 分级日志（silent/error/warn/info/debug + scope 作用域 + 历史过滤）
  - **Profiler 性能基准工具**（time/timeAsync/start-stop 计时 + avg/min/max/P95/P99 聚合统计 + 阈值告警冷却防抖）
  - **ReporterCenter 错误上报注册中心**（多 reporter 优先级排序 + filter 过滤 + 超时控制 + 分发历史）
  - timeSource 依赖注入（测试确定性时钟，生产 performance.now）
- **oh-devtools 开发者工具**
  - DevTools 单例注册表（Store/Container/EventBus/Persistor 四类注册器）
  - **Profiler 数据快照接入**（registerProfiler + snapshot 自动拉取性能数据）
  - 快照订阅机制 + 自动刷新（可选）
- **samples/devtools-panel**：ArkTS 状态可视化面板组件（四模块页签 + 性能分析页 + 空状态引导）
- 四模块全部 console 调用迁移到 Logger（21 处，可开关/分级/前缀）

#### Changed
- API 文档新增 core.md（502 行）、devtools.md（518 行）
- 文档站侧边栏 + API tab 扩展至 6 个模块入口

#### Fixed
- ErrorBoundary.subscribe 立即调用无错误保护 → 加 try/catch
- DevTools dispose 后 snapshot 仍污染历史 → 加 disposed 标志
- ReporterCenter reporterName 历史过滤误含 skipped → 仅匹配实际处理
- store.ts persist/load 方法日志错位（编辑冲突导致）

#### Hardened（健壮性审查，2026-12-26）
- **Profiler**：duration 有效性校验（NaN/Infinity/负值钳制为 0，防异常 timeSource 污染统计）；告警冷却修复（`?? 0` 误将首次告警判为冷却期内 → undefined 区分「从未告警」）
- **Logger**：构造函数支持初始配置（与 Profiler/ReporterCenter API 一致）
- **DevTools**：`registeredModules` 纳入 profiler（与四业务模块语义一致）
- **oh-bridge**：修复 handleError 双重调用（errorHandler='throw' 时 BridgeError 被外层 catch 重复处理 → onError 重复上报 + 错误嵌套包装）
- **oh-persist**：修复版本迁移永不触发缺陷（persist 未写版本标记 → migrateState 永远视为当前版本；改用伴生键元数据 `{key}:__meta__`，状态数据保持纯净，旧数据向后兼容）
- 新增边界测试套件：error-boundary-boundary（23）/ profiler-boundary（20）/ reporter-boundary（22）/ logger 构造（4）

#### Integrated（四模块核心链路集成，2026-12-26）
- 四模块配置新增 `profiler` / `onError` 可选注入点（鸭子类型，零循环依赖，不注入时行为与 v0.1.x 完全一致）：
  - oh-inject：`resolve` 工厂计时（`resolve:{key}`）+ 工厂错误上报（预期 InjectError 不上报）
  - oh-state：`callAction` 计时（`callAction:{name}`）+ action 错误上报（预期 StateError 不上报）
  - oh-bridge：`publish` 调度段计时（`publish:{channel}:{event}`）+ handler 错误上报（与 errorHandler 策略并行）
  - oh-persist：`persist/load/clear` 计时 + 适配器意外错误上报（预期 PersistError 不上报）
- 集成测试：oh-inject +9 / oh-state +8 / oh-bridge +7 / oh-persist +9

#### Metrics
- Unit tests: **366 tests / 15 suites 全部通过**（边界测试 69 + 集成测试 33 + 原有 264）
- lint / type-check / build 全绿

#### Deferred（v0.2.0 未完成项，转入后续版本）
- C++ NAPI 加速引擎（依赖图/状态通知/事件调度）→ 需 OpenHarmony NAPI 工具链，转入 v0.3.0
- Chrome DevTools 扩展（Remote Debugging 协议）→ 转入 v0.3.0

---

### v0.1.0 (2026-12-25)

**MVP Release** ✅

#### Added
- Project initialization
- Repository structure
- Basic documentation (README, CONTRIBUTING, CODE_OF_CONDUCT)
- License (Apache 2.0)
- oh-inject MVP (Container, Provider, Scope)
- oh-state MVP (Store, State, Action)
- Basic unit tests (20+)
- First sample (Counter app)

#### Metrics
- Unit test coverage: 60%+
- Sample: 1 (Counter)
- Lines of code: 1000+

---

### v1.0.0 (Planned)

**Stable Release** 🔜

#### Planned
- Complete documentation site (VitePress, in progress)
- Migration guide
- Performance benchmark suite
- XTS compatibility test
- Production-ready features
- C++ NAPI performance optimization (key paths)

#### Metrics (targets)
- Unit test coverage: 90%+
- Sample: 3+ (Counter, Todo List, E-commerce) — shipped early
- Lines of code: 6000+
- Performance: state update <1ms (verified in pure ArkTS layer)
- XTS: passed

---

## Version Link Legend

- [Unreleased]: https://atomgit.com/dickeryang/oh-arsenal/compare/v0.3.0...HEAD
- v0.1.0 / v0.2.0 / v0.3.0: shipped together on 2026-12-25 (MVP cycle, four modules)
- v1.0.0: planned (see ROADMAP.md)

---

## How to Update This Changelog

1. **Every PR**: Add a line under `[Unreleased]` section
2. **Every Release**: Move `[Unreleased]` changes to new version section
3. **Format**: Follow [Keep a Changelog](https://keepachangelog.com/) format
4. **Categories**:
   - `Added` for new features
   - `Changed` for changes in existing functionality
   - `Deprecated` for soon-to-be removed features
   - `Removed` for now removed features
   - `Fixed` for any bug fixes
   - `Security` for vulnerability fixes

---

**Note**: This project follows [Semantic Versioning](https://semver.org/):
- **MAJOR** version for incompatible API changes
- **MINOR** version for added functionality in a backwards compatible manner
- **PATCH** version for backwards compatible bug fixes