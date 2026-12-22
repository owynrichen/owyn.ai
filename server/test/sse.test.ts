import { describe, expect, it } from 'vitest';
import { ndjson, SSEParser, sseData } from '../src/engines/sse.ts';

const stream = (parts: string[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of parts) c.enqueue(new TextEncoder().encode(p));
      c.close();
    },
  });

const collect = async <T>(it: AsyncIterable<T>) => {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
};

describe('SSEParser', () => {
  it('parses events split across chunks', () => {
    const p = new SSEParser();
    expect(p.push('data: {"a"')).toEqual([]);
    expect(p.push(':1}\n\ndata: [DO')).toEqual(['{"a":1}']);
    expect(p.push('NE]\n\n')).toEqual(['[DONE]']);
  });
  it('handles CRLF, comments, multi-line data and other fields', () => {
    const p = new SSEParser();
    expect(p.push(': keep-alive\r\n\r\nevent: x\r\ndata: one\r\ndata:two\r\nid: 1\r\n\r\n')).toEqual(['one\ntwo']);
  });
});

describe('stream helpers', () => {
  it('sseData yields a trailing event without a blank line', async () => {
    expect(await collect(sseData(stream(['data: a\n\nda', 'ta: b'])))).toEqual(['a', 'b']);
  });
  it('ndjson splits lines across chunks', async () => {
    expect(await collect(ndjson(stream(['{"x":1}\n{"x"', ':2}\n\n{"x":3}'])))).toEqual([{ x: 1 }, { x: 2 }, { x: 3 }]);
  });
});
