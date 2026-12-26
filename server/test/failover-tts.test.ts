// The primary -> fallback voice switch, per turn, and its circuit breaker.
import { describe, expect, it } from 'vitest';
import { Breaker, FailoverTTS, type FailoverOptions } from '../src/engines/failover-tts.ts';
import type { SpeechChunk, SpeechStream, TTS } from '../src/engines/types.ts';

type Behaviour = 'ok' | 'error' | 'hang' | 'late_error' | 'stall';

function fake(model: string, mode: () => Behaviour, calls: string[] = []): TTS {
  return {
    model,
    sampleRate: 24000,
    async *speak(text, signal): AsyncIterable<SpeechChunk> {
      calls.push(`${model}:${text}`);
      const m = mode();
      if (m === 'error') throw new Error('boom');
      if (m === 'hang') await new Promise((_r, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      yield { audio: Buffer.alloc(480), visemes: [{ t: 0, viseme: 'viseme_aa', weight: 1 }] };
      if (m === 'late_error') throw new Error('boom');
      if (m === 'stall') await new Promise(() => {});
    },
  };
}

function setup(over: Partial<FailoverOptions> = {}) {
  const state = { primary: 'ok' as Behaviour, fallback: 'ok' as Behaviour, now: 0 };
  const calls: string[] = [];
  const failures: string[] = [];
  const breaker: boolean[] = [];
  const tts = new FailoverTTS(fake('eleven', () => state.primary, calls), fake('pocket', () => state.fallback, calls), {
    firstAudioTimeoutMs: 30,
    stallTimeoutMs: 30,
    fallbackTimeoutMs: 30,
    breaker: { failures: 2, cooldownMs: 1000 },
    now: () => state.now,
    onFailure: (e, r) => failures.push(`${e}:${r}`),
    onBreaker: (o) => breaker.push(o),
    ...over,
  });
  const reasons: string[] = [];
  const turn = (preferFallback = false) => tts.forTurn({ preferFallback, onFallback: (r) => reasons.push(r) });
  const say = async (t: TTS, text: string, signal = new AbortController().signal) => {
    const out: SpeechChunk[] = [];
    for await (const c of t.speak(text, signal)) out.push(c);
    return out;
  };
  return { state, calls, failures, breaker, reasons, tts, turn, say };
}

describe('FailoverTTS', () => {
  it('uses the primary while it works', async () => {
    const s = setup();
    const t = s.turn();
    expect(t.model).toBe('eleven');
    expect(await s.say(t, 'a')).toHaveLength(1);
    expect(s.calls).toEqual(['eleven:a']);
    expect(s.reasons).toEqual([]);
    expect(await s.say(s.tts, 'b')).toHaveLength(1);
  });

  it.each([
    ['error', 'error'],
    ['hang', 'timeout'],
  ] as const)('moves the turn to the fallback on %s and stays there', async (mode, reason) => {
    const s = setup();
    s.state.primary = mode;
    const t = s.turn();
    expect(await s.say(t, 'a')).toHaveLength(1);
    s.state.primary = 'ok';
    await s.say(t, 'b');
    expect(s.calls).toEqual(['eleven:a', 'pocket:a', 'pocket:b']);
    expect(s.reasons).toEqual([reason]);
    expect(s.failures).toEqual([`primary:${reason}`]);
    expect(t.model).toBe('pocket');
  });

  it.each(['late_error', 'stall'] as const)('does not repeat a sentence already partly heard (%s)', async (mode) => {
    const s = setup();
    s.state.primary = mode;
    const t = s.turn();
    expect(await s.say(t, 'a')).toHaveLength(1);
    await s.say(t, 'b');
    expect(s.calls).toEqual(['eleven:a', 'pocket:b']);
  });

  it('opens the breaker, then retries with one request after the cooldown', async () => {
    const s = setup();
    s.state.primary = 'error';
    await s.say(s.turn(), 'a');
    await s.say(s.turn(), 'b');
    expect(s.breaker).toEqual([true]);
    const c = s.turn();
    expect(c.model).toBe('pocket');
    await s.say(c, 'c');
    expect(s.calls.at(-1)).toBe('pocket:c');
    expect(s.reasons.at(-1)).toBe('breaker');
    s.state.now = 1500;
    await s.say(s.turn(), 'd'); // the retry fails: open again for another cooldown
    expect(s.calls.slice(-2)).toEqual(['eleven:d', 'pocket:d']);
    s.state.now = 1600;
    await s.say(s.turn(), 'e');
    expect(s.calls.at(-2)).toBe('pocket:d');
    s.state.now = 3000;
    s.state.primary = 'ok';
    await s.say(s.turn(), 'f');
    expect(s.calls.at(-1)).toBe('eleven:f');
    expect(s.breaker).toEqual([true, false]);
  });

  it('goes straight to the fallback past the soft cap', async () => {
    const s = setup();
    const t = s.turn(true);
    expect(t.model).toBe('pocket');
    await s.say(t, 'a');
    expect(s.calls).toEqual(['pocket:a']);
    expect(s.reasons).toEqual(['spend']);
  });

  it('stays silent, without failing the turn, when the fallback fails too', async () => {
    const s = setup();
    s.state.primary = 'error';
    s.state.fallback = 'hang';
    expect(await s.say(s.turn(), 'a')).toEqual([]);
    expect(s.failures).toEqual(['primary:error', 'fallback:timeout']);
  });

  it('counts nothing when the visitor interrupts', async () => {
    const s = setup({ firstAudioTimeoutMs: 1000, fallbackTimeoutMs: 1000 });
    for (const [primary, prefer] of [['hang', false], ['ok', true]] as const) {
      s.state.primary = primary;
      s.state.fallback = 'hang';
      const ctl = new AbortController();
      const done = s.say(s.turn(prefer), 'a', ctl.signal);
      setTimeout(() => ctl.abort(), 5);
      expect(await done).toEqual([]);
    }
    expect(s.failures).toEqual([]);
    expect(s.breaker).toEqual([]);
  });

  it('rejects a fallback with another sample rate, and delegates the rest to the primary', async () => {
    const a = fake('a', () => 'ok');
    let warmed = 0;
    const primary: TTS = { ...a, prewarm: () => void warmed++, voiceSettings: async () => ({ speed: 1 }) };
    const o = setup().tts.o;
    expect(() => new FailoverTTS(primary, { ...a, sampleRate: 16000 }, o)).toThrow('sample rate');
    const t = new FailoverTTS(primary, a, o);
    t.prewarm();
    expect(warmed).toBe(1);
    expect(await t.forTurn().voiceSettings!()).toEqual({ speed: 1 });
    expect(await new FailoverTTS(a, a, o).voiceSettings()).toBeNull();
  });

  it('releases the retry when a probe is abandoned', () => {
    let now = 0;
    const b = new Breaker({ failures: 1, cooldownMs: 10 }, () => now);
    b.failure();
    expect(b.acquire()).toBe(false);
    now = 10;
    expect(b.acquire()).toBe(true);
    expect(b.acquire()).toBe(false);
    b.release();
    expect(b.acquire()).toBe(true);
  });
});

describe('FailoverTTS streaming', () => {
  const stream = (behaviour: 'ok' | 'error' | 'late_error'): TTS => ({
    ...fake('eleven', () => 'ok'),
    openStream(): SpeechStream {
      let end!: () => void;
      const ended = new Promise<void>((r) => (end = r));
      return {
        push: () => {},
        end: () => end(),
        async *[Symbol.asyncIterator]() {
          if (behaviour === 'error') throw new Error('socket');
          yield { audio: Buffer.alloc(48000) };
          if (behaviour === 'late_error') {
            await new Promise((r) => setTimeout(r, 5));
            throw new Error('socket');
          }
          await ended;
        },
      };
    },
  });

  async function run(primary: TTS, preferFallback = false, pieces = ['one', 'two']) {
    const calls: string[] = [];
    const reasons: string[] = [];
    const tts = new FailoverTTS(primary, fake('pocket', () => 'ok', calls), setup().tts.o);
    const s = tts.forTurn({ preferFallback, onFallback: (r) => reasons.push(r) }).openStream!(new AbortController().signal);
    const out: SpeechChunk[] = [];
    const done = (async () => {
      for await (const c of s) out.push(c);
    })();
    s.push(pieces[0]!);
    await new Promise((r) => setTimeout(r, 20));
    s.push(pieces[1]!);
    s.end();
    await done;
    return { calls, reasons, out };
  }

  it('passes the primary stream through', async () => {
    const r = await run(stream('ok'));
    expect([r.calls, r.reasons, r.out.length]).toEqual([[], [], 1]);
  });

  it('speaks everything with the fallback when the stream fails before any audio', async () => {
    const r = await run(stream('error'));
    expect(r.calls).toEqual(['pocket:one', 'pocket:two']);
    expect(r.reasons).toEqual(['error']);
    expect(r.out.map((c) => c.visemes![0]!.t)).toEqual([0, 0.01]);
  });

  it('speaks only later pieces after a mid-stream failure, on the stream’s clock', async () => {
    const r = await run(stream('late_error'));
    expect(r.calls).toEqual(['pocket:two']);
    expect(r.out[1]!.visemes![0]!.t).toBe(1);
  });

  it('never opens the primary stream past the soft cap', async () => {
    const r = await run(stream('error'), true);
    expect([r.calls, r.reasons]).toEqual([['pocket:one', 'pocket:two'], ['spend']]);
  });
});
