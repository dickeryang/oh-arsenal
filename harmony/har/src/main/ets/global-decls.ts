/**
 * 跨运行时（Node / Web / ArkTS）全局 API 的最小类型声明。
 * 由 Index.ets 引入，供 HAR 的 ArkTS 编译器解析可选环境能力；
 * 源码在运行时均通过 typeof 探测或可注入抽象使用，不假设这些全局对象一定存在。
 */
declare const performance: { now(): number };
declare function queueMicrotask(callback: () => void): void;
declare const process: {
  on(event: string, listener: (...args: unknown[]) => void): void;
  off(event: string, listener: (...args: unknown[]) => void): void;
};
declare class TextDecoder {
  constructor(label?: string);
  decode(input?: Uint8Array): string;
}
declare class TextEncoder {
  encode(input?: string): Uint8Array;
}
declare function btoa(data: string): string;
declare function atob(data: string): string;
declare class ReadableStreamLike {
  pipeThrough(transform: unknown): ReadableStreamLike;
}
declare class Response {
  constructor(body?: unknown);
  readonly body: ReadableStreamLike | null;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}
declare class CompressionStream {
  constructor(format: string);
}
declare class DecompressionStream {
  constructor(format: string);
}
