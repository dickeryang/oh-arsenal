import { JsonSerializer, MessagePackSerializer, SerializerFactory, createSerializer } from '../src/serializer';
import { PersistError, PersistErrorCode } from '../src/types';

/**
 * OH-Arsenal Serializer 单元测试
 */
describe('Serializer', () => {
  describe('JsonSerializer', () => {
    let serializer: JsonSerializer;
    
    beforeEach(() => {
      serializer = new JsonSerializer();
    });
    
    describe('serialize()', () => {
      it('should serialize object to JSON string', () => {
        const data = { name: 'Alice', age: 30 };
        
        const result = serializer.serialize(data);
        
        expect(typeof result).toBe('string');
        expect(result).toBe('{"name":"Alice","age":30}');
      });
      
      it('should serialize array', () => {
        const data = [1, 2, 3];
        
        const result = serializer.serialize(data);
        
        expect(result).toBe('[1,2,3]');
      });
      
      it('should serialize nested object', () => {
        const data = { user: { name: 'Alice', settings: { theme: 'dark' } } };
        
        const result = serializer.serialize(data);
        
        expect(result).toContain('"user"');
        expect(result).toContain('"settings"');
      });
      
      it('should handle special characters', () => {
        const data = { text: 'Hello\nWorld\t!"\'\\' };
        
        const result = serializer.serialize(data);
        
        expect(typeof result).toBe('string');
        const parsed = JSON.parse(result);
        expect(parsed.text).toBe(data.text);
      });
    });
    
    describe('deserialize()', () => {
      it('should deserialize JSON string to object', () => {
        const json = '{"name":"Alice","age":30}';
        
        const result = serializer.deserialize(json);
        
        expect(result).toEqual({ name: 'Alice', age: 30 });
      });
      
      it('should deserialize array', () => {
        const json = '[1,2,3]';
        
        const result = serializer.deserialize(json);
        
        expect(result).toEqual([1, 2, 3]);
      });
      
      it('should deserialize nested object', () => {
        const json = '{"user":{"name":"Alice","settings":{"theme":"dark"}}}';
        
        const result = serializer.deserialize(json);
        
        expect(result.user.name).toBe('Alice');
        expect(result.user.settings.theme).toBe('dark');
      });
      
      it('should throw error on invalid JSON', () => {
        const invalidJson = '{"name":"Alice", age:30}'; // 缺少引号
        
        expect(() => {
          serializer.deserialize(invalidJson);
        }).toThrow(PersistError);
        
        try {
          serializer.deserialize(invalidJson);
        } catch (error) {
          expect((error as PersistError).code).toBe(PersistErrorCode.SERIALIZER_NOT_FOUND);
        }
      });
    });
    
    describe('getFormat()', () => {
      it('should return json format', () => {
        expect(serializer.getFormat()).toBe('json');
      });
    });
  });
  
  describe('MessagePackSerializer', () => {
    let serializer: MessagePackSerializer;
    
    beforeEach(() => {
      serializer = new MessagePackSerializer();
    });
    
    describe('serialize()', () => {
      it('should serialize object', () => {
        const data = { name: 'Alice', age: 30 };
        
        const result = serializer.serialize(data);
        
        expect(result).toBeInstanceOf(Uint8Array);
      });
      
      it('should serialize array', () => {
        const data = [1, 2, 3];
        
        const result = serializer.serialize(data);
        
        expect(result).toBeInstanceOf(Uint8Array);
      });
    });
    
    describe('deserialize()', () => {
      it('should deserialize data', () => {
        const data = { name: 'Alice', age: 30 };
        const serialized = serializer.serialize(data);
        
        const result = serializer.deserialize(serialized);
        
        expect(result).toEqual(data);
      });
      
      it('should deserialize array', () => {
        const data = [1, 2, 3];
        const serialized = serializer.serialize(data);
        
        const result = serializer.deserialize(serialized);
        
        expect(result).toEqual(data);
      });
    });
    
    describe('getFormat()', () => {
      it('should return messagepack format', () => {
        expect(serializer.getFormat()).toBe('messagepack');
      });
    });
  });
  
  describe('SerializerFactory', () => {
    beforeEach(() => {
      SerializerFactory.clear();
    });
    
    describe('register()', () => {
      it('should register custom serializer', () => {
        const customSerializer = new JsonSerializer();
        
        SerializerFactory.register('custom', customSerializer);
        
        const retrieved = SerializerFactory.get('custom');
        expect(retrieved).toBe(customSerializer);
      });
      
      it('should override existing serializer', () => {
        const serializer1 = new JsonSerializer();
        const serializer2 = new MessagePackSerializer();
        
        SerializerFactory.register('custom', serializer1);
        SerializerFactory.register('custom', serializer2);
        
        const retrieved = SerializerFactory.get('custom');
        expect(retrieved).toBe(serializer2);
      });
    });
    
    describe('get()', () => {
      it('should return default JsonSerializer when not registered', () => {
        const serializer = SerializerFactory.get('nonexistent');
        
        expect(serializer).toBeInstanceOf(JsonSerializer);
      });
      
      it('should return registered serializer', () => {
        const customSerializer = new MessagePackSerializer();
        SerializerFactory.register('custom', customSerializer);
        
        const retrieved = SerializerFactory.get('custom');
        expect(retrieved).toBe(customSerializer);
      });
    });
    
    describe('clear()', () => {
      it('should clear all serializers', () => {
        SerializerFactory.register('custom', new JsonSerializer());
        SerializerFactory.clear();
        
        const serializer = SerializerFactory.get('custom');
        expect(serializer).toBeInstanceOf(JsonSerializer); // 默认序列化器
      });
    });
  });
  
  describe('createSerializer()', () => {
    it('should create JsonSerializer by default', () => {
      const serializer = createSerializer();
      
      expect(serializer).toBeInstanceOf(JsonSerializer);
      expect(serializer.getFormat()).toBe('json');
    });
    
    it('should create JsonSerializer when type is json', () => {
      const serializer = createSerializer('json');
      
      expect(serializer).toBeInstanceOf(JsonSerializer);
    });
    
    it('should create MessagePackSerializer when type is messagepack', () => {
      const serializer = createSerializer('messagepack');
      
      expect(serializer).toBeInstanceOf(MessagePackSerializer);
      expect(serializer.getFormat()).toBe('messagepack');
    });
    
    it('should create custom serializer from factory', () => {
      const customSerializer = new MessagePackSerializer();
      SerializerFactory.register('custom', customSerializer);
      
      const serializer = createSerializer('custom');
      
      expect(serializer).toBe(customSerializer);
      
      SerializerFactory.clear();
    });
  });
  
  describe('round-trip', () => {
    it('should serialize and deserialize correctly', () => {
      const serializer = new JsonSerializer();
      const original = {
        string: 'test',
        number: 42,
        boolean: true,
        array: [1, 2, 3],
        nested: { key: 'value' },
        null: null,
      };
      
      const serialized = serializer.serialize(original);
      const deserialized = serializer.deserialize(serialized);
      
      expect(deserialized).toEqual(original);
    });
    
    it('should handle large objects', () => {
      const serializer = new JsonSerializer();
      const largeObject = {
        items: Array.from({ length: 1000 }, (_, i) => ({ id: i, name: `Item ${i}` })),
      };
      
      const serialized = serializer.serialize(largeObject);
      const deserialized = serializer.deserialize(serialized);
      
      expect(deserialized.items).toHaveLength(1000);
      expect(deserialized.items[0].id).toBe(0);
      expect(deserialized.items[999].id).toBe(999);
    });
  });
});