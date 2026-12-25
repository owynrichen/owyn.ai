import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../tools/test/script';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-latency-'));
const wav = path.join(tmp, 'u.wav');
const persona = path.join(tmp, 'persona.md');
fs.writeFileSync(wav, 'RIFFdata');
fs.writeFileSync(persona, 'You are a test persona.');
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

type Call = { url: string; body: any };
let calls: Call[];
let mode: 'ok' | 'fail' | 'whisper-fail';
const sse = (parts: string[]) =>
  new Response(new ReadableStream({ start: (c) => (parts.forEach((p) => c.enqueue(new TextEncoder().encode(p))), c.close()) }));
beforeEach(() => {
  calls = [];
  mode = 'ok';
  vi.stubEnv('PERSONA_FILE', persona);
  vi.stubEnv('CF_ACCOUNT_ID', 'acct');
  vi.stubEnv('CF_API_TOKEN', 'test-token');
  vi.stubEnv('LLM_MODEL', 'main-model');
  vi.stubEnv('LLM_FALLBACK_MODEL', '');
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
    if (mode === 'fail') return new Response('nope', { status: 500 });
    if (mode === 'whisper-fail' && String(url).includes('whisper')) return Response.json({ success: false, errors: ['quota'] });
    if (String(url).includes('chat/completions'))
      return sse([': ping\n\ndata: {"choices":[{"delta":{}}]}\n\ndata: {bad\n\n', 'data: {"choices":[{"delta":{"content":"Hello there, visitor. "}}]}\n\n', 'data: [DONE]\n\n']);
    if (String(url).includes('elevenlabs')) return sse(['audio']);
    return Response.json({ success: true });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const run = (...args: string[]) => runScript(() => import('./latency-probe'), args);

describe('latency probe', () => {
  it('times every stage the requested number of times and sends the persona to the LLM', async () => {
    const r = await run(wav, '2');
    expect(r.error).toBeUndefined();
    expect(r.out).toMatch(/stt whisper-large-v3-turbo\s+n=2 min \d+ p50 \d+ p90 \d+ max \d+/);
    expect(r.out).toContain('llm main-model first sentence');
    expect(r.out).not.toContain('fallback');
    const llm = calls.find((c) => c.url.includes('chat/completions'))!;
    expect(llm.body.messages[0]).toEqual({ role: 'system', content: 'You are a test persona.' });
    expect(calls[0]!.body.audio).toBe(Buffer.from('RIFFdata').toString('base64'));
    expect(calls.filter((c) => c.url.includes('nova-3'))).toHaveLength(3);
    expect(calls.some((c) => c.url.includes('optimize_streaming_latency=3'))).toBe(true);
  });

  it('adds the fallback model with its own extra body and reports stage errors', async () => {
    vi.stubEnv('LLM_FALLBACK_MODEL', 'backup');
    vi.stubEnv('LLM_FALLBACK_EXTRA_BODY', '{"temperature":0.1}');
    vi.stubEnv('CF_API_TOKEN', '');
    mode = 'whisper-fail';
    const r = await run(wav, '1');
    expect(r.out).toContain('stt whisper-large-v3-turbo: error Error: 200 ["quota"]');
    expect(r.out).toContain('llm fallback backup first token');
    expect(calls.find((c) => c.body.model === 'backup')!.body.temperature).toBe(0.1);
  });

  it('reports every provider failing', async () => {
    mode = 'fail';
    const r = await run(wav);
    expect(r.out).toContain('TTS 500 nope');
    expect(r.out).toContain('LLM 500 nope');
  });

  it('needs a wav file', async () => {
    expect((await run()).error?.message).toContain('usage');
  });
});
