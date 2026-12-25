# 社区指南

> OH-Arsenal 社区运营指南

---

## 目录

- [社区愿景](#社区愿景)
- [社区治理](#社区治理)
- [贡献者指南](#贡献者指南)
- [社区活动](#社区活动)
- [企业支持](#企业支持)
- [社区资源](#社区资源)

---

## 社区愿景

### 使命

为 OpenHarmony/ArkTS 生态提供**世界级的应用基础设施**，让开发者能够：
- 用更少代码构建更复杂的应用
- 写出可测试、可维护、可扩展的高质量代码
- 享受与 Android/iOS 同等的开发体验

### 价值观

| 价值观 | 体现 |
|--------|------|
| **开放** | 开源、透明、包容 |
| **协作** | 尊重、友善、互助 |
| **质量** | 卓越、专业、持续改进 |
| **创新** | 探索、实验、引领 |
| **社区** | 共建、共享、共赢 |

### 长期愿景

成为 OpenHarmony 生态的 **Spring**——一个无处不在的基础设施，支撑从个人开发者到企业级应用的所有场景。

---

## 社区治理

### 治理结构

![社区治理结构](./guide/img/community-governance.svg)

### 角色与职责

| 角色 | 职责 | 权限 |
|------|------|------|
| **发起人** | 项目方向、架构决策、社区运营 | 合并 PR、发布版本 |
| **核心维护者** | 代码审查、Issue 处理、文档维护 | 合并 PR、管理 Issue |
| **贡献者** | 代码/文档贡献、问题反馈 | 提交 PR、创建 Issue |
| **社区成员** | 使用反馈、问题报告、讨论 | 创建 Issue、参与讨论 |

### 决策流程

![社区决策流程](./guide/img/community-decision-flow.svg)

| 决策类型 | 流程 |
|---------|------|
| **小型变更** | PR 审查 + 1 个维护者批准 |
| **中型变更** | PR 审查 + 2 个维护者批准 |
| **大型变更** | RFC（Request for Comments）+ 社区讨论 + 委员会批准 |
| **架构变更** | 技术委员会投票 |

---

## 贡献者指南

> ⚡ **想立即开始？** 最快的贡献路径：
> 1. 挑一个 [good first issue](https://atomgit.com/dickeryang/oh-arsenal/issues)（标签 `help wanted`）
> 2. 或修复文档错别字 / 补充示例注释（10 分钟即可完成首个 PR）
> 3. 完整流程见下方 [贡献流程](#贡献流程)

### 贡献类型

| 类型 | 说明 | 难度 |
|------|------|------|
| 🐛 **报告 Bug** | 发现问题，提交 Issue | 简单 |
| 💡 **提出新功能** | 建议新功能，提交 Issue | 简单 |
| 📝 **改进文档** | 修复错别字、补充说明 | 简单 |
| 🎨 **代码优化** | 性能优化、代码重构 | 中等 |
| ✨ **新功能开发** | 实现新功能 | 中等 |
| 🧪 **补充测试** | 增加测试覆盖率 | 中等 |
| 🌐 **翻译文档** | 中/英/其他语言翻译 | 简单 |

### 贡献流程

#### 1. Fork 仓库

```bash
# Fork 仓库后克隆
git clone https://atomgit.com/YOUR_USERNAME/oh-arsenal.git
cd oh-arsenal
```

#### 2. 创建分支

```bash
# 更新主分支
git checkout master
git pull upstream master

# 创建特性分支
git checkout -b feat/add-new-feature
# 或
git checkout -b fix/fix-bug-123
```

**分支命名规范**：
- `feat/` — 新功能
- `fix/` — Bug 修复
- `docs/` — 文档更新
- `refactor/` — 代码重构
- `test/` — 测试补充
- `chore/` — 构建/工具链更新

#### 3. 本地开发

```bash
# 编写代码
# ...

# 运行测试
npm test

# 运行 lint
npm run lint

# 运行示例验证
npm run sample:counter
```

**开发原则**：
- **小步提交**：每个 commit 只做一件事
- **测试先行**：先写测试，再写实现
- **文档同步**：代码变更时更新文档
- **向后兼容**：除非必要，不破坏现有 API

#### 4. 提交 PR

```bash
# 提交变更
git add .
git commit -m "feat: add new feature"

# 推送到 Fork
git push origin feat/add-new-feature

# 在 AtomGit/GitHub 上创建 PR
```

**PR 标题规范**：
```
<type>(<scope>): <subject>

示例：
feat(inject): add singleton scope support
fix(state): prevent memory leak in proxy handler
docs(readme): update installation instructions
```

#### 5. 代码审查

- **响应反馈**：及时响应审查意见
- **修改代码**：根据反馈修改代码
- **重新提交**：推送新的 commit

**审查标准**：
- ✅ 代码正确性
- ✅ 测试覆盖率
- ✅ 性能影响
- ✅ 文档完整性
- ✅ 向后兼容性

#### 6. 合并 PR

- **维护者合并**：审查通过后由维护者合并
- **Squash 合并**：默认使用 Squash 合并（保持历史清晰）
- **删除分支**：合并后删除特性分支

### 代码规范

#### TypeScript/ArkTS 规范

**命名规范**：

| 类别 | 规范 | 示例 |
|------|------|------|
| 类/接口 | PascalCase | `Container`, `ReactiveState` |
| 函数/方法 | camelCase | `defineStore`, `resolve` |
| 常量 | UPPER_SNAKE_CASE | `DEFAULT_SCOPE` |
| 变量 | camelCase | `userName`, `itemCount` |
| 私有属性 | 前缀 `_` | `_internalState` |
| 泛型 | 单字母或 T 开头 | `T`, `TState`, `TAction` |

**代码风格**：

```typescript
// ✅ 好的代码
export class Container {
  private _providers: Map<string, Provider> = new Map();
  
  public resolve<T>(key: string): T {
    const provider = this._providers.get(key);
    if (!provider) {
      throw new Error(`Provider not found: ${key}`);
    }
    return provider.factory() as T;
  }
}
```

#### 提交规范

使用 [Conventional Commits](https://www.conventionalcommits.org/) 规范：

```
<type>(<scope>): <subject>

<body>

<footer>
```

**Type 类型**：
- `feat` — 新功能
- `fix` — Bug 修复
- `docs` — 文档更新
- `style` — 代码格式调整
- `refactor` — 代码重构
- `perf` — 性能优化
- `test` — 测试补充
- `chore` — 构建/工具链更新

**示例**：
```
feat(inject): add singleton scope support

Add singleton scope to Container, which ensures
only one instance is created per provider.

Closes #42
```

---

## 社区活动

### 定期活动

| 活动 | 频率 | 说明 |
|------|------|------|
| **社区会议** | 每月 | 讨论项目方向、进展 |
| **代码审查日** | 每周 | 集中审查 PR |
| **Bug 修复周** | 每季度 | 集中修复 Bug |
| **文档完善周** | 每季度 | 集中完善文档 |
| **黑客松** | 每半年 | 集中开发新功能 |

### 活动组织

#### 社区会议

**时间**：每月第一个周五 20:00-21:00（北京时间）

**议程**：
1. 项目进展汇报（15 分钟）
2. 议题讨论（30 分钟）
3. 自由讨论（15 分钟）

**参与方式**：
- 线上会议（腾讯会议/Zoom）
- 会议记录公开

#### 代码审查日

**时间**：每周六 10:00-12:00（北京时间）

**内容**：
- 集中审查待合并的 PR
- 讨论代码质量问题
- 分享最佳实践

#### Bug 修复周

**时间**：每季度最后一周

**内容**：
- 集中修复高优先级 Bug
- 提升测试覆盖率
- 优化性能

#### 黑客松

**时间**：每半年一次，持续 2-3 天

**内容**：
- 集中开发新功能
- 创建新示例应用
- 完善文档和教程

### 活动宣传

- **AtomGit**：发布活动公告
- **社区论坛**：发布活动公告
- **社交媒体**：发布活动信息
- **邮件列表**：发送活动通知

---

## 企业支持

### 企业需求

| 需求 | 说明 |
|------|------|
| **技术支持** | 技术咨询、问题诊断 |
| **定制开发** | 根据企业需求定制功能 |
| **培训服务** | 团队培训、技术分享 |
| **长期支持** | LTS 版本、安全补丁 |

### 企业支持计划

| 计划 | 内容 | 费用 |
|------|------|------|
| **社区版** | 开源使用、社区支持 | 免费 |
| **企业版** | 优先支持、定制开发 | 按需报价 |
| **赞助计划** | 资金赞助、品牌曝光 | 按需协商 |

### 企业案例

我们欢迎企业分享使用案例：

- **案例提交**：提交使用案例到社区
- **案例展示**：在社区网站展示
- **案例分享**：在社区会议分享

### 联系方式

- **邮箱**：dickeryang@foxmail.com
- **主题**：[企业支持] 您的公司名称
- **内容**：描述您的需求和期望

---

## 社区资源

### 官方资源

| 资源 | 链接 |
|------|------|
| **项目仓库** | https://atomgit.com/dickeryang/oh-arsenal |
| **文档网站** | 待建设 |
| **示例应用** | `samples/` 目录 |
| **Issue 跟踪** | https://atomgit.com/dickeryang/oh-arsenal/issues |
| **讨论区** | https://atomgit.com/dickeryang/oh-arsenal/discussions |

### 社区资源

| 资源 | 说明 |
|------|------|
| **社区论坛** | 讨论项目相关话题 |
| **邮件列表** | 接收项目更新通知 |
| **Wiki** | 社区维护的知识库 |
| **聊天室** | 实时讨论（待建设） |

### 学习资源

| 资源 | 说明 |
|------|------|
| **快速开始** | `docs/guide/getting-started.md` |
| **API 文档** | `docs/api/` 目录 |
| **最佳实践** | `docs/guide/best-practices.md` |
| **架构设计** | `docs/guide/architecture.md` |
| **示例应用** | `samples/` 目录 |

### 开发资源

| 资源 | 说明 |
|------|------|
| **开发指南** | `CONTRIBUTING.md` |
| **行为准则** | `CODE_OF_CONDUCT.md` |
| **路线图** | `ROADMAP.md` |
| **CHANGELOG** | `CHANGELOG.md` |

---

## 社区准则

### 我们的承诺

我们为成员、贡献者和领导者创造一个无骚扰的体验，无论年龄、体型、可见与否、残疾、种族、性别特征、性别认同和表达、经验水平、教育、社会经济地位、国籍、个人外貌、种族、宗教或性 identity 和 orientation。

### 我们的标准

有助于创造我们社区积极环境的行为包括：

- 对他人表现出同理心和善意
- 使用欢迎语言和包容性词汇
- 对不同观点和经验保持耐心
- 积极倾听并回应同理心
- 对社区成员负责，并帮助他们及时有效地解决顾虑
- 关注对社区整体有利的事情，而不仅仅是对个人有利的事情

### 不可接受的行为

以下行为是我们社区成员不可接受的：

- 使用性化的语言或图像，以及不必要的性关注或性骚扰
- 恶意挑衅、贬损性评论、人身攻击或政治攻击
- 公开或私人骚扰
- 发布他人的私人信息，如物理或电子地址，未经明确许可
- 在专业场合或其他合理场合被认为不适当的其他行为

### 执行责任

社区领导者负责澄清和执行我们的可接受行为标准，并将采取适当和公平的纠正措施来响应他们认为任何不适当、威胁性、攻击性或有害的任何行为。

### 适用范围

本行为准则适用于所有社区空间，也适用于个人在公共空间代表其社区时。

### 执行

虐待、骚扰或其他不可接受行为可以通过联系 dickeryang@foxmail.com 向负责执行的社区领导者报告。所有投诉将被及时、公正地审查和调查。

---

## 获取帮助

### 常见问题

**Q: 如何报告 Bug？**

A: 提交 Issue，包含以下信息：
- 环境：设备型号、API 版本、DevEco Studio 版本
- 复现步骤：详细的步骤描述
- 预期行为：应该发生什么
- 实际行为：实际发生了什么
- 日志/截图：如有

**Q: 如何提出新功能？**

A: 提交 Issue，包含以下信息：
- 使用场景：为什么需要这个功能
- 期望 API：希望的 API 设计
- 替代方案：是否有其他解决方案
- 实现思路：如有技术实现思路

**Q: 如何贡献代码？**

A: 按照上述贡献流程，确保：
- 代码符合规范
- 测试覆盖充分
- 文档已更新
- PR 描述清晰

**Q: 代码审查需要多久？**

A: 通常 1-3 个工作日，复杂变更可能需要更长时间。

**Q: 多久能收到回复？**

A: 通常 1-2 个工作日，周末可能延迟。

### 联系方式

- **邮箱**：dickeryang@foxmail.com
- **AtomGit**：dickeryang
- **项目仓库**：https://atomgit.com/dickeryang/oh-arsenal

---

**文档版本**：v1.0  
**最后更新**：2026-12-25  
**维护者**：行者 <dickeryang@foxmail.com>