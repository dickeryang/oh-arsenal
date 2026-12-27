# oh-persist API 参考

> 持久化模块完整 API 文档

---

## 目录

- [createPersistor](#createpersistor)
- [Persistor](#persistor)
- [插件系统（PluginManager + 内置插件 + 敏感数据保护）](#插件系统pluginmanager--内置插件)
- [Serializer](#serializer)
- [Adapter](#adapter)
- [完整示例](#完整示例)

---

## createPersistor

### 概述

`createPersistor` 是创建持久化器实例的工厂函数。

### 函数签名

```typescript
function createPersistor(config: PersistConfig): Persistor
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `config` | `PersistConfig` | 是 | 持久化配置 |

**返回值**：`Persistor` - 持久化器实例

### PersistConfig

```typescript
interface PersistConfig {
  adapter: PersistAdapterType;           // 适配器类型
  key: string;                           // 存储键名
  serializer?: SerializerType;            // 序列化器类型
  strategy?: PersistStrategy;            // 持久化策略
  pick?: string[];                       // 只持久化部分字段
  omit?: string[];                       // 排除的字段
  version?: number;                     // 版本号
  migrate?: (state, fromVersion) => any; // 版本迁移函数
  delay?: number;                       // 延迟时间（毫秒）
  encrypt?: boolean;                   // 是否加密
  encryptionKey?: string;               // 加密密钥
  compress?: boolean;                  // 是否压缩
}
```

**字段说明**：

| 字段 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `adapter` | `PersistAdapterType` | 是 | - | 适配器类型 |
| `key` | `string` | 是 | - | 存储键名 |
| `serializer` | `SerializerType` | 否 | `'json'` | 序列化器类型 |
| `strategy` | `PersistStrategy` | 否 | `'lazy'` | 持久化策略 |
| `pick` | `string[]` | 否 | `[]` | 只持久化指定字段 |
| `omit` | `string[]` | 否 | `[]` | 排除指定字段 |
| `version` | `number` | 否 | `1` | 版本号 |
| `migrate` | `Function` | 否 | `(state) => state` | 版本迁移函数 |
| `delay` | `number` | 否 | `500` | 延迟持久化时间 |
| `encrypt` | `boolean` | 否 | `false` | 是否加密 |
| `encryptionKey` | `string` | 否 | `''` | 加密密钥 |
| `compress` | `boolean` | 否 | `false` | 是否压缩 |

**示例**：

```typescript
import { createPersistor } from '@oh-arsenal/persist';

// 基础用法
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store'
});

// 完整配置
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  serializer: 'json',
  strategy: 'lazy',
  pick: ['token', 'settings'],
  omit: ['password'],
  version: 2,
  migrate: (state, fromVersion) => {
    if (fromVersion === 1) {
      state.settings.theme = 'light';
    }
    return state;
  },
  delay: 500,
  encrypt: false,
  compress: false
});
```

---

## Persistor

### 概述

`Persistor` 是持久化的核心类，负责状态持久化、加载、版本迁移和策略管理。

### 方法

#### persist()

持久化状态。

```typescript
async persist(state: any, immediate?: boolean): Promise<void>
```

**参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `state` | `any` | 是 | 要持久化的状态 |
| `immediate` | `boolean` | 否 | 是否立即持久化（忽略延迟策略），默认 `false` |

**throws**：

- `PersistError` - 当持久化失败时

**示例**：

```typescript
// 立即持久化
await persistor.persist({ token: 'abc123' }, true);

// 延迟持久化（根据策略）
await persistor.persist({ token: 'abc123' });

// 批量更新（延迟策略会合并）
persistor.persist({ count: 1 });
persistor.persist({ count: 2 });
persistor.persist({ count: 3 });
// 500ms 后只持久化一次：{ count: 3 }
```

#### load()

加载状态。

```typescript
async load<T>(): Promise<T | null>
```

**返回值**：`T | null` - 加载的状态，如果不存在则返回 `null`

**throws**：

- `PersistError` - 当加载失败时

**示例**：

```typescript
// 加载状态
const state = await persistor.load();

if (state) {
  console.log('Loaded state:', state);
} else {
  console.log('No persisted state found');
}

// 带类型
const userState = await persistor.load<UserState>();
```

#### clear()

清除持久化数据。

```typescript
async clear(): Promise<void>
```

**throws**：

- `PersistError` - 当清除失败时

**示例**：

```typescript
await persistor.clear();
console.log('Persisted data cleared');
```

#### exists()

检查是否存在持久化数据。

```typescript
async exists(): Promise<boolean>
```

**返回值**：`boolean` - 是否存在

**示例**：

```typescript
const hasData = await persistor.exists();
console.log(hasData); // true or false
```

#### getStats()

获取统计信息。

```typescript
getStats(): PersistStats
```

**返回值**：`PersistStats` - 统计信息

**示例**：

```typescript
await persistor.persist({ data: 'test' });
await persistor.load();

const stats = persistor.getStats();
console.log(stats);
// {
//   persistCount: 1,
//   loadCount: 1,
//   clearCount: 0,
//   avgPersistDuration: 2.5,
//   avgLoadDuration: 1.8,
//   storageSize: 128
// }
```

#### getMigrationHistory()

获取迁移历史。

```typescript
getMigrationHistory(): MigrationRecord[]
```

**返回值**：`MigrationRecord[]` - 迁移历史记录

**示例**：

```typescript
const history = persistor.getMigrationHistory();
console.log(history);
// [
//   {
//     fromVersion: 1,
//     toVersion: 2,
//     timestamp: 1234567890,
//     success: true
//   }
// ]
```

---

## 插件系统（PluginManager + 内置插件）

### 概述

插件 = 持久化管道阶段编排器：在 persist/load 生命周期的各阶段转换数据、注入元数据、拦截短路。与 Serializer（序列化）/ PersistAdapter（存储）正交互补——后两者是底层能力，插件是管道编排。

不配置 `plugins` 时行为与 v0.2.x 完全一致（零开销）。

### 管道阶段

**persist 方向**（写入）：

```
beforePersist → transformPersist → [filterState] → [序列化] → [压缩插件] → [加密插件] → [存储] → afterPersist
```

**load 方向**（读取）：

```
[读取] → [解密插件] → [解压插件] → [反序列化] → beforeLoad → transformLoad → afterLoad（迁移）
```

### PersistPlugin 接口

```typescript
interface PersistPlugin {
  name: string;              // 插件名称（唯一标识，重复注册覆盖）
  priority?: number;         // 优先级（数值越小越先执行，默认 0）
  enabled?: boolean;         // 是否启用（默认 true）

  // persist 阶段钩子
  beforePersist?: (ctx: PersistPluginContext) => void | Promise<void>;
  transformPersist?: (ctx: PersistPluginContext) => void | Promise<void>;
  afterPersist?: (ctx: PersistPluginContext) => void | Promise<void>;

  // load 阶段钩子
  beforeLoad?: (ctx: PersistPluginContext) => void | Promise<void>;
  transformLoad?: (ctx: PersistPluginContext) => void | Promise<void>;
  afterLoad?: (ctx: PersistPluginContext) => void | Promise<void>;

  // 生命周期钩子
  init?: (config: PersistConfig) => void | Promise<void>;
  dispose?: () => void | Promise<void>;
}
```

### PersistPluginContext

```typescript
interface PersistPluginContext {
  operation: 'persist' | 'load' | 'clear';  // 操作方向
  key: string;                    // 存储键名
  data: unknown;                 // 状态数据（插件可转换替换）
  serialized?: string | Uint8Array; // 序列化后数据（afterPersist 阶段）
  config: PersistConfig;         // 配置快照（只读）
  stopped: boolean;              // 短路标志（true 跳过后续阶段）
  appliedPlugins: string[];      // 已执行插件（诊断用）
  stage: PersistPluginStage;     // 当前阶段
  timestamp: number;             // 时间戳
}
```

### PluginManager API

#### 构造与注册

```typescript
import { PluginManager, createPluginManager } from '@oh-arsenal/persist';

const manager = createPluginManager({
  config: persistConfig,        // 传给插件 init 钩子
  plugins: [filterPlugin],      // 初始插件列表
  enabled: true,                 // 管道开关（默认 true）
});

const off = manager.use(myPlugin);   // 注册（返回注销函数）
manager.remove('myPlugin');           // 注销（调用 dispose）
manager.getPlugins();                 // 列表（按执行顺序）
manager.has('myPlugin');             // 检查注册
manager.setEnabled('myPlugin', false); // 启用/禁用单个插件
manager.clear();                   // 清除所有（调用各自 dispose）
```

#### 管道执行（Persistor 内部调用，也可手动）

```typescript
const result = await manager.runPersistPipeline(state);
// result.data     = 转换后状态
// result.stopped  = 是否短路
// result.appliedPlugins = 已执行插件

await manager.runAfterPersistPipeline(result);  // afterPersist 阶段

const loaded = await manager.runLoadPipeline(rawState);
// loaded.stopped = true 时调用方应返回 null
```

#### 能力查询（Persistor 内部使用）

```typescript
manager.findByCapability('compressSerialized');   // 压缩插件列表
manager.findByCapability('encryptSerialized');    // 加密插件列表
manager.findByCapability('decompressSerialized'); // 解压插件列表
manager.findByCapability('decryptSerialized');    // 解密插件列表
```

### 内置插件

#### createFieldFilterPlugin（字段过滤）

persist 前按 pick/omit 裁剪状态字段（敏感数据剔除）。

```typescript
import { createFieldFilterPlugin } from '@oh-arsenal/persist';

// 剔除敏感字段
createFieldFilterPlugin({ omit: ['token', 'password'] });

// 或只保留指定字段（保持 pick 顺序）
createFieldFilterPlugin({ pick: ['theme', 'language'] });
```

| 参数 | 类型 | 说明 |
|------|------|------|
| `pick` | `string[]` | 只保留指定字段（与 omit 互斥） |
| `omit` | `string[]` | 排除指定字段 |
| `name` | `string` | 默认 `'field-filter'` |
| `priority` | `number` | 默认 `10`（较早执行） |

#### createMigrationPlugin（版本迁移）

afterLoad 阶段执行版本迁移（存储版本 < 目标版本时调用 migrate）。

```typescript
import { createMigrationPlugin } from '@oh-arsenal/persist';

createMigrationPlugin({
  version: 2,
  migrate: (state, fromVersion) => {
    if (fromVersion === 1) {
      state.settings = { theme: 'light' }; // v1→v2 补充字段
    }
    return state;
  },
});
```

| 参数 | 类型 | 说明 |
|------|------|------|
| `version` | `number` | 目标版本 |
| `migrate` | `(state, fromVersion) => state` | 迁移函数 |
| `priority` | `number` | 默认 `90`（较晚执行） |

#### createDebouncePlugin（写入防抖）

频繁持久化场景的 IO 节流（滑动位置、输入草稿）。

```typescript
import { createDebouncePlugin } from '@oh-arsenal/persist';

const debounce = createDebouncePlugin({ minInterval: 500 });
// beforePersist：距上次写入 < minInterval → 短路（ctx.stopped = true）
// afterPersist：记录写入时间戳

// 外部查询接口
debounce.shouldSkip?.();  // 是否应跳过本次写入
debounce.markWritten?.(); // 手动重置节流窗口
```

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `minInterval` | `number` | `500` | 最小写入间隔（毫秒） |
| `priority` | `number` | `80` | |

#### createEncryptPlugin（加密）

序列化后加密（persist）/ 反序列化前解密（load）。可注入真实 cipher（默认 base64 混淆）。

```typescript
import { createEncryptPlugin, base64Cipher } from '@oh-arsenal/persist';

// 默认 base64 混淆（防肉眼读取，非真加密）
createEncryptPlugin({ key: 'my-secret' });

// 注入真实 AES（生产推荐）
createEncryptPlugin({
  key: 'my-secret',
  cipher: {
    encrypt: async (data, key) => myAesEncrypt(data, key),
    decrypt: async (data, key) => myAesDecrypt(data, key),
  },
});
```

扩展方法：`encryptSerialized(data)` / `decryptSerialized(data)`（Persistor 在序列化后/反序列化前调用）。

| 参数 | 类型 | 说明 |
|------|------|------|
| `key` | `string` | 加密密钥（必填，空则抛错） |
| `cipher` | `PersistCipher` | 默认 `base64Cipher` |
| `priority` | `number` | 默认 `70`（晚于压缩：先压缩后加密） |

#### createCompressPlugin（压缩）

序列化后压缩（persist）/ 反序列化前解压（load）。可注入真实压缩器（默认 gzip CompressionStream）。

```typescript
import { createCompressPlugin } from '@oh-arsenal/persist';

// 默认 gzip（需环境支持 CompressionStream）
createCompressPlugin({ minThreshold: 1024 });

// 注入 zstd/lz4 原生压缩（生产推荐）
createCompressPlugin({
  compressor: {
    compress: async (data) => zstdCompress(data),
    decompress: async (data) => zstdDecompress(data),
  },
});
```

扩展方法：`compressSerialized(data)` / `decompressSerialized(data)`。

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `compressor` | `PersistCompressor` | `gzipCompressor` | 压缩算法 |
| `minThreshold` | `number` | `1024` | 最小压缩阈值（字节，小于跳过） |
| `priority` | `number` | `60` | 早于加密（先压缩后加密） |

### Persistor 集成

```typescript
import { createPersistor, createFieldFilterPlugin, createEncryptPlugin } from '@oh-arsenal/persist';

const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  plugins: [
    createFieldFilterPlugin({ omit: ['token'] }),  // 剔除敏感字段
    createEncryptPlugin({ key: 'my-secret' }),     // 加密存储
  ],
});

// getPluginManager：动态注册/查询统计
const manager = persistor.getPluginManager();
manager?.use(createDebouncePlugin({ minInterval: 300 })); // 动态追加
console.log(manager?.getPlugins()); // 插件列表与执行统计
```

**管道编排规则**：
- 插件钩子抛错 → 短路（`ctx.stopped = true`），防半转换状态扩散
- persist 短路 → 跳过写入（数据保留内存，下次窗口恢复）
- load 短路 → 返回 `null`（不还原可能损坏的状态）
- 异步钩子暂停管道直至 resolve（顺序语义保证）
- 管道执行期间的注册/注销不影响本次（快照语义）

### 敏感数据保护插件（createSensitiveDataPlugin）

字段过滤的增强版——模式匹配（精确/通配符/正则）+ 脱敏替换（mask/hash/redact/remove）+ 递归嵌套处理。解决 createFieldFilterPlugin 的三个局限：① 仅精确键名（无模式）② 仅剔除/保留（无脱敏替换）③ 仅顶层（无嵌套递归）。

```typescript
import { createPersistor, createSensitiveDataPlugin, createFieldFilterPlugin } from '@oh-arsenal/persist';

const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  plugins: [
    // 敏感数据脱敏（priority 9，早于 field-filter）
    createSensitiveDataPlugin({
      rules: [
        { pattern: 'token', strategy: 'redact' },           // 完全红act
        { pattern: 'password', strategy: 'redact' },
        { pattern: '*.secret', strategy: 'mask' },          // 嵌套 secret 掩码
        { pattern: '/^id_/', strategy: 'hash' },             // id_ 前缀哈希（关联分析）
        { pattern: 'email', strategy: 'redact', replacement: '[EMAIL]' }, // 自定义替换
        { pattern: 'internalId', strategy: 'remove' },      // 移除字段
      ],
      recursive: true,   // 递归嵌套
      maxDepth: 10,     // 深度限制
    }),
    // 结构过滤（priority 10，晚于脱敏）
    createFieldFilterPlugin({ omit: ['debugInfo'] }),
  ],
});
```

**SensitiveDataPluginConfig**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `rules` | `SensitiveFieldRule[]` | 必填 | 敏感字段规则列表（≥1） |
| `recursive` | `boolean` | `true` | 递归嵌套对象（false 仅顶层） |
| `maxDepth` | `number` | `10` | 最大递归深度 |
| `name` | `string` | `'sensitive-data'` | 插件名称 |
| `priority` | `number` | `9` | 早于 field-filter（10） |

**SensitiveFieldRule**：

| 参数 | 类型 | 说明 |
|------|------|------|
| `pattern` | `string \| RegExp` | 匹配模式（见下表） |
| `strategy` | `RedactionStrategy` | 脱敏策略（默认 redact） |
| `replacement` | `string` | 自定义替换值（覆盖 strategy 默认） |
| `name` | `string` | 规则名称（诊断用） |

**pattern 匹配模式**：

| 模式 | 示例 | 匹配行为 |
|------|------|---------|
| 简单键名 | `'token'` | 键名相等（任意嵌套深度命中） |
| 点号路径 | `'user.profile.secret'` | 完整路径相等（嵌套键路径） |
| 通配符 | `'*.secret'` / `'user.*.secret'` | `*` 匹配任意路径段（段数须相等） |
| 正则字符串 | `'/^id_/'` | RegExp.test(path) |
| RegExp 实例 | `/^tmp_/` | RegExp.test(path) |

**RedactionStrategy 脱敏策略**：

| 策略 | 行为 | 示例（`'secret-token-value'`） |
|------|------|------|
| `redact`（默认） | 完全替换 `[REDACTED]` | `[REDACTED]` |
| `mask` | 保留首尾，中间 `*` | `s**************e` |
| `hash` | FNV-1a 8 位 hex（不可逆，关联分析） | `a3f5c8d1` |
| `remove` | 删除字段（delete key） | （字段消失） |

**与 field-filter 协同**：两者可组合——sensitive-data 先脱敏（priority 9）→ field-filter 后过滤（priority 10）。脱敏处理深拷贝隔离（Store 状态保持原值，仅持久化数据脱敏）；load 后不还原（脱敏不可逆）。

### 行为说明

- **优先级排序**：插件按 priority 升序执行（数值越小越先）；同优先级保持注册顺序
- **同名覆盖**：重复注册同名插件覆盖处理函数，保留原优先级
- **init/dispose 生命周期**：注册时调用 init（容错），注销/清除时调用 dispose
- **阶段钩子可选**：未实现的阶段自动跳过（零开销）
- **禁用插件**：`enabled: false` 或 `setEnabled(name, false)` 跳过该插件

---

## Serializer

### 概述

`Serializer` 是序列化器接口，负责数据的序列化和反序列化。

### 接口

```typescript
interface Serializer<T = any> {
  serialize(data: T): string | Uint8Array;
  deserialize(data: string | Uint8Array): T;
  getFormat(): string;
}
```

### 内置序列化器

#### JsonSerializer

JSON 序列化器。

```typescript
import { JsonSerializer } from '@oh-arsenal/persist';

const serializer = new JsonSerializer();

// 序列化
const json = serializer.serialize({ name: 'Alice', age: 30 });
// '{"name":"Alice","age":30}'

// 反序列化
const obj = serializer.deserialize(json);
// { name: 'Alice', age: 30 }
```

#### MessagePackSerializer

MessagePack 序列化器（二进制格式，更高效）。

```typescript
import { MessagePackSerializer } from '@oh-arsenal/persist';

const serializer = new MessagePackSerializer();

// 序列化
const binary = serializer.serialize({ name: 'Alice', age: 30 });
// Uint8Array [...]

// 反序列化
const obj = serializer.deserialize(binary);
// { name: 'Alice', age: 30 }
```

### SerializerFactory

序列化器工厂。

```typescript
import { SerializerFactory } from '@oh-arsenal/persist';

// 注册自定义序列化器
SerializerFactory.register('custom', new MyCustomSerializer());

// 获取序列化器
const serializer = SerializerFactory.get('custom');
```

---

## Adapter

### 概述

`Adapter` 是持久化适配器接口，负责与存储后端交互。

### 接口

```typescript
interface PersistAdapter {
  set(key: string, value: string | Uint8Array): Promise<void>;
  get(key: string): Promise<string | Uint8Array | null>;
  delete(key: string): Promise<void>;
  has(key: string): Promise<boolean>;
  clear(): Promise<void>;
}
```

### 内置适配器

#### PreferencesAdapter

系统偏好设置适配器。

```typescript
import { PreferencesAdapter } from '@oh-arsenal/persist';

const adapter = new PreferencesAdapter();

// 存储数据
await adapter.set('user_token', 'abc123');

// 读取数据
const token = await adapter.get('user_token');

// 删除数据
await adapter.delete('user_token');

// 检查存在
const exists = await adapter.has('user_token');

// 清除所有
await adapter.clear();
```

#### RelationalStoreAdapter

关系型数据库适配器。

```typescript
import { RelationalStoreAdapter } from '@oh-arsenal/persist';

const adapter = new RelationalStoreAdapter('user_store');

// 存储数据
await adapter.set('user_123', JSON.stringify(user));

// 读取数据
const userData = await adapter.get('user_123');
const user = JSON.parse(userData);

// 删除数据
await adapter.delete('user_123');
```

#### FileAdapter

文件存储适配器。

```typescript
import { FileAdapter } from '@oh-arsenal/persist';

const adapter = new FileAdapter('/data/storage/el2/base/files/');

// 存储数据
await adapter.set('user_data', JSON.stringify(user));

// 读取数据
const userData = await adapter.get('user_data');
const user = JSON.parse(userData);

// 删除数据
await adapter.delete('user_data');
```

### AdapterFactory

适配器工厂。

```typescript
import { AdapterFactory } from '@oh-arsenal/persist';

// 注册自定义适配器
AdapterFactory.register('custom', new MyCustomAdapter());

// 获取适配器
const adapter = AdapterFactory.get('custom');
```

---

## 完整示例

### 基础示例

```typescript
import { createPersistor } from '@oh-arsenal/persist';

// 创建持久化器
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  strategy: 'immediate',
  version: 1
});

// 持久化状态
const userState = {
  token: 'abc123',
  profile: {
    name: 'Alice',
    email: 'alice@example.com'
  },
  settings: {
    theme: 'dark',
    language: 'en'
  }
};

await persistor.persist(userState);
console.log('State persisted');

// 加载状态
const loaded = await persistor.load<typeof userState>();
console.log('Loaded state:', loaded);

// 检查存在
const exists = await persistor.exists();
console.log('Exists:', exists); // true

// 清除数据
await persistor.clear();
console.log('State cleared');
```

### 延迟持久化示例

```typescript
import { createPersistor } from '@oh-arsenal/persist';

const persistor = createPersistor({
  adapter: 'preferences',
  key: 'counter_store',
  strategy: 'lazy',
  delay: 1000  // 1秒后持久化
});

// 多次更新（只持久化最后一次）
persistor.persist({ count: 1 });
persistor.persist({ count: 2 });
persistor.persist({ count: 3 });

// 1秒后只持久化一次：{ count: 3 }
await new Promise(resolve => setTimeout(resolve, 1100));

const loaded = await persistor.load();
console.log(loaded); // { count: 3 }
```

### 字段过滤示例

```typescript
import { createPersistor } from '@oh-arsenal/persist';

const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  pick: ['token', 'settings'],  // 只持久化 token 和 settings
  omit: ['password']            // 排除 password
});

const state = {
  token: 'abc123',
  password: 'secret',    // 不会被持久化
  settings: {
    theme: 'dark'
  },
  profile: {           // 不会被持久化（不在 pick 中）
    name: 'Alice'
  }
};

await persistor.persist(state);

const loaded = await persistor.load();
console.log(loaded);
// {
//   token: 'abc123',
//   settings: { theme: 'dark' }
// }
// 注意：password 和 profile 不存在
```

### 版本迁移示例

```typescript
import { createPersistor } from '@oh-arsenal/persist';

const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  version: 2,
  migrate: (state, fromVersion) => {
    // v1 -> v2 迁移
    if (fromVersion === 1) {
      console.log('Migrating from v1 to v2');
      
      // 添加新字段
      state.settings = {
        theme: 'light',
        language: 'en'
      };
      
      // 更新版本号
      state.__version__ = 2;
    }
    
    return state;
  }
});

// 保存 v1 数据
await persistor.persist({
  token: 'abc123',
  __version__: 1
});

// 加载触发迁移
const loaded = await persistor.load();
console.log(loaded);
// {
//   token: 'abc123',
//   settings: { theme: 'light', language: 'en' },
//   __version__: 2
// }

// 查看迁移历史
const history = persistor.getMigrationHistory();
console.log(history);
// [{ fromVersion: 1, toVersion: 2, success: true, ... }]
```

### 加密示例

```typescript
import { createPersistor } from '@oh-arsenal/persist';

const persistor = createPersistor({
  adapter: 'preferences',
  key: 'secure_store',
  encrypt: true,
  encryptionKey: 'my-secret-key'
});

// 持久化（自动加密）
await persistor.persist({
  token: 'abc123',
  sensitive: 'data'
});

// 加载（自动解密）
const loaded = await persistor.load();
console.log(loaded);
// { token: 'abc123', sensitive: 'data' }

// 直接读取适配器（看到加密数据）
// 实际应该使用 AES 等更强的加密算法
```

### 错误处理示例

```typescript
import { createPersistor, PersistError, PersistErrorCode } from '@oh-arsenal/persist';

const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store'
});

try {
  await persistor.persist({ data: 'test' });
} catch (error) {
  if (error instanceof PersistError) {
    switch (error.code) {
      case PersistErrorCode.PERSIST_FAILED:
        console.error('Persist failed:', error.message);
        break;
      case PersistErrorCode.LOAD_FAILED:
        console.error('Load failed:', error.message);
        break;
      case PersistErrorCode.MIGRATION_FAILED:
        console.error('Migration failed:', error.message);
        break;
      default:
        console.error('Unknown error:', error.message);
    }
    
    if (error.key) {
      console.error('Key:', error.key);
    }
  }
}
```

---

## 最佳实践

### 1. 选择合适的持久化策略

```typescript
// ✅ 好的做法：频繁更新使用延迟策略
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'counter_store',
  strategy: 'lazy',  // 合并多次更新
  delay: 500
});

// ✅ 好的做法：重要数据使用立即策略
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'auth_store',
  strategy: 'immediate'  // 立即持久化
});

// ❌ 避免：所有数据都立即持久化（性能差）
```

### 2. 使用字段过滤减少存储

```typescript
// ✅ 好的做法：只持久化必要字段
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  pick: ['token', 'settings']  // 只持久化必要的字段
});

// ❌ 避免：持久化所有字段（包括敏感信息）
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store'
  // 没有过滤，所有字段都被持久化
});
```

### 3. 使用版本迁移保证兼容性

```typescript
// ✅ 好的做法：使用版本迁移
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store',
  version: 2,
  migrate: (state, fromVersion) => {
    if (fromVersion === 1) {
      // v1 -> v2 迁移逻辑
    }
    return state;
  }
});

// ❌ 避免：不使用版本迁移（旧数据可能导致错误）
```

### 4. 敏感数据使用加密

```typescript
// ✅ 好的做法：敏感数据加密
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'secure_store',
  encrypt: true,
  encryptionKey: 'my-secret-key'
});

// ❌ 避免：敏感数据明文存储
const persistor = createPersistor({
  adapter: 'preferences',
  key: 'user_store'
  // 没有加密，token 明文存储
});
```

### 5. 及时清除不再需要的数据

```typescript
// ✅ 好的做法：及时清除
await persistor.clear();

// ❌ 避免：不清除（占用存储空间）
```

---

**文档版本**：v1.0  
**最后更新**：2026-12-25  
**维护者**：行者 <dickeryang@foxmail.com>