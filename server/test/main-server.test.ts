// main.ts: HTTP routes, the /ws upgrade and admission guards, session timers and shutdown, on a real in-process server.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { request, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLOSE_CODES, PROTOCOL_VERSION } from '../../shared/protocol.ts';
import { createFakes, held, startServer, until, type TestServer, type Client } from './harness/main-server.ts';

let s: TestServer;
afterEach(() => s.stop());

function staticDir() {
  const dir = mkdtempSync(join(tmpdir(), 'owyn-static-'));
  writeFileSync(join(dir, 'index.html'), '<h1>owyn</h1>');
  for (const sub of ['assets', 'vad', 'models']) mkdirSync(join(dir, sub));
  writeFileSync(join(dir, 'assets/app-abc.js'), 'js');
  writeFileSync(join(dir, 'vad/model.onnx'), 'onnx');
  writeFileSync(join(dir, 'models/zz-test.glb'), 'glb');
  return dir;
}

describe('HTTP', () => {
  it('serves health, public config, models and static files with their cache headers', async () => {
    s = await startServer({ STATIC_DIR: staticDir(), VAD_HANGOVER_MS: '300', ELEVENLABS_API_KEY: 'test-key-not-real' });
    expect(await (await fetch(`${s.http}/api/health`)).json()).toEqual({ ok: true });
    const config = await fetch(`${s.http}/api/config`);
    expect(config.headers.get('cache-control')).toBe('no-store');
    const body = await config.text();
    expect(JSON.parse(body)).toEqual({ turnstileSiteKey: null, serviceState: 'normal', voice: { hangoverMs: 300 } });
    expect(body).not.toContain('test-key-not-real');
    const { models } = (await (await fetch(`${s.http}/api/models`)).json()) as { models: Array<{ name: string }> };
    expect(models.map((m) => m.name)).toContain('zz-test');

    const get = async (path: string, init?: RequestInit) => {
      const r = await fetch(`${s.http}${path}`, init);
      return { status: r.status, type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), body: await r.text() };
    };
    expect(await get('/')).toMatchObject({ status: 200, type: 'text/html; charset=utf-8', cache: 'no-cache', body: '<h1>owyn</h1>' });
    expect(await get('/some/client/route?x=1')).toMatchObject({ status: 200, body: '<h1>owyn</h1>' });
    expect(await get('/assets/app-abc.js')).toMatchObject({ type: 'text/javascript', cache: 'public, max-age=31536000, immutable' });
    expect(await get('/vad/model.onnx')).toMatchObject({ type: 'application/octet-stream', cache: 'public, max-age=300' });
    expect((await get('/assets/missing.js')).status).toBe(404);
    expect((await get('/', { method: 'POST' })).status).toBe(404);
    expect((await get('/%2e%2e%2f%2e%2e%2fpackage.json')).status).toBe(404);
    expect((await get('/..%2fpackage.json')).status).toBe(404);
  });

  it('sends the security headers on every answer and moves plain http to https', async () => {
    s = await startServer({ STATIC_DIR: staticDir(), ALLOWED_ORIGINS: 'https://127.0.0.1:1' });
    for (const path of ['/', '/api/config', '/api/health', '/missing.js', '/%']) {
      const r = await fetch(`${s.http}${path}`);
      expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    }
    // another host than ours is not redirected (the harness's host isn't in ALLOWED_ORIGINS)
    expect((await fetch(`${s.http}/`, { headers: { 'cf-visitor': '{"scheme":"http"}' }, redirect: 'manual' })).status).toBe(200);
  });

  it('redirects a visitor who came over http', async () => {
    s = await startServer({ STATIC_DIR: staticDir(), ALLOWED_ORIGINS: 'https://owyn.ai' });
    const res = await new Promise<IncomingMessage>((r) => request({ port: s.port, path: '/x?y=1', headers: { host: 'owyn.ai', 'cf-visitor': '{"scheme":"http"}' } }, r).end());
    res.resume();
    expect([res.statusCode, res.headers.location]).toEqual([308, 'https://owyn.ai/x?y=1']);
  });

  it('keeps /metrics hidden without a token', async () => {
    s = await startServer();
    expect((await fetch(`${s.http}/metrics`, { headers: { authorization: 'Bearer ' } })).status).toBe(404);
  });

  it('serves /metrics only with the exact bearer token', async () => {
    s = await startServer({ PROMETHEUS_METRICS_TOKEN: 'test-metrics-token' });
    for (const authorization of ['', 'Bearer nope', 'Bearer test-metrics-tokeX', 'test-metrics-token']) {
      expect((await fetch(`${s.http}/metrics`, { headers: { authorization } })).status).toBe(404);
    }
    const c = await s.session();
    await c.turn('hi');
    const text = await s.metrics();
    expect(text).toContain('owyn_sessions_active 1');
    expect(text).toContain('owyn_sessions_total 1');
    expect(text).toContain('owyn_turns_total{outcome="complete"} 1');
    expect(text).toContain('owyn_guard_enabled{guard="moderation"} 0');
    expect(text).toContain('owyn_spend_budget_usd 3');
    expect(text).toContain('owyn_service_state 0');
  });
});

describe('upgrade', () => {
  it('accepts only listed origins on /ws', async () => {
    s = await startServer({ ALLOWED_ORIGINS: 'https://owyn.ai', PROMETHEUS_METRICS_TOKEN: 't' });
    await expect(s.connect({ origin: 'https://evil.example' })).rejects.toThrow();
    await expect(s.connect({ origin: 'https://owyn.ai.evil.example' })).rejects.toThrow();
    await expect(s.connect()).rejects.toThrow();
    await expect(s.connect({ origin: 'https://owyn.ai' }, '/other')).rejects.toThrow();
    await expect(s.connect({ origin: 'https://owyn.ai' }, '/ws?x=1')).rejects.toThrow();
    await s.session({}, { origin: 'https://owyn.ai' });
    expect(await s.metrics()).toContain('owyn_rejections_total{reason="origin"} 5');
  });

  it('limits sessions per visitor address and in total, and frees a slot on close', async () => {
    s = await startServer({ SESSIONS_PER_IP: '2', MAX_SESSIONS: '3' });
    const from = (ip: string) => s.connect({ 'cf-connecting-ip': ip });
    const a = await from('203.0.113.1');
    await from('203.0.113.1');
    const third = await from('203.0.113.1');
    expect(await third.next('error')).toMatchObject({ code: 'limited', message: expect.stringContaining('your network') });
    expect(await third.closed).toEqual({ code: CLOSE_CODES.limited, reason: 'sessions_per_ip' });
    await from('203.0.113.2');
    const full = await from('203.0.113.3');
    expect(await full.next('error')).toMatchObject({ code: 'limited', message: expect.stringContaining('Lots of people') });
    expect(await full.closed).toEqual({ code: CLOSE_CODES.limited, reason: 'max_sessions' });
    a.ws.close();
    await a.closed;
    await (await from('203.0.113.1')).start();
  });

  it('by default lets 12 people share an address, and two full addresses leave room for a third', async () => {
    s = await startServer();
    const from = (ip: string) => s.connect({ 'cf-connecting-ip': ip });
    for (const ip of ['203.0.113.1', '203.0.113.2']) {
      for (let i = 0; i < 12; i++) await (await from(ip)).start();
      expect((await (await from(ip)).closed).reason).toBe('sessions_per_ip');
    }
    await (await from('203.0.113.3')).start();
  });

  it('counts an IPv6 /64 as one visitor', async () => {
    s = await startServer({ SESSIONS_PER_IP: '1' });
    await s.connect({ 'cf-connecting-ip': '2001:db8:1:2::1' });
    expect((await (await s.connect({ 'cf-connecting-ip': '2001:db8:1:2:ffff::9' })).closed).reason).toBe('sessions_per_ip');
    await (await s.connect({ 'cf-connecting-ip': '2001:db8:1:3::1' })).start();
  });

  it('ignores Cf-Connecting-Ip from an untrusted hop, and says so once', async () => {
    s = await startServer({ TRUSTED_PROXY_CIDRS: '10.9.9.9/32', SESSIONS_PER_IP: '1' });
    await s.connect({ 'cf-connecting-ip': '203.0.113.1' });
    const other = await s.connect({ 'cf-connecting-ip': '203.0.113.2' });
    expect((await other.closed).reason).toBe('sessions_per_ip');
    expect(s.logs.filter((l) => l.includes('Cf-Connecting-Ip ignored'))).toHaveLength(1);
  });
});

describe('Turnstile', () => {
  const env = { TURNSTILE_SITE_KEY: 'test-site', TURNSTILE_SECRET: 'test-secret' };

  it('refuses turns until a token verifies, and closes on a bad or missing one', async () => {
    const fakes = createFakes();
    fakes.turnstile = (t) => t === 'good';
    s = await startServer(env, fakes);
    expect(await (await fetch(`${s.http}/api/config`)).json()).toMatchObject({ turnstileSiteKey: 'test-site' });
    for (const turnstileToken of [undefined, 'bad', 'x'.repeat(3000), 42]) {
      const c = await s.connect();
      c.send({ type: 'session.start', protocol: PROTOCOL_VERSION, turnstileToken });
      expect((await c.next('error')).code).toBe('challenge_failed');
      expect((await c.closed).code).toBe(CLOSE_CODES.challengeFailed);
    }
    const c = await s.connect();
    c.send({ type: 'text.input', text: 'hi' });
    expect((await c.next('error')).code).toBe('bad_request');
    await c.start({ turnstileToken: 'good' });
    await c.turn('hi');
    expect(fakes.llmCalls).toHaveLength(1);
  });

  it('is off, with a warning, when only one of the two keys is set', async () => {
    s = await startServer({ TURNSTILE_SITE_KEY: 'test-site' });
    await s.session();
    expect(s.logs.join('\n')).toContain('Turnstile needs both');
  });
});

describe('session lifetime', () => {
  it('closes an idle session', async () => {
    s = await startServer({ IDLE_SECONDS: '0.15' });
    const c = await s.session();
    expect((await c.next('error')).code).toBe('session_ended');
    expect(await c.closed).toEqual({ code: CLOSE_CODES.idle, reason: 'idle' });
  });

  it('closes a connection that never starts its session, however busy it is', async () => {
    s = await startServer({ START_SECONDS: '0.2', PROMETHEUS_METRICS_TOKEN: 't' });
    const c = await s.connect();
    const started = await s.session();
    const noise = setInterval(() => c.ws.readyState === c.ws.OPEN && c.send({ type: 'interrupt' }), 30);
    expect(await c.closed).toEqual({ code: CLOSE_CODES.idle, reason: 'not_started' });
    clearInterval(noise);
    await started.turn('still here');
    expect(await s.metrics()).toContain('owyn_rejections_total{reason="not_started"} 1');
  });

  const slowRefill = { PROMETHEUS_METRICS_TOKEN: 't', AUDIO_FRAMES_PER_SECOND: '1', AUDIO_FRAME_BURST: '50', CONTROL_MESSAGES_PER_SECOND: '1', CONTROL_MESSAGE_BURST: '20' };
  const floods = {
    control: (c: Client) => c.send({ type: 'interrupt' }),
    audio: (c: Client) => c.audio(0.02),
    ping: (c: Client) => c.ws.ping(),
    'broken JSON': (c: Client) => c.raw('{'),
  };

  it.each(Object.keys(floods) as Array<keyof typeof floods>)('ends a session that floods it with %s messages', async (kind) => {
    s = await startServer(slowRefill);
    const c = await s.session();
    for (let i = 0; i < 200; i++) floods[kind](c);
    expect(await c.closed).toEqual({ code: CLOSE_CODES.limited, reason: 'flood' });
    expect(c.messages.findLast((m) => m.type === 'error')).toMatchObject({ code: 'rate_limited' });
    expect(await s.metrics()).toContain('owyn_rejections_total{reason="flood"} 1');
  });

  it('budgets audio and control messages separately', async () => {
    s = await startServer(slowRefill);
    const c = await s.session();
    for (let i = 0; i < 50; i++) c.audio(0.02);
    for (let i = 0; i < 17; i++) c.send({ type: 'interrupt' });
    c.send({ type: 'audio.cancel' });
    await c.turn('still here?');
    expect(c.ws.readyState).toBe(c.ws.OPEN);
  });

  it("shares one budget across a visitor's connections, reconnects included, not with other visitors", async () => {
    s = await startServer({ ...slowRefill, MESSAGE_BUDGETS_PER_IP: '2' });
    const from = (ip: string) => s.session({}, { 'cf-connecting-ip': ip });
    // each connection stays within its own 20; together they pass the visitor's 40
    for (let n = 0; n < 2; n++) {
      const c = await from('203.0.113.1');
      for (let i = 0; i < 18; i++) c.send({ type: 'interrupt' });
      await c.turn('hi');
      c.ws.close();
      await c.closed;
    }
    const again = await s.connect({ 'cf-connecting-ip': '203.0.113.1' });
    for (let i = 0; i < 10; i++) again.send({ type: 'interrupt' });
    expect((await again.closed).code).toBe(CLOSE_CODES.limited);
    await (await from('203.0.113.2')).turn('hi');
  });

  it('lets live audio through at the default rates', async () => {
    s = await startServer({ PROMETHEUS_METRICS_TOKEN: 't' });
    const c = await s.session();
    // a stalled network delivering a full utterance at once, in the client's 20 ms frames
    for (let i = 0; i < 750; i++) c.audio(0.02);
    c.send({ type: 'audio.end' });
    await c.next('turn.end');
    expect(c.ws.readyState).toBe(c.ws.OPEN);
    expect(await s.metrics()).toContain('owyn_contained_errors_total{scope="turn"} 0');
  });

  it('does not count a reply in progress as idle', async () => {
    const fakes = createFakes();
    const h = held();
    let started!: () => void;
    const replyStarted = new Promise<void>((resolve) => (started = resolve));
    fakes.reply = (messages, signal) => (started(), h.reply(messages, signal));
    s = await startServer({ IDLE_SECONDS: '30' }, fakes);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const c = await s.session();
      c.send({ type: 'text.input', text: 'hi' });
      await replyStarted;
      vi.advanceTimersByTime(60_000);
      expect(c.ws.readyState).toBe(c.ws.OPEN);
      h.release();
      expect((await c.next('turn.end')).reason).toBe('complete');
      vi.advanceTimersByTime(30_000);
      expect((await c.closed).code).toBe(CLOSE_CODES.idle);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends a session at its time limit, aborting the reply', async () => {
    const fakes = createFakes();
    let signal!: AbortSignal;
    let started!: () => void;
    const replyStarted = new Promise<void>((resolve) => (started = resolve));
    fakes.reply = (m, sig) => ((signal = sig), started(), held().reply(m, sig));
    s = await startServer({ MAX_SESSION_SECONDS: '60' }, fakes);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const c = await s.session();
      c.send({ type: 'text.input', text: 'hi' });
      await replyStarted;
      vi.advanceTimersByTime(60_000);
      expect((await c.next('error')).code).toBe('session_ended');
      expect(await c.closed).toEqual({ code: CLOSE_CODES.sessionTooLong, reason: 'session_length' });
      expect(signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts the reply when the visitor disconnects', async () => {
    const fakes = createFakes();
    let signal: AbortSignal | undefined;
    fakes.reply = (m, sig) => ((signal = sig), held().reply(m, sig));
    s = await startServer({ PROMETHEUS_METRICS_TOKEN: 't' }, fakes);
    const c = await s.session();
    c.send({ type: 'text.input', text: 'hi' });
    await until(() => signal);
    c.ws.close();
    await until(() => signal!.aborted);
    const text = await s.metrics();
    expect(text).toContain('owyn_sessions_active 0');
    expect(text).toContain('owyn_turns_total{outcome="interrupted"} 1');
  });
});

describe('startup and shutdown', () => {
  it('warns about unsafe or incomplete settings', async () => {
    s = await startServer({ MODERATION: 'on', KNOWLEDGE_MODE: 'auto', KNOWLEDGE_INDEX_FILE: '/nonexistent/index.json' });
    const log = s.logs.join('\n');
    for (const w of ['TRUSTED_PROXY_CIDRS unset', 'CF_ACCOUNT_ID/CF_API_TOKEN are missing', 'SPEND_STATE_FILE unset', 'knowledge off:']) expect(log).toContain(w);
  });

  it.each(['SIGTERM', 'SIGINT'] as const)('on %s aborts sessions and saves usage recorded after shutdown starts', async (signalName) => {
    const stateFile = join(mkdtempSync(join(tmpdir(), 'owyn-spend-')), 'spend.json');
    const fakes = createFakes();
    let signal!: AbortSignal;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fakes.reply = async function* (_messages, sig) {
      signal = sig;
      await gate; // simulate a provider reporting usage after it was aborted
    };
    fakes.stream = true;
    s = await startServer({ SPEND_STATE_FILE: stateFile }, fakes);
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never);
    const c = await s.session();
    c.send({ type: 'text.input', text: 'hi' });
    await until(() => signal);
    c.audio(0.5);
    await until(() => fakes.streams[0]?.pushed.length);
    expect(Object.keys(s.signals).sort()).toEqual(['SIGINT', 'SIGTERM']);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    s.signals[signalName]!();
    expect(signal.aborted).toBe(true);
    expect(fakes.streams[0]!.closed).toBe(true);
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).units['stt:@cf/deepgram/flux']).toBe(0.5);
    expect(s.server.listening).toBe(false);
    expect(await c.closed).toEqual({ code: 1001, reason: 'server shutdown' });
    vi.advanceTimersByTime(4000);
    release();
    await new Promise((r) => setImmediate(r));
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).units['llm_in:fake-llm']).toBeUndefined();
    s.signals[signalName]!(); // repeated signals must not force an early exit
    expect(exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(exit).toHaveBeenCalledWith(0);
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'));
    expect(saved.units['llm_in:fake-llm']).toBe(10);
    expect(saved.units['stt:@cf/deepgram/flux']).toBe(0.5);
    vi.useRealTimers();
  });
});
