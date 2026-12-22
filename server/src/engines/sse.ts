// Minimal parsers for streamed HTTP bodies: Server-Sent Events (OpenAI-style chat streams) and newline-delimited JSON
// (ElevenLabs stream/with-timestamps).

/** Incremental SSE parser: feed text, get back the `data` payload of each complete event. */
export class SSEParser {
  private buf = '';

  push(text: string): string[] {
    this.buf += text;
    const out: string[] = [];
    // events end with a blank line; accept \n\n, \r\n\r\n and \r\r
    for (;;) {
      const m = /\r\n\r\n|\n\n|\r\r/.exec(this.buf);
      if (!m) break;
      const block = this.buf.slice(0, m.index);
      this.buf = this.buf.slice(m.index + m[0].length);
      const data: string[] = [];
      for (const line of block.split(/\r\n|\n|\r/)) {
        if (line.startsWith(':')) continue; // comment / keep-alive
        if (line === 'data') data.push('');
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length) out.push(data.join('\n'));
    }
    return out;
  }
}

/** Yields decoded text from a fetch body stream. */
export async function* textChunks(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const decoder = new TextDecoder();
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) yield decoder.decode(chunk, { stream: true });
  const tail = decoder.decode();
  if (tail) yield tail;
}

/** Yields each SSE `data` payload from a fetch body. */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const p = new SSEParser();
  for await (const text of textChunks(body)) yield* p.push(text);
  yield* p.push('\n\n');
}

/** Yields each parsed line of a newline-delimited JSON body. */
export async function* ndjson<T>(body: ReadableStream<Uint8Array>): AsyncIterable<T> {
  let buf = '';
  for await (const text of textChunks(body)) {
    buf += text;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) yield JSON.parse(line) as T;
    }
  }
  if (buf.trim()) yield JSON.parse(buf) as T;
}
