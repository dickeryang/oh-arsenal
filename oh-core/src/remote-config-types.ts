/**
 * OH-Arsenal 远程配置类型定义
 *
 * RemoteConfigProvider：ConfigSource 的高层封装——缓存 TTL + 自动轮询 + 失败回退 + 状态订阅。
 * 解决 ConfigSource 裸抽象的三个生产缺口：① 无缓存（每次 load 打远程）② 无轮询（仅 watch 推送，
 * 无推送源时配置不更新）③ 无回退（远程失败无兜底）。
 *
 * @packageDocumentation
 */

import type { ConfigObject, ConfigSource } from './config-types';

/**
 * 远程配置连接状态
 *
 * - `idle`：未启动（未 start 或已 stop）
 * - `connecting`：首次加载/刷新中
 * - `connected`：加载成功（缓存有效）
 * - `error`：加载失败（回退到缓存或回退配置）
 * - `stale`：缓存过期且刷新失败（使用过期缓存 + 告警）
 */
export type RemoteConfigStatus = 'idle' | 'connecting' | 'connected' | 'error' | 'stale';

/**
 * 远程配置状态事件
 */
export interface RemoteConfigStatusEvent {
  /** 状态 */
  status: RemoteConfigStatus;
  /** 源名称（诊断用） */
  sourceName?: string;
  /** 错误信息（error/stale 状态时有值） */
  error?: string;
  /** 是否使用回退（error 状态回退到 fallback 配置时 true） */
  usedFallback: boolean;
  /** 事件时间戳 */
  timestamp: number;
}

/**
 * RemoteConfigProvider 配置
 */
export interface RemoteConfigProviderConfig {
  /**
   * 底层配置源（必填；决定远程加载机制：HTTP/WebSocket/文件/自定义）
   */
  source: ConfigSource;

  /**
   * 缓存 TTL（毫秒，默认 300000 = 5 分钟）
   *
   * TTL 内 load() 直接返回缓存（不打远程）；过期后 load() 触发刷新。
   * 0 表示不缓存（每次 load 打远程，不推荐——失去缓存价值）。
   */
  cacheTtl?: number;

  /**
   * 自动轮询间隔（毫秒，默认 0 = 不轮询）
   *
   * > 0 时 start() 启动定时器周期刷新（适合无 watch 推送的源：HTTP 拉取场景）。
   * watch 源（推送）通常无需轮询（推送已覆盖变更）；两者可共存（轮询兜底推送丢失）。
   */
  pollInterval?: number;

  /**
   * 回退配置（可选；远程加载失败且无缓存时使用）
   *
   * 三级回退链：远程成功 → 新配置；远程失败 + 有缓存 → 缓存（stale 告警）；
   * 远程失败 + 无缓存 → fallback 配置（error 告警）；无 fallback → 保留当前配置（error 告警）。
   */
  fallback?: ConfigObject;

  /**
   * 启动时立即加载（默认 true）
   *
   * false 时 start() 不触发首次加载（首次 load() 惰性触发）。
   */
  immediate?: boolean;

  /**
   * 刷新失败重试次数（默认 1；0 不重试）
   *
   * 单次刷新内的重试（网络抖动场景）；重试间无退避（同步重试）。
   */
  retryCount?: number;

  /**
   * 状态变更回调（status 变化时触发）
   */
  onStatusChange?: (event: RemoteConfigStatusEvent) => void;

  /**
   * 配置更新回调（远程加载成功且配置变化时触发）
   */
  onUpdate?: (config: ConfigObject) => void;
}

/**
 * RemoteConfigProvider 统计信息
 */
export interface RemoteConfigStats {
  /** 当前状态 */
  status: RemoteConfigStatus;
  /** 源名称 */
  sourceName?: string;
  /** 累计加载次数（成功 + 失败尝试） */
  loadCount: number;
  /** 累计成功次数 */
  successCount: number;
  /** 累计失败次数 */
  failureCount: number;
  /** 累计回退次数（使用缓存或 fallback） */
  fallbackCount: number;
  /** 缓存是否有效（未过期） */
  cacheValid: boolean;
  /** 缓存年龄（毫秒；无缓存为 -1） */
  cacheAge: number;
  /** 轮询是否运行中 */
  polling: boolean;
}