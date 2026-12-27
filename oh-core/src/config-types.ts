/**
 * OH-Arsenal 配置中心类型定义
 *
 * 多环境配置管理：环境感知（dev/staging/prod）+ 分层合并 + 变更订阅 + 远程 Provider 抽象。
 * 配置源可注入（静态对象/远程 API/文件），不耦合具体配置后端。
 *
 * @packageDocumentation
 */

/**
 * 支持的环境名称
 *
 * 内置三个标准环境；应用可扩展自定义环境（如 test/canary）。
 * 未识别环境回退到 'default' 层。
 */
export type EnvironmentName = 'development' | 'staging' | 'production' | 'default' | (string & Record<never, never>);

/**
 * 配置值类型（可序列化的任意值）
 */
export type ConfigValue = string | number | boolean | null | ConfigValue[] | { [key: string]: ConfigValue };

/**
 * 配置对象（扁平或嵌套键值结构）
 */
export type ConfigObject = { [key: string]: ConfigValue };

/**
 * 配置源接口（抽象配置后端）
 *
 * 实现者负责提供配置数据（静态对象/远程 API/文件/环境变量）。
 * ConfigCenter 通过此接口拉取与订阅配置源，不耦合具体配置后端。
 *
 * 实现要求：
 * - load 返回当前配置快照（同步或异步）
 * - watch 订阅配置变更（可选；不实现时 ConfigCenter 仅支持手动刷新）
 * - 远程源建议实现 watch（推送变更）；静态源可省略 watch
 *
 * @example
 * ```typescript
 * // 静态配置源
 * const staticSource: ConfigSource = {
 *   load: () => ({ apiUrl: '/v1', debug: false }),
 * };
 *
 * // 远程配置源（HTTP 拉取 + 轮询）
 * const remoteSource: ConfigSource = {
 *   load: async () => (await fetch('/config.json')).json(),
 *   watch: (cb) => {
 *     const timer = setInterval(async () => cb(await (await fetch('/config.json')).json()), 30000);
 *     return () => clearInterval(timer);
 *   },
 * };
 * ```
 */
export interface ConfigSource {
  /**
   * 加载配置快照
   *
   * @returns 配置对象（同步或异步）
   */
  load(): ConfigObject | Promise<ConfigObject>;

  /**
   * 订阅配置变更（可选）
   *
   * @param callback - 变更回调（接收新配置快照）
   * @returns 取消订阅函数（不实现 watch 时返回空操作）
   */
  watch?(callback: (config: ConfigObject) => void): () => void;

  /**
   * 源名称（诊断用，默认 'anonymous'）
   */
  name?: string;
}

/**
 * 配置中心配置
 */
export interface ConfigCenterConfig {
  /**
   * 当前环境名称（默认 'development'）
   *
   * 决定配置合并时优先使用哪一层（development > staging > production > default）。
   * 环境名称未识别时回退 'default' 层。
   */
  environment?: EnvironmentName;

  /**
   * 分层配置（按环境层组织）
   *
   * 合并优先级（高→低）：当前环境层 > 其他已定义环境层（按 environment 顺序）> default 层 > 基础配置。
   * 嵌套对象深合并；数组与基本类型浅替换（高优先级覆盖）。
   *
   * @example
   * ```typescript
   * layers: {
   *   default: { apiTimeout: 5000, debug: false },
   *   development: { apiUrl: 'http://dev.api', debug: true },
   *   production: { apiUrl: 'https://api.example.com', apiTimeout: 10000 },
   * }
   * ```
   */
  layers?: Record<string, ConfigObject>;

  /**
   * 基础配置（最低优先级，所有环境共享）
   */
  base?: ConfigObject;

  /**
   * 远程配置源（可选；加载后与 layers 合并，远程优先于 layers）
   *
   * 远程源支持 watch 推送变更（变更时触发 ConfigCenter 更新与订阅者通知）。
   */
  remote?: ConfigSource;

  /**
   * 是否启用配置变更订阅（默认 true）
   *
   * 禁用时 onChange 订阅仍可注册但远程推送不触发更新（仅手动 refresh）。
   */
  enableWatch?: boolean;

  /**
   * 环境名称校验函数（可选；返回 false 时抛错）
   *
   * 默认接受任意字符串；严格模式可限制为内置三环境。
   */
  validateEnvironment?: (env: EnvironmentName) => boolean;
}

/**
 * 配置变更事件
 */
export interface ConfigChangeEvent {
  /** 变更的键路径（点分隔，如 'api.url'；整体替换时为 '*'） */
  key: string;
  /** 旧值（首次加载时为 undefined） */
  oldValue: ConfigValue | undefined;
  /** 新值 */
  newValue: ConfigValue;
  /** 变更来源（'layer' | 'remote' | 'manual' | 'init'） */
  source: 'layer' | 'remote' | 'manual' | 'init';
  /** 时间戳 */
  timestamp: number;
}

/**
 * 配置中心统计信息
 */
export interface ConfigCenterStats {
  /** 当前环境 */
  environment: EnvironmentName;
  /** 合并后配置键数量（扁平化计数） */
  keyCount: number;
  /** 已注册订阅者数量 */
  subscriberCount: number;
  /** 远程源是否启用 */
  remoteEnabled: boolean;
  /** 变更通知累计次数 */
  changeCount: number;
}