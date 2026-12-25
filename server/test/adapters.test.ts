// The provider adapters (LLM, STT, TTS), with `fetch` and `ws` faked: what goes on the wire and how answers, errors
// and aborts come back. No network, no real keys.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ElevenLabsTTS } from '../src/engines/elevenlabs-tts.ts';
import { OpenAICompatLLM } from '../src/engines/openai-llm.ts';
import { wav, WorkersAISTT } from '../src/engines/workers-ai-stt.ts';
import { WorkersAIDeepgramSTT } from '../src/engines/workers-ai-deepgram-stt.ts';
import type { SpeechChunk, ToolCall } from '../src/engines/types.ts';

const sockets = vi.hoisted(() => [] as any[]);
vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events');
  class FakeSocket extends EventEmitter {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 3;
    readyState = 0;
    sent: any[] = [];
    terminated = false;
    constructor(readonly url: string, readonly options: { headers: Record<string, string> }) {
      super();
      sockets.push(this);
    }
    open() {
      this.readyState = 1;
      this.emit('open');
    }
    send(d: string) {
      this.sent.push(JSON.parse(d));
    }
    close() {
      this.readyState = 3;
      this.emit('close', 1000, '');
    }
    terminate() {
      this.terminated = true;
      this.readyState = 3;
    }
  }
  return { default: FakeSocket, WebSocket: FakeSocket };
});

const calls: Array<{ url: string; init: RequestInit }> = [];
let respond: () => Response;
beforeEach(() => {
  calls.length = 0;
  sockets.length = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => (calls.push({ url, init }), respond()));
});
afterEach(() => vi.unstubAllGlobals());

const body = () => JSON.parse(String(calls.at(-1)!.init.body));
const signal = () => new AbortController().signal;
async function all<T>(it: AsyncIterable<T>) {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

describe('OpenAICompatLLM', () => {
  const sse = (...events: unknown[]) => () => new Response(events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join(''));
  const llm = new OpenAICompatLLM({ baseUrl: 'https://llm.test/v1/', model: 'm', apiKey: 'k', maxTokens: 50, extraBody: { temperature: 0 } });

  it('streams content, reports the last usage and sends tool messages in wire format', async () => {
    respond = sse({ choices: [{ delta: { content: 'Hel' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }, 'not json', { choices: [{ delta: { content: 'lo' } }], usage: { prompt_tokens: 7 } }, '[DONE]', { choices: [{ delta: { content: 'never' } }] });
    const usage: unknown[] = [];
    const got = await all(
      llm.streamChat(
        [
          { role: 'user', content: 'hi' },
          { role: 'assistant', content: '', toolCalls: [{ id: '1', name: 't', arguments: '{}' }] },
          { role: 'tool', content: 'r', toolCallId: '1' },
        ],
        signal(),
        (u) => usage.push(u),
      ),
    );
    expect(got.join('')).toBe('Hello');
    expect(usage).toEqual([{ inputTokens: 7, outputTokens: 0 }]);
    expect(calls[0]!.url).toBe('https://llm.test/v1/chat/completions');
    expect(calls[0]!.init.headers).toMatchObject({ authorization: 'Bearer k' });
    expect(body()).toMatchObject({ model: 'm', max_tokens: 50, temperature: 0, stream: true });
    expect(body().messages[1]).toEqual({ role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 't', arguments: '{}' } }] });
    expect(body().messages[2]).toEqual({ role: 'tool', tool_call_id: '1', content: 'r' });
    expect(body().tools).toBeUndefined();
  });

  it('assembles tool calls from fragments', async () => {
    respond = sse(
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'weather', arguments: '{"pla' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ function: { arguments: 'ce":"x"}' } }] } }] },
    );
    let got: ToolCall[] = [];
    const yielded = await all(llm.streamChat([], signal(), undefined, undefined, { tools: [{ name: 'weather', description: 'd', parameters: {} }], choice: 'auto', onToolCalls: (c) => (got = c) }));
    expect(got).toEqual([{ id: 'a', name: 'weather', arguments: '{"place":"x"}' }]);
    expect(yielded).toEqual(['', '']);
    expect(body()).toMatchObject({ tool_choice: 'auto', tools: [{ type: 'function', function: { name: 'weather' } }] });
  });

  it('throws on an HTTP error, without a key header when there is none', async () => {
    respond = () => new Response('slow down', { status: 429 });
    const open = new OpenAICompatLLM({ baseUrl: 'http://localhost/v1', model: 'm', apiKey: '', maxTokens: 1 });
    await expect(all(open.streamChat([], signal()))).rejects.toThrow('LLM HTTP 429: slow down');
    expect(calls[0]!.init.headers).not.toHaveProperty('authorization');
  });
});

describe('Workers AI STT', () => {
  const pcm = Buffer.alloc(320);

  it('sends Whisper a WAV and returns the trimmed text', async () => {
    respond = () => Response.json({ result: { text: ' hello ' } });
    const stt = new WorkersAISTT({ accountId: 'acc', apiKey: 'k', model: '@cf/openai/whisper', language: 'en' });
    expect(await stt.transcribe(pcm, 16000, signal())).toBe('hello');
    expect(body()).toMatchObject({ language: 'en', vad_filter: true });
    expect(Buffer.from(body().audio, 'base64')).toEqual(wav(pcm, 16000));
    respond = () => Response.json({ result: {} });
    expect(await new WorkersAISTT({ accountId: 'a', apiKey: 'k', model: 'm' }).transcribe(pcm, 8000, signal())).toBe('');
    expect(body()).not.toHaveProperty('language');
  });

  it('sends Deepgram raw audio with keyterms', async () => {
    respond = () => Response.json({ result: { results: { channels: [{ alternatives: [{ transcript: ' hi Owyn ' }] }] } } });
    const stt = new WorkersAIDeepgramSTT({ accountId: 'acc', apiKey: 'k', model: '@cf/deepgram/nova-3', language: 'en', keyterms: ['Owyn', 'Proz'], params: { punctuate: 'true' } });
    expect(await stt.transcribe(pcm, 16000, signal())).toBe('hi Owyn');
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.getAll('keyterm')).toEqual(['Owyn', 'Proz']);
    expect(url.searchParams.get('punctuate')).toBe('true');
    expect(calls[0]!.init.headers).toMatchObject({ 'content-type': 'audio/l16;rate=16000' });
    respond = () => Response.json({});
    expect(await new WorkersAIDeepgramSTT({ accountId: 'a', apiKey: 'k', model: 'm' }).transcribe(pcm, 16000, signal())).toBe('');
  });

  it.each([WorkersAISTT, WorkersAIDeepgramSTT])('%o throws on an HTTP or API error', async (Adapter) => {
    const stt = new Adapter({ accountId: 'a', apiKey: 'k', model: 'm' });
    respond = () => Response.json({ errors: [{ message: 'no quota' }] }, { status: 429 });
    await expect(stt.transcribe(pcm, 16000, signal())).rejects.toThrow('STT HTTP 429: no quota');
    respond = () => Response.json({ success: false });
    await expect(stt.transcribe(pcm, 16000, signal())).rejects.toThrow('STT HTTP 200');
    respond = () => new Response('<html>', { status: 500 });
    await expect(stt.transcribe(pcm, 16000, signal())).rejects.toThrow('STT HTTP 500');
  });
});

const options = { apiKey: 'k', voiceId: 'v', modelId: 'eleven_flash_v2_5', sampleRate: 24000 };
const chars = (text: string) => [...text];

describe('ElevenLabsTTS over HTTP', () => {
  it('keeps PCM samples whole across lines and maps the alignment to visemes', async () => {
    const line = (bytes: number, text?: string) =>
      JSON.stringify({ audio_base64: Buffer.alloc(bytes).toString('base64'), alignment: text ? { characters: chars(text), character_start_times_seconds: chars(text).map((_, i) => i / 10), character_end_times_seconds: chars(text).map((_, i) => (i + 1) / 10) } : null });
    respond = () => new Response([line(3, 'ma ma '), line(3), line(0)].join('\n') + '\n');
    const tts = new ElevenLabsTTS(options);
    const got = await all(tts.speak('ma ma', signal(), 'before', { stability: 0.4 }));
    expect(got.filter((c) => c.audio.length).map((c) => c.audio.length)).toEqual([2, 4]);
    expect(got.flatMap((c) => c.visemes ?? []).map((v) => v.viseme)).toEqual(expect.arrayContaining(['viseme_PP', 'viseme_aa']));
    expect(body()).toEqual({ text: 'ma ma', model_id: 'eleven_flash_v2_5', previous_text: 'before', voice_settings: { stability: 0.4 } });
    expect(calls[0]!.url).toContain('output_format=pcm_24000');
    expect(tts.model).toBe('eleven_flash_v2_5');
  });

  it('throws on an HTTP error', async () => {
    respond = () => new Response('quota exceeded', { status: 401 });
    await expect(all(new ElevenLabsTTS(options).speak('hi', signal()))).rejects.toThrow('TTS HTTP 401: quota exceeded');
  });

  it('fetches the voice settings once, and tries again after a failure', async () => {
    const tts = new ElevenLabsTTS(options);
    respond = () => new Response('no', { status: 500 });
    expect(await tts.voiceSettings()).toBeNull();
    respond = () => {
      throw new Error('down');
    };
    expect(await tts.voiceSettings()).toBeNull();
    respond = () => Response.json({ stability: 0.5 });
    expect(await tts.voiceSettings()).toEqual({ stability: 0.5 });
    expect(await tts.voiceSettings()).toEqual({ stability: 0.5 });
    expect(calls).toHaveLength(3);
  });
});

describe('ElevenLabsTTS over a WebSocket', () => {
  const audio = (bytes: number, start?: number) => ({
    audio: Buffer.alloc(bytes).toString('base64'),
    ...(start === undefined ? {} : { alignment: { chars: chars('ma '), charStartTimesMs: [start, start + 100, start + 200], charDurationsMs: [100, 100] } }),
  });
  const say = (ws: any, m: unknown) => ws.emit('message', typeof m === 'string' ? m : JSON.stringify(m));

  it('queues text until open, flushes the first piece and streams chunks on one clock', async () => {
    const tts = new ElevenLabsTTS({ ...options, chunkSchedule: [50, 90] });
    const stream = tts.openStream(signal(), { speed: 1.1 });
    const [ws] = sockets;
    stream.push('One.');
    expect(ws.sent).toEqual([]);
    ws.open();
    stream.push('Two. ');
    stream.push('');
    stream.end();
    expect(ws.sent).toEqual([
      { text: ' ', voice_settings: { speed: 1.1 }, generation_config: { chunk_length_schedule: [50, 90] } },
      { text: 'One. ', flush: true },
      { text: 'Two. ' },
      { text: '' },
    ]);
    say(ws, 'junk');
    say(ws, 'null');
    say(ws, audio(48001, 0));
    say(ws, audio(1, 1000)); // already on the stream's clock
    say(ws, audio(48000, 0)); // relative to its own audio
    say(ws, { isFinal: true });
    const got = await all(stream);
    expect(got.filter((c) => c.audio.length).map((c) => c.audio.length)).toEqual([48000, 2, 48000]);
    const times = got.flatMap((c) => c.visemes ?? []).map((v) => v.t);
    expect(times[0]).toBe(0); // the first message
    expect(times.at(-1)).toBeCloseTo(1.2, 1); // the third's relative times, offset by the audio before it
    stream.push('late');
    stream.end();
    expect(ws.sent).toHaveLength(4);
  });

  it('flushes every piece with flush=each', () => {
    const stream = new ElevenLabsTTS({ ...options, flush: 'each' }).openStream(signal());
    sockets[0].open();
    stream.push('a');
    stream.push('b');
    expect(sockets[0].sent.slice(1)).toEqual([{ text: 'a ', flush: true }, { text: 'b ', flush: true }]);
  });

  it.each<[string, (ws: any) => void, string]>([
    ['an error message', (ws) => say(ws, { error: 'quota' }), 'TTS WS: quota'],
    ['a message without audio', (ws) => say(ws, { message: 'bad voice' }), 'TTS WS: bad voice'],
    ['a malformed alignment', (ws) => say(ws, { audio: 'AAAA', alignment: { chars: ['a'] } }), 'Cannot read properties'],
    ['an HTTP refusal', (ws) => ws.emit('unexpected-response', {}, { statusCode: 401, resume() {} }), 'TTS WS HTTP 401'],
    ['a socket error', (ws) => ws.emit('error', new Error('reset')), 'reset'],
    ['an early close', (ws) => ws.emit('close', 1011, Buffer.from('oops')), 'TTS WS closed 1011 oops'],
  ])('throws on %s', async (_name, fail, message) => {
    const stream = new ElevenLabsTTS(options).openStream(signal());
    const read = all(stream);
    fail(sockets[0]);
    await expect(read).rejects.toThrow(message);
  });

  it('ends quietly on abort', async () => {
    const ctl = new AbortController();
    const stream = new ElevenLabsTTS(options).openStream(ctl.signal);
    const read = all<SpeechChunk>(stream);
    ctl.abort();
    expect(await read).toEqual([]);
    expect(sockets[0].terminated).toBe(true);
  });

  it('reuses a pre-opened socket only while it is fresh and alive', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const tts = new ElevenLabsTTS(options);
    tts.prewarm();
    tts.prewarm();
    expect(sockets).toHaveLength(1);
    sockets[0].emit('error', new Error('ignored while pooled'));
    tts.openStream(signal());
    expect(sockets).toHaveLength(1);
    tts.prewarm();
    vi.advanceTimersByTime(46_000);
    tts.prewarm();
    expect(sockets[1].terminated).toBe(true);
    vi.advanceTimersByTime(46_000);
    tts.openStream(signal());
    expect(sockets[2].terminated).toBe(true);
    expect(sockets).toHaveLength(4);
    vi.useRealTimers();
  });
});
