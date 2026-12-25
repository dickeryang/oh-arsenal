import type { Serializer } from './types';
import { PersistError, PersistErrorCode } from './types';

/**
 * JSON 序列化器
 */
export class JsonSerializer implements Serializer {
  /**
   * 序列化对象为 JSON 字符串
   */
  serialize(data: any): string {
    try {
      return JSON.stringify(data);
    } catch (error) {
      throw new PersistError(
        `JSON serialization failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.SERIALIZER_NOT_FOUND
      );
    }
  }
  
  /**
   * 反序列化 JSON 字符串
   */
  deserialize(data: string | Uint8Array): any {
    try {
      const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
      return JSON.parse(str);
    } catch (error) {
      throw new PersistError(
        `JSON deserialization failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.SERIALIZER_NOT_FOUND
      );
    }
  }
  
  /**
   * 获取序列化格式名称
   */
  getFormat(): string {
    return 'json';
  }
}

/**
 * MessagePack 序列化器
 * 
 * 注意：这是一个简化实现，实际需要 @msgpack/msgpack 库
 */
export class MessagePackSerializer implements Serializer {
  /**
   * 序列化对象为 MessagePack 二进制
   */
  serialize(data: any): Uint8Array {
    try {
      // 简化实现：使用 JSON 作为占位符
      // 实际实现应该使用 @msgpack/msgpack 库
      const jsonStr = JSON.stringify(data);
      return new TextEncoder().encode(jsonStr);
    } catch (error) {
      throw new PersistError(
        `MessagePack serialization failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.SERIALIZER_NOT_FOUND
      );
    }
  }
  
  /**
   * 反序列化 MessagePack 二进制
   */
  deserialize(data: string | Uint8Array): any {
    try {
      // 简化实现：假设是 JSON 字符串
      const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
      return JSON.parse(str);
    } catch (error) {
      throw new PersistError(
        `MessagePack deserialization failed: ${error instanceof Error ? error.message : String(error)}`,
        PersistErrorCode.SERIALIZER_NOT_FOUND
      );
    }
  }
  
  /**
   * 获取序列化格式名称
   */
  getFormat(): string {
    return 'messagepack';
  }
}

/**
 * 自定义序列化器工厂
 */
export class SerializerFactory {
  private static serializers: Map<string, Serializer> = new Map();
  
  /**
   * 注册序列化器
   */
  static register(name: string, serializer: Serializer): void {
    this.serializers.set(name, serializer);
  }
  
  /**
   * 获取序列化器
   */
  static get(name: string): Serializer {
    const serializer = this.serializers.get(name);
    if (!serializer) {
      // 默认返回 JSON 序列化器
      return new JsonSerializer();
    }
    return serializer;
  }
  
  /**
   * 清除所有序列化器
   */
  static clear(): void {
    this.serializers.clear();
  }
}

/**
 * 创建序列化器
 * 
 * @param type - 序列化器类型
 * @returns 序列化器实例
 */
export function createSerializer(type: 'json' | 'messagepack' | 'custom' = 'json'): Serializer {
  switch (type) {
    case 'json':
      return new JsonSerializer();
    case 'messagepack':
      return new MessagePackSerializer();
    case 'custom':
      // 从工厂获取自定义序列化器
      return SerializerFactory.get('custom');
    default:
      return new JsonSerializer();
  }
}