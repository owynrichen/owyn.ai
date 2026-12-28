// main.ts under hostile input (owyn-irp): one request or frame must never end the process. The server runs in this
// process without its last-resort handlers (harness/main-server.ts), so anything that would crash it fails the run.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { connect as tcp } from 'node:net';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createContain, describeError, installProcessGuards } from '../src/guard/contain.ts';
import { PROTOCOL_VERSION } from '../../shared/protocol.ts';
import { createFakes, held, startServer, until, type Client, type TestServer } from './harness/main-server.ts';

let s: TestServer;
const env = { PROMETHEUS_METRICS_TOKEN: 't' };

/** the server still answers HTTP and a full turn on a new session, and no handler had to be rescued */
async function healthy() {
  expect(await (await fetch(`${s.http}/api/health`)).json()).toEqual({ ok: true });
  expect((await (await s.session()).turn('still there?')).at(-1)).toMatchObject({ type: 'turn.end', reason: 'complete' });
  expect(await s.metrics()).not.toMatch(/owyn_contained_errors_total\{.*\} [1-9]/);
}

/** sends raw bytes and resolves with whatever came back once the socket closes (or after `ms`) */
function rawHttp(bytes: string | Buffer, ms = 300) {
  return new Promise<string>((resolve) => {
    let got = '';
    const sock = tcp(s.port, '127.0.0.1', () => sock.write(bytes));
    sock.on('data', (d) => (got += d.toString('latin1')));
    sock.on('error', () => {});
    sock.on('close', () => resolve(got));
    setTimeout(() => sock.destroy(), ms);
  });
}

describe('hostile WebSocket frames', () => {
  afterEach(() => s.stop());

  it.each([
    'null',
    '{"type":"text.input","text":{"toString":1}}',
    '{"type":"text.input","text":["a"]}',
    '{"type":"presence","people":{"toString":1,"valueOf":1}}',
    '{"type":"presence","people":1e999}',
    '{"type":"scene","outfit":{"toString":1},"scene":["study"]}',
    `{"type":"session.start","protocol":${PROTOCOL_VERSION},"inputSampleRate":{"valueOf":1,"toString":1},"audioMode":{}}`,
    '{"type":{"toString":1}}',
    '{"__proto__":null,"type":"text.input","text":null}',
    `{"type":"text.input","text":${'['.repeat(100_000)}${']'.repeat(100_000)}}`,
  ])('survives %.80s, before and after session.start', async (frame) => {
    s = await startServer(env);
    for (const c of [await s.connect(), await s.session()]) {
      c.raw(frame);
      c.send({ type: 'text.input', text: '' });
      await c.next('error');
      expect(c.ws.readyState).toBe(c.ws.OPEN);
    }
    await healthy();
  });

  it.each<[string, number, (c: Client) => void]>([
    ['a text frame over the size limit', 1009, (c) => c.raw('x'.repeat((1 << 20) + 1))],
    ['a binary frame over the size limit', 1009, (c) => c.raw(Buffer.alloc((1 << 20) + 1))],
    ['invalid UTF-8', 1007, (c) => c.raw(Buffer.from([0x22, 0xc3, 0x28, 0xff, 0x22]), false)],
    ['an unmasked, reserved-opcode frame', 1002, (c) => void (c.ws as unknown as { _socket: { write(b: Buffer): void } })._socket.write(Buffer.from([0x83, 0x01, 0x00]))],
  ])('closes only the connection that sent %s', async (_name, code, attack) => {
    s = await startServer(env);
    const other = await s.session();
    const c = await s.session();
    attack(c);
    expect((await c.closed).code).toBe(code);
    expect((await other.turn('hi')).at(-1)).toMatchObject({ reason: 'complete' });
    expect(await s.metrics()).toContain('owyn_rejections_total{reason="bad_frame"} 1');
    await healthy();
  });

  it('survives bad frames on a connection it is refusing', async () => {
    s = await startServer({ ...env, SESSIONS_PER_IP: '1' });
    const first = await s.session();
    const refused = await s.connect();
    refused.raw(Buffer.from([0xff]), false);
    await refused.closed;
    first.ws.close();
    await until(async () => (await s.metrics()).includes('owyn_sessions_active 0'));
    await healthy();
  });

  it('answers nothing more on a session it has ended', async () => {
    s = await startServer({ ...env, IDLE_SECONDS: '30' });
    let socket!: Socket;
    s.server.once('connection', (sock) => (socket = sock));
    // Fake only timeouts, leaving socket I/O and immediates real.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const c = await s.session();
      c.ws.pause(); // never sees the server's close, so never answers it
      vi.advanceTimersByTime(30_000);
      const received = new Promise<void>((resolve) => socket.once('data', () => resolve()));
      c.send({ type: 'text.input', text: 'hi' });
      await received; // the server's WebSocket handler has received the frame
      await new Promise((resolve) => setImmediate(resolve));
      expect(s.fakes.llmCalls).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
    expect(await s.metrics()).toContain('owyn_rejections_total{reason="idle"} 1');
  });
});

describe('hostile HTTP requests', () => {
  afterEach(() => s.stop());

  it('answers malformed paths with 400 and keeps serving', async () => {
    s = await startServer(env);
    for (const path of ['/%', '/%zz', '/%c3%28', '/%ff', '/a%', '/%00', '/index%00.html', '/%?x=1']) expect((await fetch(s.http + path)).status, path).toBe(400);
    expect(await rawHttp('GET /% HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')).toMatch(/^HTTP\/1\.1 400 /);
    await healthy();
  });

  it('survives malformed requests and upgrades', async () => {
    s = await startServer(env);
    const upgrade = (extra: string, path = '/ws') => `GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n${extra}\r\n`;
    const key = 'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n';
    await Promise.all(
      [
        'nonsense\r\n\r\n',
        'GET * HTTP/1.1\r\nHost: x\r\n\r\n',
        'GET http://[ HTTP/1.1\r\nHost: x\r\n\r\n',
        'CONNECT x:1 HTTP/1.1\r\nHost: x\r\n\r\n',
        'POST /% HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\nab',
        upgrade(''),
        upgrade(key, '/%'),
        upgrade('Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: short\r\n'),
        upgrade(`${key}Sec-WebSocket-Protocol: ,,\r\n`),
        upgrade(`${key}X-Forwarded-For: fe80::1%eth0, ::ffff:%, %\r\nCf-Connecting-Ip: ::1%x\r\n`),
        upgrade(key) + '\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff',
      ].map((r) => rawHttp(Buffer.from(r, 'latin1'))),
    );
    await healthy();
  });

  it('streams static files, and survives a visitor leaving mid-download', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'owyn-static-'));
    writeFileSync(join(dir, 'big.wasm'), Buffer.alloc(20 << 20, 7));
    s = await startServer({ ...env, STATIC_DIR: dir });
    const whole = await fetch(`${s.http}/big.wasm`);
    expect(whole.headers.get('content-length')).toBe(String(20 << 20));
    expect((await whole.arrayBuffer()).byteLength).toBe(20 << 20);
    const ctl = new AbortController();
    const res = await fetch(`${s.http}/big.wasm`, { signal: ctl.signal });
    await res.body!.getReader().read();
    ctl.abort();
    await new Promise((r) => setTimeout(r, 50));
    await healthy();
  });
});

describe('memory held for one visitor', () => {
  afterEach(() => s.stop());

  it('keeps an utterance whole across odd-sized and empty frames', async () => {
    const fakes = createFakes();
    let heard: Buffer | undefined;
    fakes.transcribe = async (pcm) => ((heard = Buffer.from(pcm)), 'hello');
    s = await startServer(env, fakes);
    const c = await s.session();
    const pcm = Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * 31) & 255));
    for (let i = 0, n = 0; i < pcm.length; i += n) {
      n = 1 + ((i * 7) % 4001);
      c.raw(Buffer.alloc(0));
      c.raw(pcm.subarray(i, i + n));
    }
    c.send({ type: 'audio.end' });
    await c.next('turn.end');
    expect(heard!.equals(pcm)).toBe(true);
    c.audio(0.5); // the next utterance starts empty
    c.send({ type: 'audio.end' });
    await c.next('turn.end');
    expect(heard!.length).toBe(16_000);
  });

  it('drops a visitor who never reads the replies', async () => {
    const fakes = createFakes();
    let sent = 0;
    fakes.tts.speak = async function* (_t, signal) {
      for (; sent < 64 && !signal.aborted; sent++) {
        yield { audio: Buffer.alloc(1 << 20) };
        await new Promise((r) => setTimeout(r, 1));
      }
    };
    s = await startServer(env, fakes);
    const c = await s.session();
    c.ws.pause();
    c.send({ type: 'text.input', text: 'hi' });
    await until(async () => (await s.metrics()).includes('owyn_rejections_total{reason="slow_reader"} 1'), 5000);
    await until(async () => (await s.metrics()).includes('owyn_sessions_active 0'));
    expect(sent).toBeLessThan(64);
  });
});

describe('containment', () => {
  afterEach(() => s.stop());

  it('closes only the session whose handler threw, aborts its turn, and logs no visitor content', async () => {
    const fakes = createFakes();
    fakes.stream = true;
    s = await startServer(env, fakes);
    const other = await s.session();
    const c = await s.session();
    const h = held();
    let signal: AbortSignal | undefined;
    const reply = fakes.reply;
    fakes.reply = (m, sig) => ((signal = sig), h.reply(m, sig));
    c.send({ type: 'text.input', text: 'hi' });
    await until(() => signal);
    fakes.streaming.open = () => {
      throw new TypeError('my secret is hunter2');
    };
    c.audio(0.1);
    expect((await c.closed).code).toBe(1011);
    await until(() => signal!.aborted);
    fakes.reply = reply;
    expect((await other.turn('hi')).at(-1)).toMatchObject({ reason: 'complete' });
    expect(await s.metrics()).toContain('owyn_contained_errors_total{scope="ws"} 1');
    const log = s.logs.join('\n');
    expect(log).toMatch(/contained error \(ws\): TypeError at .*main-crash\.test/);
    expect(log).not.toContain('hunter2');
  });

  it('contains an error raised by a streaming STT event', async () => {
    const fakes = createFakes();
    fakes.stream = true;
    s = await startServer({ ...env, SPECULATIVE_LLM: 'on' }, fakes);
    const c = await s.session();
    c.audio(0.5);
    await until(() => fakes.streams.length);
    fakes.streams[0]!.emit({ type: 'eager', transcript: 5 as unknown as string });
    expect((await c.closed).code).toBe(1011);
    expect(await s.metrics()).toContain('owyn_contained_errors_total{scope="stt_stream"} 1');
  });

  it('counts errors that got past every handler and keeps serving', async () => {
    s = await startServer(env);
    await s.session();
    s.guards.uncaughtException!(new Error('x'));
    s.guards.unhandledRejection!('x');
    const text = await s.metrics();
    expect(text).toContain('owyn_contained_errors_total{scope="uncaught"} 1');
    expect(text).toContain('owyn_contained_errors_total{scope="rejection"} 1');
    await (await s.session()).turn('hi');
  });
});

describe('contain.ts', () => {
  afterEach(() => void vi.restoreAllMocks());

  it('describes an error by type, code and frames, never its message', () => {
    const err = Object.assign(new RangeError('visitor said\n    at fake (words:1:2)'), { code: 'E_X' });
    expect(describeError(err)).toMatch(/^RangeError E_X at .*main-crash\.test/);
    expect(describeError(err)).not.toMatch(/visitor|fake/);
    const renamed = new Error('one');
    void renamed.stack;
    renamed.message = 'two';
    renamed.name = 'visitor said';
    expect(describeError(renamed)).toBe('Error');
    expect(describeError('visitor said')).toBe('non-error string');
  });

  it('exits on an error before the server is up, and not after', () => {
    const handlers: Record<string, (e: unknown) => void> = {};
    vi.spyOn(process, 'on').mockImplementation((ev, fn) => ((handlers[ev as string] = fn), process));
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const scopes: string[] = [];
    let up = false;
    installProcessGuards(createContain((x) => scopes.push(x)), () => up);
    handlers.uncaughtException!(new Error('EADDRINUSE'));
    expect(exit).toHaveBeenCalledWith(1);
    exit.mockClear();
    up = true;
    handlers.uncaughtException!(new Error('a'));
    handlers.unhandledRejection!(new Error('b'));
    expect(exit).not.toHaveBeenCalled();
    expect(scopes).toEqual(['uncaught', 'rejection']);
  });
});

describe('fuzz', () => {
  afterEach(() => s.stop());

  // mulberry32; set VITEST_FUZZ_SEED to replay or explore, VITEST_FUZZ_FRAMES for a longer run
  const seed = Number(process.env.VITEST_FUZZ_SEED ?? 20261224);
  const frames = Number(process.env.VITEST_FUZZ_FRAMES ?? 4000);
  let state = seed;
  const rnd = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(rnd() * n);
  const pick = <T>(a: readonly T[]) => a[int(a.length)]!;
  const bytes = (n: number) => Buffer.from(Array.from({ length: n }, () => int(256)));

  const TYPES = ['session.start', 'audio.mode', 'text.input', 'audio.end', 'audio.cancel', 'interrupt', 'presence', 'scene', 'nope', '__proto__', 'constructor'];
  const FIELDS = ['protocol', 'inputSampleRate', 'turnstileToken', 'audioMode', 'mode', 'text', 'people', 'toString', 'valueOf', '__proto__'];
  const value = (depth = 0): unknown => {
    const k = int(depth > 2 ? 7 : 10);
    if (k < 7) return [null, true, int(1e9) - 5e8, rnd() * 1e308, PROTOCOL_VERSION, pick(['', 'ptt', 'handsfree', 'hi', '\ud800', '\0', 'x'.repeat(600)]), bytes(int(20)).toString('latin1')][k];
    if (k === 7) return Array.from({ length: int(4) }, () => value(depth + 1));
    return Object.fromEntries(Array.from({ length: int(4) }, () => [pick(FIELDS), value(depth + 1)]));
  };
  const message = () => {
    const pairs = Array.from({ length: int(4) }, () => `${JSON.stringify(pick(FIELDS))}:${JSON.stringify(value())}`);
    return `{${[`"type":${rnd() < 0.95 ? JSON.stringify(pick(TYPES)) : JSON.stringify(value())}`, ...pairs].join(',')}}`;
  };
  const attack = (c: Client) => {
    const r = rnd();
    if (r < 0.6) return c.raw(message());
    if (r < 0.7) return c.raw(JSON.stringify(value()) ?? 'null');
    if (r < 0.8) {
      const m = message();
      return c.raw(m.slice(0, int(m.length)) + bytes(int(3)).toString('latin1'));
    }
    if (r < 0.97) return c.raw(bytes(int(3000)));
    if (r < 0.98) return c.raw(bytes(1 + int(50)), false); // most likely invalid UTF-8
    if (r < 0.983) return c.raw('x'.repeat((1 << 20) + int(3)));
    if (r < 0.99) return c.ws.terminate();
    return void (c.ws as unknown as { _socket: { write(b: Buffer): void } | null })._socket?.write(bytes(1 + int(40))); // broken framing
  };

  it.each([false, true])(`random and malformed frames and requests never bring the server down (streaming STT %s, seed ${seed})`, async (stream) => {
    const fakes = createFakes();
    fakes.stream = stream;
    s = await startServer({ ...env, ...(stream ? { SPECULATIVE_LLM: 'on' } : {}), SESSIONS_PER_IP: '100', MAX_SESSIONS: '100', TURNS_PER_MINUTE: '1000000', TURNS_PER_IP_PER_HOUR: '1000000', DAILY_BUDGET_USD: '1000000', STT_SECONDS_PER_SESSION: '1000000', STT_STREAM_FALLBACK_MS: '20', AUDIO_FRAME_BURST: '1000000', CONTROL_MESSAGE_BURST: '1000000' }, fakes);
    const open = async () => {
      const c = rnd() < 0.3 ? await s.connect() : await s.session();
      c.ws.on('error', () => {});
      return c;
    };
    const clients = await Promise.all(Array.from({ length: 6 }, open));
    for (let i = 0; i < frames; i++) {
      const at = int(clients.length);
      if (clients[at]!.ws.readyState !== clients[at]!.ws.OPEN) clients[at] = await open();
      attack(clients[at]!);
      if (stream && rnd() < 0.05) fakes.streams.at(-1)?.emit({ type: pick(['eager', 'resumed', 'end', 'error'] as const), transcript: pick(['', 'hi', 'what do you do']), error: 'x' } as never);
      if (i % 50 === 0) await new Promise((r) => setTimeout(r, 1));
    }
    const paths = Array.from({ length: 100 }, () => '/' + bytes(int(12)).toString('latin1').replace(/[\s\0-\x20]/g, '%'));
    await Promise.all(paths.map((p) => rawHttp(Buffer.from(`GET ${p} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`, 'latin1'))));
    await healthy();
  }, 60_000);
});
