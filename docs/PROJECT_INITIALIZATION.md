# 项目初始化指南

本文档记录 OH-Arsenal 项目的初始化步骤和配置。

---

## 目录结构

```
oh-arsenal/
├── docs/                          # 项目文档
│   ├── OPEN_SOURCE_SUPPORT_APPLICATION.md  # 开源支持申请材料
│   ├── PROJECT_WHITEPAPER.md               # 项目规划白皮书
│   ├── PROJECT_INITIALIZATION.md             # 本文档
│   ├── API_REFERENCE.md            # API 参考（待编写）
│   ├── DEV_GUIDE.md               # 开发指南（待编写）
│   └── BEST_PRACTICES.md         # 最佳实践（待编写）
├── oh-inject/                    # 依赖注入模块
│   ├── src/
│   │   ├── index.ts             # 模块入口
│   │   ├── container.ts         # 容器实现
│   │   ├── provider.ts          # Provider 实现
│   │   └── types.ts             # 类型定义
│   └── tests/
│       └── container.test.ts
├── oh-state/                    # 状态管理模块
│   ├── src/
│   │   ├── index.ts
│   │   ├── store.ts
│   │   ├── reactive.ts
│   │   └── types.ts
│   └── tests/
│       └── store.test.ts
├── oh-bridge/                   # 事件总线模块
│   ├── src/
│   │   ├── index.ts
│   │   ├── event-bus.ts
│   │   ├── channel.ts
│   │   └── types.ts
│   └── tests/
│       └── event-bus.test.ts
├── oh-persist/                  # 持久化模块
│   ├── src/
│   │   ├── index.ts
│   │   ├── persistor.ts
│   │   ├── serializer.ts
│   │   └── types.ts
│   └── tests/
│       └── persistor.test.ts
├── samples/                     # 示例代码
│   ├── counter/                 # 计数器示例
│   ├── todo-list/               # 待办清单示例
│   └── e-commerce/              # 电商首页示例
├── scripts/                    # 构建脚本
│   ├── build.sh
│   ├── test.sh
│   └── lint.sh
├── .gitignore
├── .gitattributes
├── README.md
├── LICENSE
├── CONTRIBUTING.md
├── CODE_OF_CONDUCT.md
└── CHANGELOG.md
```

---

## 初始化步骤

### 1. 创建 Git 仓库

```bash
# 在本地初始化 Git
cd oh-arsenal
git init

# 添加远程仓库（假设已创建 AtomGit 仓库）
git remote add origin https://atomgit.com/dickeryang/oh-arsenal.git

# 首次提交
git add .
git commit -m "chore: initial project setup"
git push -u origin main
```

### 2. 配置开发环境

#### 2.1 安装依赖

```bash
# 使用 ohpm（OpenHarmony 包管理器）
ohpm install

# 或使用 npm（如果兼容）
npm install
```

#### 2.2 配置 IDE

**DevEco Studio 配置**：

1. 打开项目：`File → Open → 选择 oh-arsenal 目录`
2. 配置 SDK：`File → Project Structure → SDK Location`
3. 选择 OpenHarmony SDK（API 12+）
4. 同步项目：`Build → Sync and Refresh Project`

**VS Code 配置**（可选）：

```json
// .vscode/settings.json
{
  "typescript.tsdk": "node_modules/typescript/lib",
  "editor.formatOnSave": true,
  "editor.codeActionsOnSave": {
    "source.organizeImports": true
  }
}
```

#### 2.3 配置 Git

```bash
# 设置用户信息
git config user.name "Your Name"
git config user.email "your.email@example.com"

# 配置 .gitattributes（行尾符）
echo "* text=auto eol=lf" > .gitattributes
```

### 3. 配置 CI/CD

#### 3.1 GitHub Actions（如使用 GitHub）

创建 `.github/workflows/ci.yml`：

```yaml
name: CI

on:
  push:
    branches: [ main ]
  pull_request:
    branches: [ main ]

jobs:
  test:
    runs-on: ubuntu-latest
    
    steps:
    - uses: actions/checkout@v3
    
    - name: Setup Node.js
      uses: actions/setup-node@v3
      with:
        node-version: '18'
    
    - name: Install dependencies
      run: npm install
    
    - name: Run tests
      run: npm test
    
    - name: Run lint
      run: npm run lint
    
    - name: Build
      run: npm run build
```

#### 3.2 AtomGit CI（如使用 AtomGit）

创建 `.atomgit/workflows/ci.yml`（参考 AtomGit 文档）：

```yaml
name: CI

on:
  push:
    branches: [ main ]
  pull_request:
    branches: [ main ]

jobs:
  test:
    runs-on: ubuntu-latest
    
    steps:
    - uses: actions/checkout@v3
    
    - name: Setup Node.js
      uses: actions/setup-node@v3
      with:
        node-version: '18'
    
    - name: Install dependencies
      run: npm install
    
    - name: Run tests
      run: npm test
```

### 4. 配置代码规范

#### 4.1 ESLint

创建 `.eslintrc.js`：

```javascript
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  plugins: ['@typescript-eslint'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
  ],
  rules: {
    '@typescript-eslint/explicit-function-return-type': 'warn',
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
  },
};
```

#### 4.2 Prettier

创建 `.prettierrc`：

```json
{
  "semi": true,
  "trailingComma": "es5",
  "singleQuote": true,
  "printWidth": 100,
  "tabWidth": 2
}
```

#### 4.3 TypeScript 配置

创建 `tsconfig.json`：

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "ESNext",
    "lib": ["ES2020"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "outDir": "./dist",
    "rootDir": "./src"
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist", "tests"]
}
```

### 5. 创建基础代码

#### 5.1 主入口文件

创建 `src/index.ts`：

```typescript
/**
 * OH-Arsenal - ArkTS 高性能响应式状态管理与依赖注入框架
 * 
 * @packageDocumentation
 */

// 导出 oh-inject 模块
export { Container, Provide, Inject } from './oh-inject';
export type { Provider, Scope } from './oh-inject';

// 导出 oh-state 模块
export { defineStore, UseStore } from './oh-state';
export type { StoreDefinition, StoreActions } from './oh-state';

// 导出 oh-bridge 模块
export { createEventBus } from './oh-bridge';
export type { EventBus, Channel, EventPayload } from './oh-bridge';

// 导出 oh-persist 模块
export { definePersistor } from './oh-persist';
export type { Persistor, Serializer } from './oh-persist';
```

#### 5.2 核心模块骨架

创建 `src/oh-inject/container.ts`：

```typescript
import type { Provider, Scope } from './types';

/**
 * 依赖注入容器
 */
export class Container {
  private providers: Map<string, Provider> = new Map();
  private instances: Map<string, any> = new Map();
  
  /**
   * 注册一个 Provider
   */
  register<T>(key: string, factory: () => T, scope: Scope = 'transient'): void {
    this.providers.set(key, { factory, scope });
  }
  
  /**
   * 解析依赖
   */
  resolve<T>(key: string): T {
    const provider = this.providers.get(key);
    if (!provider) {
      throw new Error(`Provider not found: ${key}`);
    }
    
    // Singleton 作用域：缓存实例
    if (provider.scope === 'singleton') {
      if (!this.instances.has(key)) {
        this.instances.set(key, provider.factory());
      }
      return this.instances.get(key) as T;
    }
    
    // Transient 作用域：每次创建新实例
    return provider.factory() as T;
  }
  
  /**
   * 清除容器
   */
  clear(): void {
    this.providers.clear();
    this.instances.clear();
  }
}
```

创建 `src/oh-inject/types.ts`：

```typescript
/**
 * Provider 定义
 */
export interface Provider {
  factory: () => any;
  scope: Scope;
}

/**
 * 作用域类型
 */
export type Scope = 'singleton' | 'transient';
```

#### 5.3 测试文件

创建 `tests/oh-inject/container.test.ts`：

```typescript
import { Container } from '../../src/oh-inject/container';

describe('Container', () => {
  let container: Container;
  
  beforeEach(() => {
    container = new Container();
  });
  
  describe('register()', () => {
    it('should register a provider', () => {
      container.register('db', () => new Database());
      
      const db = container.resolve<Database>('db');
      expect(db).toBeInstanceOf(Database);
    });
  });
  
  describe('resolve()', () => {
    it('should throw error when provider not found', () => {
      expect(() => {
        container.resolve('nonexistent');
      }).toThrow('Provider not found: nonexistent');
    });
    
    it('should return singleton instance', () => {
      container.register('db', () => new Database(), 'singleton');
      
      const db1 = container.resolve<Database>('db');
      const db2 = container.resolve<Database>('db');
      
      expect(db1).toBe(db2);
    });
    
    it('should return new instance for transient scope', () => {
      container.register('db', () => new Database(), 'transient');
      
      const db1 = container.resolve<Database>('db');
      const db2 = container.resolve<Database>('db');
      
      expect(db1).not.toBe(db2);
    });
  });
});

// Mock 类
class Database {}
```

### 6. 创建示例代码

创建 `samples/counter/index.ets`：

```typescript
import { defineStore, UseStore } from '@oh-arsenal/state';

// 定义 Store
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

// 使用 Store
@Entry
@Component
struct CounterPage {
  @UseStore counterStore;
  
  build() {
    Column({ space: 20 }) {
      Text(`${this.counterStore.count}`)
        .fontSize(60)
        .fontWeight(FontWeight.Bold)
      
      Row({ space: 20 }) {
        Button('-')
          .fontSize(30)
          .onClick(() => {
            this.counterStore.decrement();
          })
        
        Button('+')
          .fontSize(30)
          .onClick(() => {
            this.counterStore.increment();
          })
      }
      
      Button('Reset')
        .fontSize(20)
        .onClick(() => {
          this.counterStore.reset();
        })
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
  }
}
```

### 7. 创建构建脚本

创建 `scripts/build.sh`：

```bash
#!/bin/bash

# 构建脚本
set -e

echo "🔨 Building OH-Arsenal..."

# 清理旧构建
rm -rf dist

# 编译 TypeScript
npx tsc

# 复制文件
cp -r src dist/src

echo "✅ Build complete!"
```

创建 `scripts/test.sh`：

```bash
#!/bin/bash

# 测试脚本
set -e

echo "🧪 Running tests..."

# 运行单元测试
npx jest

echo "✅ Tests passed!"
```

创建 `scripts/lint.sh`：

```bash
#!/bin/bash

# Lint 脚本
set -e

echo "🔍 Running lint..."

# 运行 ESLint
npx eslint src --ext .ts,.tsx

# 运行 Prettier 检查
npx prettier --check src

echo "✅ Lint passed!"
```

### 8. 配置 .gitignore

创建 `.gitignore`：

```
# 依赖
node_modules/
oh_modules/

# 构建输出
dist/
build/
*.tsbuildinfo

# 测试覆盖率
coverage/
.nyc_output/

# IDE
.idea/
.vscode/
*.swp
*.swo
*~

# 操作系统
.DS_Store
Thumbs.db

# 日志
*.log
npm-debug.log*
yarn-debug.log*
yarn-error.log*

# 环境变量
.env
.env.local
.env.*.local

# 临时文件
tmp/
temp/
```

### 9. 首次提交

```bash
# 添加所有文件
git add .

# 提交
git commit -m "chore: initial project setup with core structure"

# 推送到远程
git push -u origin main
```

---

## 验证清单

完成初始化后，验证以下各项：

- [ ] Git 仓库初始化成功
- [ ] 远程仓库配置正确
- [ ] 依赖安装成功（`ohpm install` 或 `npm install`）
- [ ] IDE 配置正确（DevEco Studio 或 VS Code）
- [ ] CI/CD 配置完成
- [ ] 代码规范配置完成（ESLint、Prettier）
- [ ] TypeScript 配置完成
- [ ] 基础代码创建完成（主入口、核心模块）
- [ ] 测试文件创建完成
- [ ] 示例代码创建完成
- [ ] 构建脚本创建完成
- [ ] .gitignore 配置完成
- [ ] 首次提交成功

---

## 下一步

完成初始化后，继续：

1. **实现核心功能**：按照白皮书的路线图实现 oh-inject、oh-state 等模块
2. **编写测试**：确保测试覆盖率达标
3. **完善文档**：编写 API 参考、开发指南、最佳实践
4. **发布 v0.1.0**：按照 CHANGELOG 计划发布第一个版本

---

**文档版本**：v1.0  
**最后更新**：2026-12-25