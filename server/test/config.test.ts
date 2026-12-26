// config.ts, the engine factory, persona prompt parts and outbound HTTP setup, each from a controlled environment.
import { afterEach, describe, expect, it, vi } from 'vitest';

const saved = { ...process.env };
function env(vars: Record<string, string> = {}) {
  for (const k of Object.keys(process.env)) if (!['PATH', 'HOME', 'TMPDIR', 'NODE_ENV'].includes(k) && !k.startsWith('VITEST')) delete process.env[k];
  Object.assign(process.env, vars);
  vi.resetModules();
}
const load = async (vars?: Record<string, string>) => (env(vars), (await import('../src/config.ts')).config);
const factory = async (vars?: Record<string, string>) => (env(vars), import('../src/engines/index.ts'));

afterEach(() => {
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, saved);
  vi.unstubAllGlobals();
  vi.doUnmock('undici');
});

describe('config', () => {
  it('has safe public-site defaults', async () => {
    const c = await load();
    expect(c.limits).toEqual({ maxReplyChars: 600, historyTurns: 6, turnsPerMinute: 6, turnsPerIpPerHour: 60, sessionsPerIp: 3, maxSessions: 30, maxSessionSeconds: 900, audioSecondsPerIpPerHour: 900, startSeconds: 60, idleSeconds: 180, maxUtteranceSeconds: 15, sttSecondsPerSession: 300 });
    expect(c.guardrails.moderation).toBe(true);
    expect(c.tools.enabled).toBe(false);
    expect(c.spend.dailyBudgetUsd).toBe(3);
    expect(c.speculation.enabled).toBe(false);
    expect(c.voice).toEqual({});
  });

  it('parses lists, JSON and enumerations, falling back on unknown values', async () => {
    const c = await load({
      ALLOWED_ORIGINS: ' https://a.test , ,https://b.test',
      LLM_EXTRA_BODY: '{"x":1}',
      LLM_BASE_URL: 'https://llm.test',
      STT_MODE: 'stream',
      VAD_HANGOVER_MS: '500',
      VAD_HANGOVER_STREAM_MS: '900',
      VAD_PROB: 'abc',
      LIP_PROFILE: 'generic',
      CHUNK_FIRST: 'sentence',
      TTS_TRANSPORT: 'ws',
      TTS_WS_FLUSH: 'each',
      TTS_WS_CHUNK_SCHEDULE: '10,50,9000,200',
      KNOWLEDGE_MODE: 'everything',
      KNOWLEDGE_SEARCH: 'embedding',
    });
    expect(c.allowedOrigins).toEqual(['https://a.test', 'https://b.test']);
    expect(c.llm.fallback).toMatchObject({ baseUrl: 'https://llm.test', extraBody: { x: 1 } });
    expect(c.voice).toEqual({ lipProfile: 'generic', hangoverMs: 900, serverEndpoint: true });
    expect(c.chunker.first).toBe('sentence');
    expect(c.tts).toMatchObject({ transport: 'ws', wsFlush: 'each', wsChunkSchedule: [50, 200] });
    expect(c.knowledge).toMatchObject({ mode: 'off', search: 'embedding' });
  });
});

describe('engine factory', () => {
  it('builds the configured adapters', async () => {
    const f = await factory({ LLM_FALLBACK_MODEL: 'small' });
    expect(f.createTTS().constructor.name).toBe('ElevenLabsTTS');
    expect(f.createEngine().constructor.name).toBe('CascadeEngine');
    expect(f.createSTT().constructor.name).toBe('WorkersAISTT');
    expect(f.createStreamingSTT()).toBeNull();
    const g = await factory({ STT_MODEL: '@cf/deepgram/nova-3', STT_MODE: 'stream' });
    expect(g.createSTT().constructor.name).toBe('WorkersAIDeepgramSTT');
    expect(g.createStreamingSTT()!.model).toBe('@cf/deepgram/flux');
  });

  it('builds the fallback voice only when configured', async () => {
    expect((await factory()).createFallbackTTS(24000)).toBeNull();
    const f = await factory({ TTS_FALLBACK_PROVIDER: 'http', TTS_FALLBACK_URL: 'http://tts.test' });
    expect(f.createFallbackTTS(24000)!.model).toBe('pocket-tts');
    expect((await load()).tts.fallback).toMatchObject({ voice: 'george', firstAudioTimeoutMs: 10000 });
    expect((await factory({ TTS_FALLBACK_PROVIDER: 'http' })).createFallbackTTS.bind(null, 24000)).toThrow('TTS_FALLBACK_URL');
    expect((await factory({ TTS_FALLBACK_PROVIDER: 'x' })).createFallbackTTS.bind(null, 24000)).toThrow('Unknown TTS_FALLBACK_PROVIDER: x');
  });

  it('rejects unknown providers', async () => {
    const f = await factory({ TTS_PROVIDER: 'x', STT_PROVIDER: 'y', STT_MODE: 'stream' });
    expect(() => f.createTTS()).toThrow('Unknown TTS_PROVIDER: x');
    expect(() => f.createSTT()).toThrow('Unknown STT_PROVIDER: y');
    expect(() => f.createStreamingSTT()).toThrow('Unknown STT_STREAM_MODEL');
  });
});

describe('persona', () => {
  it('names what can be looked up, and places notes before the closing reminder', async () => {
    env();
    const p = await import('../src/persona.ts');
    const system = (tools: string[]) => p.systemPrompt('G', 'P', tools.length ? 'how to use tools' : undefined, new Date('2026-12-24T20:00:00Z'), tools);
    expect(system([])).toContain('No tools are available');
    expect(system(['weather', 'mystery'])).toContain('current weather and forecasts, mystery. Nothing else can be looked up (no news, web search, sports scores, stock prices)');
    expect(system(['web_search'])).toContain('Web search covers anything public');
    expect(system(['news'])).toContain('how to use tools');
    expect(system([])).toContain('Today is Thursday, December 24, 2026');
    const noted = p.withNotes(system([]), 'NOTES');
    expect(noted.indexOf('NOTES')).toBeLessThan(noted.indexOf('(Reminder:'));
    expect(p.withNotes('plain', 'NOTES')).toBe('plain\n\nNOTES');
    expect(p.presenceNote(2, false)).toContain('two people');
    expect(p.presenceNote(1, true)).toBe('');
    expect(await p.loadToolsPrompt()).not.toBe('');
  });
});

describe('outbound HTTP', () => {
  async function http() {
    const dispatchers: unknown[] = [];
    const agents: unknown[] = [];
    env();
    vi.doMock('undici', () => ({
      Agent: class {
        constructor(o: unknown) {
          agents.push(o);
        }
      },
      setGlobalDispatcher: (a: unknown) => dispatchers.push(a),
    }));
    return { ...(await import('../src/http.ts')), dispatchers, agents };
  }

  it('sets a keep-alive pool only when asked', async () => {
    const h = await http();
    h.configureHttp({ keepAliveMs: 0, connections: 0, prewarmOrigins: [] });
    expect(h.dispatchers).toHaveLength(0);
    h.configureHttp({ keepAliveMs: 1000, connections: 0, prewarmOrigins: [] });
    expect(h.agents).toEqual([{ keepAliveTimeout: 1000, keepAliveMaxTimeout: 1000, connections: null }]);
  });

  it('prewarms each origin once per half keep-alive, ignoring failures', async () => {
    const h = await http();
    const got: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      got.push(`${init.method} ${url}`);
      if (url.includes('down')) throw new Error('down');
      return new Response('x');
    });
    h.configureHttp({ keepAliveMs: 60_000, connections: 2, prewarmOrigins: ['https://up.test', 'https://down.test'] });
    h.prewarm();
    h.prewarm();
    expect(got).toEqual(['HEAD https://up.test', 'HEAD https://down.test']);
  });
});
