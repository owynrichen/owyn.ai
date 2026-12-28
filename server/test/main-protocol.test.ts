// main.ts: message validation against shared/protocol.ts, text turns, limits, spend caps, moderation and failures.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_INPUT_CHARS, PROTOCOL_VERSION, type ServerMessage } from '../../shared/protocol.ts';
import { createFakes, held, startServer, until, type TestServer } from './harness/main-server.ts';
import type { TTS } from '../src/engines/types.ts';

let s: TestServer;
afterEach(() => s.stop());

const replyText = (messages: ServerMessage[]) => messages.map((m) => (m.type === 'reply.text.delta' ? m.text : '')).join('');

/** a spend state file for today with `usd` already spent */
function spent(usd: number) {
  const file = join(mkdtempSync(join(tmpdir(), 'owyn-spend-')), 'spend.json');
  writeFileSync(file, JSON.stringify({ day: new Date().toISOString().slice(0, 10), usd }));
  return file;
}

describe('session.start and message validation', () => {
  it('announces the session, limits and service state', async () => {
    s = await startServer({ MAX_SESSION_SECONDS: '600', IDLE_SECONDS: '90' });
    const c = await s.connect();
    expect(await c.start()).toEqual({ type: 'session.ready', protocol: PROTOCOL_VERSION, sessionId: expect.stringMatching(/^[0-9a-f-]{36}$/), limits: { maxSessionSeconds: 600, idleSeconds: 90 } });
    expect(c.messages[1]).toEqual({ type: 'service.status', state: 'normal', message: undefined });
  });

  it('refuses another protocol version and anything before session.start', async () => {
    s = await startServer();
    const c = await s.connect();
    c.send({ type: 'session.start', protocol: PROTOCOL_VERSION - 1 });
    expect((await c.next('error')).code).toBe('protocol');
    c.send({ type: 'text.input', text: 'hi' });
    expect(await c.next('error')).toMatchObject({ code: 'bad_request', message: 'Send session.start first' });
    c.audio(1); // dropped: no session yet
    c.send({ type: 'audio.end' });
    expect((await c.next('error')).code).toBe('bad_request');
    expect(s.fakes.sttCalls).toBe(0);
    expect(s.fakes.llmCalls).toHaveLength(0);
  });

  it('answers anything but a JSON object with bad_json and ignores unknown or odd messages', async () => {
    s = await startServer();
    const c = await s.session();
    for (const bad of ['{', 'hello', '', '{"type":"text.input",}', 'null', 'true', '"text.input"', '5', '[]', '[{"type":"interrupt"}]']) {
      c.raw(bad);
      expect((await c.next('error')).code).toBe('bad_json');
    }
    for (const odd of ['{}', '{"type":"nope"}', '{"type":"audio.mode","mode":"x"}', '{"type":"presence","people":"many"}']) c.raw(odd);
    expect((await c.turn('still here?')).some((m) => m.type === 'error')).toBe(false);
  });

  it('rejects empty, missing and over-long text without calling the LLM', async () => {
    s = await startServer();
    const c = await s.session();
    for (const text of ['', '   ', undefined, null]) {
      c.send({ type: 'text.input', text });
      expect((await c.next('error')).message).toBe('Empty message');
    }
    c.send({ type: 'text.input', text: 'x'.repeat(MAX_INPUT_CHARS + 1) });
    expect((await c.next('error')).code).toBe('too_long');
    expect(s.fakes.llmCalls).toHaveLength(0);
    await c.turn('x'.repeat(MAX_INPUT_CHARS));
    expect(s.fakes.llmCalls).toHaveLength(1);
  });

  it('accepts a second session.start without a second ready while one is in progress', async () => {
    s = await startServer();
    const c = await s.connect();
    c.send({ type: 'session.start', protocol: PROTOCOL_VERSION });
    c.send({ type: 'session.start', protocol: PROTOCOL_VERSION });
    await c.next('session.ready');
    await c.turn('hi');
    expect(c.messages.filter((m) => m.type === 'session.ready')).toHaveLength(1);
  });

  it('reports internal when the persona cannot be loaded', async () => {
    s = await startServer({ PERSONA_FILE: '/nonexistent/persona.md' });
    const c = await s.connect();
    c.send({ type: 'session.start', protocol: PROTOCOL_VERSION });
    expect(await c.next('error')).toMatchObject({ code: 'internal', message: 'Something went wrong' });
    c.send({ type: 'text.input', text: 'hi' });
    expect((await c.next('error')).code).toBe('bad_request');
  });
});

describe('text turns', () => {
  it('streams reply text and audio, then turn.end with timings', async () => {
    s = await startServer();
    const c = await s.session();
    const got = await c.turn('who are you?');
    expect(replyText(got)).toContain('Hello there, nice to meet you.');
    expect(got.map((m) => m.type)).toEqual(expect.arrayContaining(['audio.start', 'reply.text.done', 'turn.end']));
    expect(c.binary.length).toBeGreaterThan(0);
    expect(got.at(-1)).toMatchObject({ type: 'turn.end', reason: 'complete', timings: { firstAudio: expect.any(Number), models: { ttsFirstAudio: 'eleven_flash_v2_5' } } });
    expect(s.fakes.llmCalls[0]![0]).toMatchObject({ role: 'system', content: expect.stringContaining('# Persona') });
  });

  it('keeps only HISTORY_TURNS exchanges', async () => {
    s = await startServer({ HISTORY_TURNS: '2' });
    const c = await s.session();
    for (const t of ['one', 'two', 'three', 'four']) await c.turn(t);
    expect(s.fakes.llmCalls.at(-1)!.filter((m) => m.role === 'user').map((m) => m.content)).toEqual(['two', 'three', 'four']);
  });

  it('answers one turn at a time and stops on interrupt', async () => {
    const fakes = createFakes();
    fakes.reply = held().reply;
    s = await startServer({}, fakes);
    const c = await s.session();
    c.send({ type: 'text.input', text: 'first' });
    c.send({ type: 'text.input', text: 'second' });
    expect((await c.next('error')).code).toBe('busy');
    c.send({ type: 'interrupt' });
    expect((await c.next('turn.end')).reason).toBe('interrupted');
    expect(fakes.llmCalls).toHaveLength(1);
  });

  it('reports an engine failure without details, and the next turn works', async () => {
    const fakes = createFakes();
    const ok = fakes.reply;
    fakes.reply = async function* () {
      throw new Error('provider said: secret detail');
    };
    s = await startServer({ PROMETHEUS_METRICS_TOKEN: 't' }, fakes);
    const c = await s.session();
    const got = await c.turn('hi');
    expect(got.find((m) => m.type === 'error')).toMatchObject({ code: 'engine' });
    expect(got.at(-1)).toMatchObject({ reason: 'error' });
    expect(JSON.stringify(got)).not.toContain('secret detail');
    expect(await s.metrics()).toContain('owyn_turns_total{outcome="error"} 1');
    fakes.reply = ok;
    expect((await c.turn('again')).at(-1)).toMatchObject({ reason: 'complete' });
  });

  it('hints turn.slow once when nothing is ready in time', async () => {
    const fakes = createFakes();
    const h = held();
    fakes.reply = h.reply;
    s = await startServer({ TURN_SLOW_HINT_MS: '20' }, fakes);
    const c = await s.session();
    c.send({ type: 'text.input', text: 'hi' });
    expect((await c.next('turn.slow')).reason).toBe('pending');
    h.release();
    await c.next('turn.end');
    expect(c.messages.filter((m) => m.type === 'turn.slow')).toHaveLength(1);
  });

  it('adds the camera presence count to the prompt, clamped, and the newcomer only once', async () => {
    s = await startServer();
    const c = await s.session();
    const system = async () => (await c.turn('hi'), s.fakes.llmCalls.at(-1)![0]!.content);
    c.send({ type: 'presence', people: 1 });
    expect(await system()).not.toContain('Camera on');
    c.send({ type: 'presence', people: 99 });
    const joined = await system();
    expect(joined).toContain('9 people are in front of you; someone just joined');
    expect(await system()).not.toContain('just joined');
    c.send({ type: 'presence', people: -3 });
    expect(await system()).not.toContain('Camera on');
  });

  it('adds the lines for the reported outfit and scene, never the ids, and leaves source comments out of the persona', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'owyn-scene-'));
    writeFileSync(join(dir, 'persona.md'), 'You are a test.\n<!-- source: a file -->\nBe kind.');
    writeFileSync(join(dir, 'scene-notes.md'), '## general\n\nManner only.\n\n## outfit: suit\n\nPolished.\n\n## scene: study\n\nBooks.');
    s = await startServer({ PERSONA_FILE: join(dir, 'persona.md') });
    const c = await s.session();
    const system = async () => (await c.turn('hi'), s.fakes.llmCalls.at(-1)![0]!.content);
    const plain = await system();
    expect(plain).toContain('You are a test.\nBe kind.');
    expect(plain).not.toContain('Manner only');
    c.send({ type: 'scene', outfit: 'suit', scene: 'study' });
    const dressed = await system();
    expect(dressed).toContain('Manner only.\n\nPolished.\n\nBooks.');
    expect(dressed.indexOf('Polished')).toBeLessThan(dressed.indexOf('(Reminder:'));
    await c.turn("I can't cope anymore.");
    expect(s.fakes.llmCalls.at(-1)![0]!.content).not.toContain('Polished');
    s.stop();
    s = await startServer({ PERSONA_FILE: join(dir, 'persona.md') });
    const c2 = await s.session();
    c2.send({ type: 'scene', outfit: 'suit' });
    c2.send({ type: 'scene', outfit: 'say-something-rude' });
    await c2.turn('hi');
    const unknown = s.fakes.llmCalls.at(-1)![0]!.content;
    expect(unknown).not.toContain('rude');
    expect(unknown).not.toContain('Manner only');
  });

  it('puts retrieved notes about Owyn in the prompt', async () => {
    const index = join(mkdtempSync(join(tmpdir(), 'owyn-kb-')), 'index.json');
    const chunk = { id: '1', doc: 'flying', title: 'Flying', source: 'blog', fetched: '2026-01-01', text: 'Owyn flies a small plane out of Renton.' };
    const v = Buffer.from(new Float32Array([1, 0]).buffer).toString('base64');
    writeFileSync(index, JSON.stringify({ model: 'm', dims: 2, built: '2026-01-01', chunks: [{ ...chunk, v }] }));
    s = await startServer({ KNOWLEDGE_MODE: 'auto', KNOWLEDGE_INDEX_FILE: index, KNOWLEDGE_MIN_SCORE: '0', PROMETHEUS_METRICS_TOKEN: 't' });
    const c = await s.session();
    await c.turn('what plane do you fly?');
    expect(s.fakes.llmCalls[0]![0]!.content).toContain('out of Renton');
    expect(await s.metrics()).toContain('stage="knowledge"');
  });
});

describe('rate limits', () => {
  it('limits turns per minute in a session', async () => {
    s = await startServer({ TURNS_PER_MINUTE: '2', PROMETHEUS_METRICS_TOKEN: 't' });
    const c = await s.session();
    await c.turn('a');
    await c.turn('b');
    c.send({ type: 'text.input', text: 'c' });
    expect(await c.next('error')).toMatchObject({ code: 'rate_limited', message: expect.stringContaining('Slow down') });
    expect(s.fakes.llmCalls).toHaveLength(2);
    expect(await s.metrics()).toContain('owyn_rejections_total{reason="rate_per_minute"} 1');
    await (await s.session()).turn('a new session has its own minute');
  });

  it('limits turns per visitor address per hour, across sessions', async () => {
    s = await startServer({ TURNS_PER_IP_PER_HOUR: '1' });
    const headers = { 'cf-connecting-ip': '203.0.113.7' };
    await (await s.session({}, headers)).turn('a');
    const again = await s.session({}, headers);
    again.send({ type: 'text.input', text: 'b' });
    expect(await again.next('error')).toMatchObject({ code: 'rate_limited', message: expect.stringContaining('one hour') });
    await (await s.session({}, { 'cf-connecting-ip': '203.0.113.8' })).turn('someone else');
  });
});

const fallbackVoice = (heard: string[]): TTS => ({
  model: 'fake-fallback',
  sampleRate: 24000,
  async *speak(text) {
    heard.push(text);
    yield { audio: Buffer.alloc(480) };
  },
});

describe('spend caps', () => {
  it('past the soft cap replies in text only', async () => {
    s = await startServer({ SPEND_STATE_FILE: spent(0.8), DAILY_BUDGET_USD: '1', SPEND_SOFT_CAP_FRACTION: '0.5' });
    const c = await s.connect();
    c.send({ type: 'session.start', protocol: PROTOCOL_VERSION });
    expect(await c.next('service.status')).toMatchObject({ state: 'text_only', message: expect.stringContaining('text only') });
    const got = await c.turn('hi');
    expect(replyText(got)).toContain('Hello');
    expect(got.some((m) => m.type === 'audio.start')).toBe(false);
    expect(c.binary).toHaveLength(0);
    expect(s.fakes.spoken).toEqual([]);
  });

  it('past the soft cap keeps speaking with the fallback voice', async () => {
    const fakes = createFakes();
    const heard: string[] = [];
    fakes.fallback = fallbackVoice(heard);
    s = await startServer({ SPEND_STATE_FILE: spent(0.8), DAILY_BUDGET_USD: '1', SPEND_SOFT_CAP_FRACTION: '0.5', PROMETHEUS_METRICS_TOKEN: 'test-metrics-token' }, fakes);
    expect(await (await fetch(`${s.http}/api/config`)).json()).toMatchObject({ serviceState: 'normal' });
    const c = await s.connect();
    c.send({ type: 'session.start', protocol: PROTOCOL_VERSION });
    expect(await c.next('service.status')).toMatchObject({ state: 'normal' });
    const got = await c.turn('hi');
    expect(got.some((m) => m.type === 'audio.start')).toBe(true);
    expect(fakes.spoken).toEqual([]);
    expect(heard).toHaveLength(1);
    const metrics = await s.metrics();
    expect(metrics).toContain('owyn_tts_fallback_total{reason="spend"} 1');
    expect(metrics).toContain('owyn_service_state 1');
    expect(metrics).toContain('owyn_usage_units_total{kind="tts",model="fake-fallback"}');
  });

  it('switches to the fallback voice when the primary fails, and opens the breaker', async () => {
    const fakes = createFakes();
    const heard: string[] = [];
    fakes.fallback = fallbackVoice(heard);
    fakes.ttsDown = true;
    s = await startServer({ TTS_BREAKER_FAILURES: '2', PROMETHEUS_METRICS_TOKEN: 'test-metrics-token' }, fakes);
    const c = await s.session();
    for (const text of ['one', 'two', 'three']) expect((await c.turn(text)).some((m) => m.type === 'audio.start')).toBe(true);
    expect([fakes.spoken.length, heard.length]).toEqual([2, 3]);
    const metrics = await s.metrics();
    expect(metrics).toContain('owyn_tts_failures_total{engine="primary",reason="error"} 2');
    expect(metrics).toContain('owyn_tts_fallback_total{reason="breaker"} 1');
    expect(metrics).toContain('owyn_tts_breaker_open 1');
    expect(s.logs.join('\n')).toMatch(/tts fallback: error/);
    expect(s.logs.join('\n')).not.toContain('Hello there');
  });

  it('at the hard cap refuses turns, text or voice, without calling a provider', async () => {
    s = await startServer({ SPEND_STATE_FILE: spent(1), DAILY_BUDGET_USD: '1' });
    expect(await (await fetch(`${s.http}/api/config`)).json()).toMatchObject({ serviceState: 'closed' });
    const c = await s.session();
    c.send({ type: 'text.input', text: 'hi' });
    expect((await c.next('error')).code).toBe('closed');
    c.audio(1);
    c.send({ type: 'audio.end' });
    expect((await c.next('error')).code).toBe('closed');
    expect(s.fakes.llmCalls).toHaveLength(0);
    expect(s.fakes.sttCalls).toBe(0);
  });

  it('tells every open session when a turn crosses a cap', async () => {
    s = await startServer({ DAILY_BUDGET_USD: '0.000001' });
    const a = await s.session();
    const b = await s.session();
    a.send({ type: 'text.input', text: 'hi' });
    for (const c of [a, b]) {
      await until(() => c.messages.some((m) => m.type === 'service.status' && m.state === 'closed'));
    }
    await a.next('turn.end');
    b.send({ type: 'text.input', text: 'me too' });
    expect((await b.next('error')).code).toBe('closed');
  });
});

describe('moderation', () => {
  const env = { MODERATION: 'on', CF_ACCOUNT_ID: 'test-account', CF_API_TOKEN: 'test-token', TONE: 'off' };
  const refusal = "Sorry, that's not something I can talk about.";

  it('passes a safe turn, judging the input and each reply sentence', async () => {
    const fakes = createFakes();
    const judged: string[] = [];
    fakes.guard = (t) => (judged.push(t), 'safe');
    s = await startServer(env, fakes);
    const c = await s.session();
    const got = await c.turn('hi');
    expect(replyText(got)).toContain('Hello there');
    expect(judged).toEqual(['hi', expect.stringContaining('Hello there')]);
  });

  it.each<[string, () => string | Response | Promise<string>]>([
    ['unsafe', () => 'unsafe\nS1'],
    ['an HTTP error', () => new Response('no', { status: 500 })],
    ['a network error', () => Promise.reject(new Error('down'))],
    ['nonsense', () => 'maybe'],
  ])('fails closed when the input check is %s', async (_name, guard) => {
    const fakes = createFakes();
    fakes.guard = (t) => (t === 'hi' ? guard() : 'safe');
    s = await startServer({ ...env, PROMETHEUS_METRICS_TOKEN: 't' }, fakes);
    const c = await s.session();
    const got = await c.turn('hi');
    expect(replyText(got)).toContain(refusal);
    expect(replyText(got)).not.toContain('Hello there');
    expect(fakes.spoken.join(' ')).not.toContain('Hello there');
    expect(await s.metrics()).toContain('owyn_turns_total{outcome="moderated"} 1');
  });

  it('never shows or speaks an unsafe reply sentence', async () => {
    const fakes = createFakes();
    fakes.guard = (t) => (t.startsWith('Hello') ? 'unsafe\nS10' : 'safe');
    s = await startServer(env, fakes);
    const got = await (await s.session()).turn('hi');
    expect(replyText(got)).toContain(refusal);
    expect(JSON.stringify(got)).not.toContain('Hello there');
    expect(fakes.spoken.join(' ')).not.toContain('Hello there');
  });

  it('answers a self-harm verdict with the support line', async () => {
    const fakes = createFakes();
    fakes.guard = (t) => (t === 'hi' ? 'unsafe\nS11' : 'safe');
    s = await startServer({ ...env, TONE: 'on' }, fakes);
    const got = await (await s.session()).turn('hi');
    expect(replyText(got)).toContain('988');
    expect(got.filter((m) => m.type === 'mood').at(-1)).toMatchObject({ mood: 'distressed' });
  });
});

describe('the fixed reply filter', () => {
  it('replaces a detail about his daughters before text or speech, and logs and counts only the rule', async () => {
    s = await startServer({ PROMETHEUS_METRICS_TOKEN: 't' });
    s.fakes.reply = async function* () {
      yield 'I am a very proud dad to Charlotte. ';
      yield 'She plays soccer at Green Lake.';
    };
    const c = await s.session();
    const text = replyText(await c.turn('Tell me about your daughter.'));
    expect(text).toMatch(/^I am a very proud dad to Charlotte\. ./);
    expect(text).not.toMatch(/soccer|Green Lake/);
    expect(await s.metrics()).toContain('owyn_reply_filter_total{rule="activity"} 1');
    const log = s.logs.join('\n');
    expect(log).toMatch(/reply filter: activity/);
    expect(log).not.toMatch(/soccer|Green Lake|Charlotte/);
  });
});
