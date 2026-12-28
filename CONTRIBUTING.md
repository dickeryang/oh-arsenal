# 贡献指南

感谢您考虑为 OH-Arsenal 做贡献！本指南将帮助您快速上手。

---

## 目录

- [行为准则](#行为准则)
- [如何贡献](#如何贡献)
- [开发环境 setup](#开发环境-setup)
- [贡献流程](#贡献流程)
- [代码规范](#代码规范)
- [测试要求](#测试要求)
- [文档要求](#文档要求)
- [提交规范](#提交规范)

---

## 行为准则

本项目遵循 [贡献者公约](CODE_OF_CONDUCT.md)。参与项目即表示您同意遵守其行为准则。

简而言之：
- **尊重**：友善、包容、尊重不同观点
- **建设性**：提供有建设性的反馈
- **专业**：关注问题本身，而非个人
- **零容忍**：骚扰、歧视、人身攻击

---

## 如何贡献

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

### 开始前

1. **搜索现有 Issue**：避免重复提交
2. **讨论大型变更**：先开 Issue 讨论，获得反馈后再动手
3. **阅读代码**：理解现有架构和设计决策
4. ** Fork 仓库**：点击仓库右上角的 Fork 按钮

---

## 开发环境 setup

### 前置要求

| 工具 | 版本 | 用途 |
|------|------|------|
| **Node.js** | 18+（推荐 20.x） | 构建与测试（含 npm） |
| **DevEco Studio** | 5.0+ | 编译 `samples/*.ets` ArkTS 示例、真机调试与堆快照 |
| **OpenHarmony SDK** | API 12+ | DevEco Studio 内置，提供 `hdc` / NDK |
| **Git** | 最新 | 版本控制 |

> 当前源码与单元测试基于 TypeScript + Jest（Node 环境），本地开发入口是 npm；HAR 与 NAPI 交叉编译通过 `npm run build:har` 调用 DevEco Studio 内置 Hvigor，ohpm 仅用于后续三方库发布。

### 环境搭建步骤

```bash
# 1. Fork 并 clone 仓库
git clone https://atomgit.com/dickeryang/oh-arsenal.git
cd oh-arsenal

# 2. 安装依赖
npm ci

# 3. 运行测试与质量检查
npm test
npm run lint
npm run type-check

# 4. 构建输出（dist/）与示例验证（无需真机）
npm run build
npm run verify:samples

# 5. 构建 HAR 与 NAPI .so（需 DevEco Studio；产物在 dist/）
npm run build:har

# 5b. 构建 AGC 云测宿主包（未签名 HAP/APP，签名与送测见 harmony/README.md）
npm run build:host

# 6. 启动 Chrome DevTools 本地中继（另开终端，默认 ws://127.0.0.1:9229）
npm run devtools:bridge
```

### Chrome DevTools 扩展

在 Chrome 打开 `chrome://extensions` → 开启「开发者模式」→「加载已解压的扩展程序」→ 选择 `chrome-extension/`，在 DevTools 中切换到 **OH-Arsenal** 面板并连接 `ws://127.0.0.1:9229`。详见 `chrome-extension/README.md`。

### 真机 / 模拟器与堆快照

`npm test` 不依赖设备；内存泄漏检测的真机验证需先准备在线设备：

1. **真机**：OpenHarmony 5.0（API 12+）开启 USB 调试并连接，执行 `$DEVECO_SDK_HOME/default/openharmony/toolchains/hdc list targets` 确认非空
2. **模拟器**：DevEco Studio → Device Manager 下载 API 12 模拟器镜像并启动，再用 `hdc list targets` 确认
3. **堆快照**：DevEco Studio Profiler → Heap Snapshot，或 `hdc` 导出 rawheap 后使用 SDK `toolchains/rawheap_translator` 解析；Node 侧可用 `node --expose-gc` 验证 WeakRef/FinalizationRegistry 回收语义

### IDE 配置

1. **ArkTS 示例**：在 DevEco Studio 中打开 `samples/` 下的示例，配置 OpenHarmony SDK 后编译运行
2. **SDK 配置**：File → Project Structure → 选择 OpenHarmony SDK
3. **运行配置**：Edit Configurations → 添加 ArkTS 运行配置

### 调试技巧

- **断点调试**：在代码行号旁点击设置断点
- **日志查看**：使用 `hilog` 命令查看设备日志
- **性能分析**：使用 DevEco Studio 的 Profiler 工具

---

## 贡献流程

### 标准流程

```
Fork 仓库
   │
   ▼
创建特性分支
   │
   ▼
本地开发 + 测试
   │
   ▼
提交 PR
   │
   ▼
代码审查
   │
   ▼
合并 PR
```

### 详细步骤

#### 1. 创建特性分支

```bash
# 更新主分支
git checkout master
git pull upstream master

# 创建特性分支
git checkout -b feat/add-new-feature
# 或
git checkout -b fix/fix-bug-123
# 或
git checkout -b docs/update-readme
```

**分支命名规范**：
- `feat/` — 新功能
- `fix/` — Bug 修复
- `docs/` — 文档更新
- `refactor/` — 代码重构
- `test/` — 测试补充
- `chore/` — 构建/工具链更新

#### 2. 本地开发

```bash
# 编写代码
# ...

# 运行测试
npm test

# 运行 lint 与类型检查
npm run lint
npm run type-check

# 运行示例验证（ArkTS 示例需在 DevEco Studio 中编译）
```

**开发原则**：
- **小步提交**：每个 commit 只做一件事
- **测试先行**：先写测试，再写实现
- **文档同步**：代码变更时更新文档
- **向后兼容**：除非必要，不破坏现有 API

#### 3. 提交 PR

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

**PR 描述模板**：
```markdown
## 变更类型
- [ ] 🐛 Bug 修复
- [ ] ✨ 新功能
- [ ] 💄 UI/样式调整
- [ ] ♻️ 重构
- [ ] 📝 文档更新
- [ ] ✅ 测试补充

## 变更内容
简要描述本次变更的内容

## 关联 Issue
Closes #123

## 测试
- [ ] 单元测试通过
- [ ] 集成测试通过
- [ ] 手动测试通过

## 截图（如适用）
如有 UI 变更，请附上截图

## 检查清单
- [ ] 代码符合规范
- [ ] 测试覆盖充分
- [ ] 文档已更新
- [ ] CHANGELOG 已更新
```

#### 4. 代码审查

- **响应反馈**：及时响应审查意见
- **修改代码**：根据反馈修改代码
- **重新提交**：推送新的 commit

**审查标准**：
- ✅ 代码正确性
- ✅ 测试覆盖率
- ✅ 性能影响
- ✅ 文档完整性
- ✅ 向后兼容性

#### 5. 合并 PR

- **维护者合并**：审查通过后由维护者合并
- **Squash 合并**：默认使用 Squash 合并（保持历史清晰）
- **删除分支**：合并后删除特性分支

---

## 代码规范

### TypeScript/ArkTS 规范

#### 命名规范

| 类别 | 规范 | 示例 |
|------|------|------|
| 类/接口 | PascalCase | `Container`, `ReactiveState` |
| 函数/方法 | camelCase | `defineStore`, `resolve` |
| 常量 | UPPER_SNAKE_CASE | `DEFAULT_SCOPE` |
| 变量 | camelCase | `userName`, `itemCount` |
| 私有属性 | 前缀 `_` | `_internalState` |
| 泛型 | 单字母或 T 开头 | `T`, `TState`, `TAction` |

#### 代码风格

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

// ❌ 不好的代码
export class container {
  private providers: any = {};
  
  public Resolve(key: string) {
    var provider = this.providers[key];
    if (provider == null) {
      throw new Error('not found');
    }
    return provider.factory();
  }
}
```

#### 注释规范

```typescript
/**
 * 定义一个状态 Store。
 * 
 * @param name - Store 的唯一标识符
 * @param definition - Store 的定义
 * @returns Store 实例
 * 
 * @example
 * ```typescript
 * const counterStore = defineStore('counter', {
 *   state: () => ({ count: 0 }),
 *   actions: {
 *     increment() { this.count++ }
 *   }
 * });
 * ```
 */
export function defineStore(name: string, definition: StoreDefinition): Store {
  // 实现代码
  
  // 单行注释：解释"为什么"，而非"做什么"
  // ✅ 好的注释：// 使用微任务队列避免同步更新导致的性能问题
  // ❌ 不好的注释：// 这里使用 queueMicrotask
}
```

### C++ 规范

#### 命名规范

| 类别 | 规范 | 示例 |
|------|------|------|
| 类/结构体 | PascalCase | `DependencyGraph` |
| 函数 | PascalCase | `ResolveDependency` |
| 变量 | camelCase | `depCount` |
| 常量 | k 前缀 + PascalCase | `kMaxDepth` |
| 成员变量 | 后缀 `_` | `graph_` |
| 全局变量 | g 前缀 | `g_container` |

#### 代码风格

```cpp
// ✅ 好的代码
class DependencyGraph {
 public:
  explicit DependencyGraph(size_t initial_capacity = 16)
      : graph_(), capacity_(initial_capacity) {}
  
  Dependency* Resolve(const std::string& name) {
    auto it = graph_.find(name);
    if (it == graph_.end()) {
      return nullptr;
    }
    return &it->second;
  }
  
 private:
  std::unordered_map<std::string, Dependency> graph_;
  size_t capacity_;
};

// ❌ 不好的代码
class dependencyGraph {
 public:
  DependencyGraph(int size) {
    graph = {};
    capacity = size;
  }
  
  Dependency* resolve(string name) {
    auto it = graph.find(name);
    if (it == graph.end()) {
      return NULL;
    }
    return &it->second;
  }
 private:
  unordered_map<string, Dependency> graph;
  int capacity;
};
```

### 文件组织

```
oh-arsenal/
├── src/
│   ├── oh-inject/          # 依赖注入模块
│   │   ├── index.ts        # 模块入口
│   │   ├── container.ts    # 容器实现
│   │   ├── provider.ts     # Provider 实现
│   │   └── types.ts        # 类型定义
│   ├── oh-state/          # 状态管理模块
│   ├── oh-bridge/        # 事件总线模块
│   └── oh-persist/       # 持久化模块
├── tests/
│   ├── oh-inject/
│   ├── oh-state/
│   └── ...
├── samples/                  # 所有示例项目统一放在此目录（见 samples/README.md）
│   ├── counter/
│   ├── todo-list/
│   ├── e-commerce/
│   ├── devtools-panel/
│   ├── enterprise-config/
│   ├── observability/
│   └── advanced-patterns/
└── docs/
    ├── API_REFERENCE.md
    ├── DEV_GUIDE.md
    └── ...
```

---

## 测试要求

### 测试覆盖率

| 模块 | 最低覆盖率 |
|------|-----------|
| 核心模块（oh-inject, oh-state） | 80%+ |
| 辅助模块（oh-bridge, oh-persist） | 70%+ |
| 工具函数 | 90%+ |

### 测试类型

| 类型 | 工具 | 示例 |
|------|------|------|
| 单元测试 | Jest / Hypium | 测试单个函数/类 |
| 集成测试 | 自定义框架 | 测试模块间交互 |
| 性能测试 | benchmark.js | 测试关键路径性能 |
| 内存测试 | heapdump | 检测内存泄漏 |

### 测试编写规范

```typescript
// ✅ 好的测试
describe('Container', () => {
  describe('resolve()', () => {
    it('should return dependency when registered', () => {
      const container = new Container();
      container.register('db', () => new Database());
      
      const db = container.resolve<Database>('db');
      
      expect(db).toBeInstanceOf(Database);
    });
    
    it('should throw error when dependency not found', () => {
      const container = new Container();
      
      expect(() => {
        container.resolve('nonexistent');
      }).toThrow('Provider not found: nonexistent');
    });
  });
});

// ❌ 不好的测试
describe('Container', () => {
  it('test resolve', () => {
    const container = new Container();
    container.register('db', () => new Database());
    const db = container.resolve('db');
    // 没有断言！
  });
});
```

### 测试命名规范

```
should + 预期行为 + when + 条件

示例：
- should return dependency when registered
- should throw error when dependency not found
- should cache singleton instance when scope is singleton
```

---

## 文档要求

### 必须更新的文档

| 变更类型 | 必须更新的文档 |
|---------|---------------|
| 新增功能 | API 参考、开发指南、CHANGELOG |
| API 变更 | API 参考、迁移指南、CHANGELOG |
| Bug 修复 | CHANGELOG |
| 性能优化 | 性能基准测试报告 |

### 文档编写规范

- **Markdown 格式**：使用标准 Markdown
- **代码示例**：必须可运行
- **类型签名**：必须完整
- **示例链接**：必须有效

### API 文档模板

```typescript
/**
 * 注册一个 Provider 到容器。
 * 
 * @param key - Provider 的唯一标识符
 * @param factory - Provider 的工厂函数
 * @param scope - 作用域（'singleton' | 'transient'）
 * 
 * @example
 * ```typescript
 * container.register('db', () => new Database(), 'singleton');
 * ```
 */
export function register(
  key: string,
  factory: () => any,
  scope: Scope = 'transient'
): void {
  // ...
}
```

---

## 提交规范

### Commit Message 规范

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
- `style` — 代码格式调整（不影响功能）
- `refactor` — 代码重构（ neither fix nor feat）
- `perf` — 性能优化
- `test` — 测试补充
- `chore` — 构建/工具链/依赖更新

**Scope 范围**（可选）：
- `inject` — oh-inject 模块
- `state` — oh-state 模块
- `bridge` — oh-bridge 模块
- `persist` — oh-persist 模块
- `docs` — 文档
- `ci` — CI/CD

**Subject 主题**：
- 使用祈使句（"add" 而非 "added"）
- 首字母小写
- 不超过 50 字符
- 结尾不加句号

**Body 正文**（可选）：
- 详细描述变更内容和原因
- 每行不超过 72 字符

**Footer 脚注**（可选）：
- `Closes #123` — 关联 Issue
- `BREAKING CHANGE:` — 破坏性变更说明

**示例**：
```
feat(inject): add singleton scope support

Add singleton scope to Container, which ensures
only one instance is created per provider.

Closes #42
```

### CHANGELOG 更新

每次发布版本时更新 `CHANGELOG.md`：

```markdown
## [v0.2.0] - 2026-12-25

### Added
- 新增 oh-bridge 事件总线模块 (#45)
- 新增 `@Subscribe` 装饰器 (#46)

### Changed
- 优化 oh-state 性能，状态更新延迟降低 30% (#47)

### Fixed
- 修复 oh-inject 循环依赖检测的 bug (#48)

### Deprecated
- 废弃 `Container.resolveAll()`，改用 `Container.resolveBatch()` (#49)

### Removed
- 移除对 API 11 的支持 (#50)

### Security
- 修复序列化反序列化的安全漏洞 (#51)
```

---

## 常见问题

### Q: 如何报告 Bug？

A: 提交 Issue，包含以下信息：
- **环境**：设备型号、API 版本、DevEco Studio 版本
- **复现步骤**：详细的步骤描述
- **预期行为**：应该发生什么
- **实际行为**：实际发生了什么
- **日志/截图**：如有

### Q: 如何提出新功能？

A: 提交 Issue，包含以下信息：
- **使用场景**：为什么需要这个功能
- **期望 API**：希望的 API 设计
- **替代方案**：是否有其他解决方案
- **实现思路**：如有技术实现思路

### Q: 如何贡献代码？

A: 按照上述贡献流程，确保：
- 代码符合规范
- 测试覆盖充分
- 文档已更新
- PR 描述清晰

### Q: 代码审查需要多久？

A: 通常 1-3 个工作日，复杂变更可能需要更长时间。

### Q: 多久能收到回复？

A: 通常 1-2 个工作日，周末可能延迟。

---

## 获取帮助

- **文档**：查看 [docs/](docs/) 目录
- **Issue**：搜索或创建 [Issue](https://atomgit.com/dickeryang/oh-arsenal/issues)
- **讨论**：参与 [Discussions](https://atomgit.com/dickeryang/oh-arsenal/discussions)
- **社区**：加入 [OpenHarmony 社区](https://gitee.com/openharmony/community)

---

**再次感谢您的贡献！** 🎉