// Runs the real server/src/main.ts in this process on a free port, with a real `ws` client. Providers are fakes: the
// engine adapters are replaced, `fetch` is stubbed (moderation, Turnstile) and throws for anything unexpected, and the
// ambient environment is emptied first so no real setting or secret can reach the server.
import type { Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { expect, vi } from 'vitest';
import type { ChatMessage, LLM, PictureVerdict, SpeechChunk, STT, StreamingSTT, SttTurnEvent, TTS, Vision } from '../../src/engines/types.ts';
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../../../shared/protocol.ts';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

export type StreamSession = {
  emit(e: SttTurnEvent): void;
  pushed: Buffer[];
  hold: boolean;
  forced: boolean;
  closed: boolean;
  connected: boolean;
};

export function createFakes() {
  const f = {
    /** what the reply LLM yields; replace per test */
    reply: (async function* () {
      yield 'Hello there, nice to meet you. ';
    }) as (messages: ChatMessage[], signal: AbortSignal) => AsyncIterable<string>,
    llmCalls: [] as ChatMessage[][],
    spoken: [] as string[],
    transcribe: (async () => 'what do you do') as STT['transcribe'],
    sttCalls: 0,
    /** null = STT_MODE=batch */
    stream: false,
    /** whether a new streaming session counts as connected */
    connected: true,
    streams: [] as StreamSession[],
    /** Llama Guard's answer for the message being judged */
    guard: ((_judged: string) => 'safe') as (judged: string) => string | Promise<string> | Response,
    turnstile: ((_token: string) => true) as (token: string) => boolean,
    /** answers for any other URL a test expects (tools); undefined = blocked */
    web: ((_url: string) => undefined) as (url: string, init?: RequestInit) => Response | undefined,
    /** the picture models (VISION=on): what the describer and the check answer, and what they were asked */
    describe: (async () => ({ count: 1, people: [{ where: 'in the middle', doing: 'waving', wearing: 'a green jacket', holding: '' }], scene: 'a bright room', objects: [], has_text: false })) as (
      signal: AbortSignal,
    ) => Promise<unknown>,
    picture: (async () => ({ unsafe: false, document: false, orders: false })) as (signal: AbortSignal) => Promise<PictureVerdict>,
    described: [] as Array<{ jpeg: Buffer; bytes: number; prompt: string }>,
    voiceSettings: 0,
    prewarms: 0,
    /** the fallback voice (null = none), and whether the primary fails */
    fallback: null as TTS | null,
    ttsDown: false,
  };
  const llm: LLM = {
    model: 'fake-llm',
    async *streamChat(messages, signal, onUsage) {
      f.llmCalls.push(messages);
      yield* f.reply(messages, signal);
      onUsage?.({ inputTokens: 10, outputTokens: 5 });
    },
  };
  const tts: TTS = {
    model: 'fake-tts',
    sampleRate: 24000,
    async *speak(text): AsyncIterable<SpeechChunk> {
      f.spoken.push(text);
      if (f.ttsDown) throw new Error('TTS HTTP 503');
      yield { audio: Buffer.alloc(480) };
    },
    async voiceSettings() {
      f.voiceSettings++;
      return { stability: 0.5 };
    },
  };
  const stt: STT = { transcribe: (...a) => (f.sttCalls++, f.transcribe(...a)) };
  const streaming: StreamingSTT = {
    model: '@cf/deepgram/flux',
    open(_rate, onEvent, opts) {
      const s: StreamSession = { emit: onEvent, pushed: [], hold: !!opts?.hold, forced: false, closed: false, connected: f.connected };
      f.streams.push(s);
      return {
        get connected() {
          return s.connected;
        },
        push: (pcm) => void s.pushed.push(pcm),
        forceEnd: () => void (s.forced = true),
        close: () => void (s.closed = true),
      };
    },
  };
  const vision: Vision = {
    describer: {
      model: 'fake-vision',
      async describe(jpeg, prompt, _schema, signal, onUsage) {
        f.described.push({ jpeg, bytes: jpeg.length, prompt });
        onUsage?.(500, 100);
        return f.describe(signal);
      },
    },
    fallback: null,
    checker: { model: 'fake-check', check: async (_jpeg, signal, onUsage) => (onUsage?.(700, 0), f.picture(signal)) },
  };
  return Object.assign(f, { llm, tts, stt, streaming, vision });
}
export type Fakes = ReturnType<typeof createFakes>;

export type Client = Awaited<ReturnType<typeof connect>>;

async function connect(url: string, headers: Record<string, string>) {
  const ws = new WebSocket(url, { headers });
  const messages: ServerMessage[] = [];
  const binary: Buffer[] = [];
  let cursor = 0;
  let wake = () => {};
  const closed = new Promise<{ code: number; reason: string }>((resolve) => ws.on('close', (code, reason) => (resolve({ code, reason: String(reason) }), wake())));
  ws.on('message', (data, isBinary) => {
    if (isBinary) binary.push(data as Buffer);
    else messages.push(JSON.parse(String(data)));
    wake();
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  const client = {
    ws,
    messages,
    binary,
    closed,
    send: (m: ClientMessage | Record<string, unknown>) => ws.send(JSON.stringify(m)),
    raw: (data: string | Buffer, isBinary = typeof data !== 'string') => ws.send(data, { binary: isBinary }),
    /** `seconds` of silent PCM16 at 16 kHz */
    audio: (seconds: number) => ws.send(Buffer.alloc(Math.round(seconds * 16000) * 2)),
    /** the next message of `type` not yet consumed by an earlier call */
    async next<T extends ServerMessage['type']>(type: T, timeoutMs = 30_000): Promise<Extract<ServerMessage, { type: T }>> {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        for (let i = cursor; i < messages.length; i++) {
          if (messages[i]!.type === type) {
            cursor = i + 1;
            return messages[i] as Extract<ServerMessage, { type: T }>;
          }
        }
        if (Date.now() >= deadline || ws.readyState === ws.CLOSED) throw new Error(`no ${type}; got ${JSON.stringify(messages.slice(cursor))}`);
        await new Promise<void>((r) => {
          const t = setTimeout(r, 50);
          wake = () => (clearTimeout(t), r());
        });
      }
    },
    /** one text turn: the messages up to and including its turn.end */
    async turn(text: string) {
      const from = messages.length;
      client.send({ type: 'text.input', text });
      await client.next('turn.end');
      return messages.slice(from);
    },
    async start(extra: Record<string, unknown> = {}) {
      client.send({ type: 'session.start', protocol: PROTOCOL_VERSION, ...extra });
      const ready = await client.next('session.ready');
      await client.next('service.status');
      return ready;
    },
  };
  return client;
}

export async function startServer(env: Record<string, string> = {}, fakes: Fakes = createFakes()) {
  const saved = { ...process.env };
  for (const k of Object.keys(process.env)) if (!['PATH', 'HOME', 'TMPDIR', 'NODE_ENV'].includes(k) && !k.startsWith('VITEST')) delete process.env[k];
  Object.assign(process.env, {
    PORT: '0',
    STATIC_DIR: `${ROOT}config`,
    HTTP_KEEPALIVE_MS: '0',
    HTTP_PREWARM_ORIGINS: '',
    KNOWLEDGE_MODE: 'off',
    ...(fakes.stream ? { STT_MODE: 'stream' } : {}),
    ...env,
  });

  const logs: string[] = [];
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...a) => void logs.push(a.map(String).join(' ')));

  const realFetch = globalThis.fetch;
  const unexpected: string[] = [];
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith('http://127.0.0.1:')) return realFetch(input, init);
    if (url.includes('challenges.cloudflare.com')) {
      return Response.json({ success: fakes.turnstile(new URLSearchParams(String(init?.body)).get('response') ?? '') });
    }
    if (url.includes('llama-guard')) {
      const judged = (JSON.parse(String(init?.body)) as { messages: ChatMessage[] }).messages.at(-1)!.content;
      const r = await fakes.guard(judged);
      return r instanceof Response ? r : Response.json({ result: { response: r, usage: { prompt_tokens: 3, completion_tokens: 1 } } });
    }
    const web = fakes.web(url, init);
    if (web) return web;
    unexpected.push(url);
    throw new Error('network is off in tests');
  });

  const signals: Record<string, () => void> = {};
  // main.ts's last-resort handlers are kept out of the test process: an error that escapes every other handler then
  // fails the test run as an unhandled error instead of being hidden
  const guards: Record<string, (err: unknown) => void> = {};
  const on = process.on.bind(process);
  const onSpy = vi.spyOn(process, 'on').mockImplementation((event, fn) => {
    if (event === 'SIGTERM' || event === 'SIGINT') signals[event] = fn as () => void;
    else if (event === 'uncaughtException' || event === 'unhandledRejection') guards[event as string] = fn;
    else on(event, fn);
    return process;
  });

  let server!: Server;
  vi.resetModules();
  vi.doMock('node:http', async () => {
    const http = await vi.importActual<typeof import('node:http')>('node:http');
    const createServer = ((...a: Parameters<typeof http.createServer>) => {
      server = http.createServer(...a);
      // loopback only: on macOS another process may bind 127.0.0.1 on a wildcard listener's port and get its requests
      const listen = server.listen.bind(server) as (port: number, host: string, cb: () => void) => Server;
      server.listen = ((port: number, cb: () => void) => listen(port, '127.0.0.1', cb)) as Server['listen'];
      return server;
    }) as typeof http.createServer;
    return { ...http, createServer, default: { ...http, createServer } };
  });
  vi.doMock('../../src/engines/index.ts', async () => {
    const { CascadeEngine } = await import('../../src/engines/cascade.ts');
    const { config } = await import('../../src/config.ts');
    return {
      createTTS: () => fakes.tts,
      createFallbackTTS: () => fakes.fallback,
      createEngine: () => {
        const engine = new CascadeEngine(fakes.llm, fakes.tts, { maxReplyChars: config.limits.maxReplyChars });
        return Object.assign(engine, { prewarm: () => void fakes.prewarms++ });
      },
      createLLM: () => fakes.llm,
      createSTT: () => fakes.stt,
      createStreamingSTT: () => (fakes.stream ? fakes.streaming : null),
      createVision: () => (config.vision.enabled ? { vision: fakes.vision, note: 'fake' } : { vision: null, note: 'off (VISION)' }),
    };
  });
  await import('../../src/main.ts');
  onSpy.mockRestore();
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const sockets = new Set<Socket>();
  server.on('connection', (sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
  });
  const port = (server.address() as AddressInfo).port;
  const http = `http://127.0.0.1:${port}`;
  const clients: Client[] = [];

  return {
    fakes,
    server,
    logs,
    signals,
    guards,
    port,
    http,
    async connect(headers: Record<string, string> = {}, path = '/ws') {
      const c = await connect(`ws://127.0.0.1:${port}${path}`, headers);
      clients.push(c);
      return c;
    },
    /** connected and past session.start */
    async session(extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
      const c = await this.connect(headers);
      await c.start(extra);
      return c;
    },
    async metrics() {
      const res = await realFetch(`${http}/metrics`, { headers: { authorization: `Bearer ${env.PROMETHEUS_METRICS_TOKEN}` } });
      return res.text();
    },
    async stop() {
      for (const c of clients) c.ws.terminate();
      // macOS loopback now and then loses a client's abrupt close, so don't rely on the server noticing it
      for (const sock of sockets) sock.destroy();
      if (server.listening) await new Promise((r) => server.close(r));
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      for (const k of Object.keys(process.env)) delete process.env[k];
      Object.assign(process.env, saved);
      expect(unexpected, 'unexpected network calls').toEqual([]);
    },
  };
}
export type TestServer = Awaited<ReturnType<typeof startServer>>;

export async function until(cond: () => unknown, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await cond())) {
    if (Date.now() > deadline) throw new Error('condition not met');
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** an LLM reply held until released (or the turn aborted) */
export function held(text = 'Done waiting, here is the answer. ') {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  return {
    release,
    reply: async function* (_m: ChatMessage[], signal: AbortSignal) {
      await Promise.race([gate, new Promise((r) => signal.addEventListener('abort', r))]);
      signal.throwIfAborted();
      yield text;
    },
  };
}
