// Player timing with a fake Web Audio clock: gapless scheduling, the jitter lead, re-anchoring after an underrun,
// the audible clock lip-sync uses (output latency compensation), and the filler hand-off.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_DELAY, SpeechPlayer, wordGap } from '../player';
import type { Viseme } from '../../shared/protocol';

type Started = { at: number; duration: number; stoppedAt?: number };

class FakeParam {
  value = 1;
  events: [string, number, number][] = [];
  setValueAtTime(v: number, t: number) {
    this.events.push(['set', v, t]);
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.events.push(['ramp', v, t]);
  }
}
const node = () => ({ connect: <T>(n: T) => n, disconnect() {} });

class FakeCtx {
  static last: FakeCtx;
  currentTime = 10;
  outputLatency = 0.04;
  baseLatency = 0.01;
  sampleRate = 48000;
  destination = node();
  started: Started[] = [];
  gains: FakeParam[] = [];
  constructor() {
    FakeCtx.last = this;
  }
  resume() {
    return Promise.resolve();
  }
  createAnalyser() {
    return { ...node(), fftSize: 0, getFloatTimeDomainData: (a: Float32Array) => a.fill(0) };
  }
  createGain() {
    const g = { ...node(), gain: new FakeParam() };
    this.gains.push(g.gain);
    return g;
  }
  createBuffer(_ch: number, length: number, sampleRate: number) {
    const data = new Float32Array(length);
    return { duration: length / sampleRate, sampleRate, length, getChannelData: () => data };
  }
  createBufferSource() {
    const ctx = this;
    let rec: Started | null = null;
    return {
      ...node(),
      buffer: null as null | { duration: number },
      onended: null as null | (() => void),
      start(at: number) {
        rec = { at, duration: this.buffer!.duration };
        ctx.started.push(rec);
      },
      stop(at?: number) {
        if (rec) rec.stoppedAt = at ?? ctx.currentTime;
      },
    };
  }
}

const pcm = (ms: number, rate = 24000, amp = 0.3) => Int16Array.from({ length: (rate * ms) / 1000 }, (_, i) => Math.round(Math.sin(i / 4) * amp * 32767)).buffer;
const fillerBuf = (seconds: number) => {
  const data = new Float32Array(Math.round(seconds * 24000)).fill(0.2);
  return { duration: seconds, sampleRate: 24000, length: data.length, numberOfChannels: 1, getChannelData: () => data } as unknown as AudioBuffer;
};

let player: SpeechPlayer;
let ctx: FakeCtx;
beforeEach(() => {
  (globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeCtx;
  player = new SpeechPlayer();
  player.unlock();
  ctx = FakeCtx.last;
  ctx.started = []; // the warm-up click unlock() plays
});
afterEach(() => {
  delete (globalThis as unknown as { AudioContext?: unknown }).AudioContext;
});

describe('SpeechPlayer scheduling', () => {
  it('starts after the lead and schedules chunks back to back', () => {
    player.lead = 0.08;
    player.begin(24000);
    player.addAudio(pcm(100));
    ctx.currentTime += 0.03; // the next chunk arrives a little later: still gapless
    player.addAudio(pcm(200));
    player.addAudio(pcm(50));
    const at = ctx.started.map((s) => s.at);
    expect(at[0]).toBeCloseTo(10.08, 6);
    expect(at[1]).toBeCloseTo(10.18, 6);
    expect(at[2]).toBeCloseTo(10.38, 6);
    expect(player.firstSampleDelayMs).toBe(80);
    expect(player.playing).toBe(true);
  });

  it('re-anchors after an underrun (20 ms ahead), shifting the viseme clock with it', () => {
    player.lead = 0.05;
    player.begin(24000);
    player.addVisemes([{ t: 0.15, viseme: 'viseme_aa', weight: 1 }]);
    player.addAudio(pcm(100)); // plays 10.05..10.15
    ctx.currentTime = 10.4; // network stall: next chunk arrives 250 ms late
    player.addAudio(pcm(100));
    expect(ctx.started[1]!.at).toBeCloseTo(10.42, 6);
    // the turn clock moved by the gap, so t = 0.1 (the second chunk's first sample) is heard at 10.42 + latency
    ctx.currentTime = 10.42 + 0.05; // audible = currentTime - (output + base latency)
    expect(player.debugInfo().t).toBeCloseTo(0.1, 6);
  });

  it('drops frames of an interrupted turn until the next begin()', () => {
    player.begin(24000);
    player.addAudio(pcm(100));
    player.stop();
    expect(ctx.started[0]!.stoppedAt).toBeDefined();
    player.addAudio(pcm(100));
    expect(ctx.started.length).toBe(1);
    expect(player.playing).toBe(false);
  });
});

describe('SpeechPlayer audible clock', () => {
  it('goes evenly between frames, whatever steps the audio clock takes, and follows a jump', () => {
    new SpeechPlayer().tick(0.016); // no sound yet: nothing to follow
    Object.assign(ctx, { state: 'running' });
    const at: number[] = [];
    for (let i = 1; i < 120; i++) {
      ctx.currentTime = 10 + Math.floor((i / 60) / 0.023) * 0.023; // a buffer at a time
      player.tick(1 / 60);
      at.push(player.audibleTime());
    }
    const steps = at.slice(1).map((t, i) => t - at[i]!);
    expect(Math.max(...steps) - Math.min(...steps)).toBeLessThan(0.004);
    expect(Math.abs(at.at(-1)! - (ctx.currentTime - 0.05))).toBeLessThan(0.02);
    ctx.currentTime += 1;
    player.tick(1 / 60);
    expect(player.audibleTime()).toBeCloseTo(ctx.currentTime - 0.05);
    Object.assign(ctx, { state: 'suspended' });
    player.tick(1);
    expect(player.audibleTime()).toBeCloseTo(ctx.currentTime - 0.05);
  });

  it('subtracts output + base latency and the configured extra', () => {
    player.lip = { ...player.lip, latencyMs: 30 };
    expect(player.audibleTime()).toBeCloseTo(10 - 0.04 - 0.01 - 0.03, 6);
  });

  it('drives the mouth from what is heard, not what is rendered', () => {
    player.lead = 0;
    player.lip = { ...player.lip, latencyMs: 0 };
    player.begin(24000);
    const track: Viseme[] = [{ t: 0, viseme: 'viseme_aa', weight: 1 }, { t: 0.5, viseme: 'sil', weight: 0 }];
    player.addVisemes(track);
    player.addAudio(pcm(1000));
    // rendered at 10.0 but heard 50 ms later: right now nothing is audible yet
    expect(player.debugInfo().source).toBe('none');
    ctx.currentTime = 10.25;
    const d = player.debugInfo();
    expect(d.source).toBe('reply');
    expect(d.t).toBeCloseTo(0.2, 6);
    expect(player.weights().jawOpen ?? 0).toBeGreaterThan(0);
  });
});

describe('SpeechPlayer filler hand-off', () => {
  it('lets a filler that ends within MAX_DELAY finish, then starts the reply after a short gap', () => {
    player.lead = 0.08;
    player.playFiller(fillerBuf(1.5), []); // 10.02 .. 11.52
    ctx.currentTime = 11.4; // reply would start at 11.48; the filler ends 40 ms later
    player.begin(24000);
    player.addAudio(pcm(100));
    expect(ctx.started.at(-1)!.at).toBeCloseTo(11.54, 6);
    expect(ctx.started[0]!.stoppedAt).toBeUndefined();
  });

  it('cuts a longer filler at its next word gap, never holding the reply more than MAX_DELAY', () => {
    player.lead = 0.08;
    const buf = fillerBuf(1.5);
    buf.getChannelData(0).fill(0, Math.round(0.6 * 24000), Math.round(0.7 * 24000)); // a word gap at 0.6-0.7 s
    player.playFiller(buf, []); // 10.02 .. 11.52
    ctx.currentTime = 10.5;
    player.begin(24000);
    player.addAudio(pcm(100));
    const stop = ctx.started[0]!.stoppedAt!;
    expect(stop).toBeGreaterThan(10.6); // at the gap: 10.02 + 0.6 = 10.62, plus the 20 ms fade
    expect(stop).toBeLessThan(10.7);
    const reply = ctx.started.at(-1)!.at;
    expect(reply - (10.5 + 0.08)).toBeLessThanOrEqual(MAX_DELAY + 1e-9);
    expect(reply).toBeGreaterThan(stop - 0.011);
  });

  it('fades a filler out at once when there is no word gap in time', () => {
    player.lead = 0.08;
    player.playFiller(fillerBuf(5), []); // 10.02 .. 15.02
    ctx.currentTime = 10.5;
    player.begin(24000);
    player.addAudio(pcm(100));
    const fade = ctx.gains.at(-1)!.events;
    expect(fade).toEqual([['set', 1, 10.5], ['ramp', 0, 10.56]]);
    expect(ctx.started[0]!.stoppedAt).toBeCloseTo(10.57, 6);
    expect(ctx.started.at(-1)!.at).toBeCloseTo(10.58, 6); // max(lead 10.58, fade end + gap 10.58)
  });

  it('finds word gaps in an envelope', () => {
    const v = [0.2, 0.2, 0.2, 0.005, 0.2];
    expect(wordGap(v, 0, 0.05)).toBeCloseTo(0.03, 6);
    expect(wordGap(v, 0, 0.02)).toBe(null);
    expect(wordGap([0.2, 0.2], 0, 1)).toBe(null);
  });

  it('reports the filler as playing on the audible clock (from its first decoded sample)', () => {
    player.playFiller(fillerBuf(1), []);
    expect(player.fillerPlaying).toBe(true);
    ctx.currentTime = 10.3;
    const d = player.debugInfo();
    expect(d.source).toBe('filler');
    expect(d.t).toBeCloseTo(10.3 - 0.05 - 10.02, 6);
    ctx.currentTime = 11.1;
    expect(player.fillerPlaying).toBe(false);
  });
});

describe('SpeechPlayer edges', () => {
  it('makes a shutter sound at the set volume once audio is unlocked', () => {
    new SpeechPlayer().shutter();
    const data = new Float32Array(100_000);
    const create = vi.spyOn(ctx, 'createBuffer').mockReturnValue({ duration: 1, sampleRate: 48000, length: data.length, getChannelData: () => data });
    player.setVolume(0);
    player.shutter();
    expect(data.every((v) => v === 0)).toBe(true);
    player.setVolume(1);
    player.shutter();
    expect(create).toHaveBeenCalledTimes(2);
    expect(data.some((v) => v !== 0)).toBe(true);
  });

  const track: Viseme[] = [{ t: 0, viseme: 'viseme_aa', weight: 1, stress: 1 }, { t: 1, viseme: 'sil', weight: 0 }];

  it('is silent before unlock()', () => {
    const p = new SpeechPlayer();
    p.setVolume(0.5);
    p.addAudio(pcm(10));
    p.playFiller(fillerBuf(1), []);
    p.stop();
    expect(p.context).toBeNull();
    expect(p.playing).toBe(false);
    expect(p.fillerPlaying).toBe(false);
    expect(p.weights()).toEqual({});
    expect(p.prosody()).toEqual({ brow: 0, nod: 0, lift: 0 });
    expect(p.debugInfo()).toEqual({ t: 0, env: null, outputLatencyMs: 0, baseLatencyMs: 0, source: 'none' });
    p.setVolume(0.3);
    p.unlock();
    expect(FakeCtx.last.gains[0]!.value).toBe(0.3);
  });

  it('clamps the volume and reuses the context on a second unlock', () => {
    player.unlock();
    expect(FakeCtx.last).toBe(ctx);
    player.setVolume(2);
    expect(ctx.gains[0]!.value).toBe(1);
    player.setVolume(-1);
    expect(ctx.gains[0]!.value).toBe(0);
  });

  it('sorts late visemes and ignores them, and empty audio, outside a turn', () => {
    player.addVisemes(track);
    player.begin(24000);
    player.addVisemes([]);
    player.addAudio(new ArrayBuffer(1));
    expect(ctx.started).toHaveLength(0);
    player.addVisemes([track[1]!]);
    player.addVisemes([track[0]!]);
    player.addAudio(pcm(1500));
    ctx.currentTime += 0.3;
    expect(player.weights().jawOpen).toBeGreaterThan(0);
    expect(player.prosody().brow).toBeGreaterThan(0);
  });

  it('opens the jaw from loudness when there are no visemes', () => {
    player.begin(24000);
    player.addAudio(pcm(500));
    ctx.currentTime += 0.2;
    expect(player.weights()).toEqual({ jawOpen: 0, mouthFunnel: 0 });
    (player as unknown as { analyser: { getFloatTimeDomainData(a: Float32Array): void } }).analyser.getFloatTimeDomainData = (a) => a.fill(0.5);
    expect(player.weights()).toEqual({ jawOpen: 0.45, mouthFunnel: 0.15 });
  });

  it('drives the mouth, brows and debug view from a filler', () => {
    player.playFiller(fillerBuf(1), track);
    ctx.currentTime += 0.3;
    expect(player.weights().jawOpen).toBeGreaterThan(0);
    expect(player.prosody().brow).toBeGreaterThan(0);
    expect(player.debugInfo()).toMatchObject({ source: 'filler', outputLatencyMs: 40, baseLatencyMs: 10 });
    ctx.currentTime += 5;
    expect(player.weights()).toEqual({});
    expect(player.prosody()).toEqual({ brow: 0, nod: 0, lift: 0 });
    player.lip = { ...player.lip, prosody: 0 };
    expect(player.prosody()).toEqual({ brow: 0, nod: 0, lift: 0 });
  });

  it('forgets a chunk and a filler once they have ended, and tolerates sources that cannot stop', () => {
    const made: any[] = [];
    const create = ctx.createBufferSource.bind(ctx);
    ctx.createBufferSource = () => {
      const s = create();
      made.push(s);
      return s;
    };
    player.begin(24000);
    player.addAudio(pcm(50));
    player.playFiller(fillerBuf(1), []);
    made[0].onended();
    made[1].onended();
    expect(player.fillerPlaying).toBe(false);
    made[0].onended();
    player.addAudio(pcm(50));
    player.playFiller(fillerBuf(1), []);
    const first = made.at(-1);
    player.playFiller(fillerBuf(1), []);
    first.onended(); // a replaced filler ending late doesn't forget the current one
    expect(player.fillerPlaying).toBe(true);
    for (const s of made)
      s.stop = () => {
        throw new Error('InvalidStateError');
      };
    player.begin(24000);
    player.addAudio(pcm(50)); // the hand-off cuts the filler even though stop() throws
    expect(() => player.stop()).not.toThrow();
    expect(player.playing).toBe(false);
  });

  it('copes with a browser that reports no latency', () => {
    ctx.outputLatency = 0;
    ctx.baseLatency = 0;
    expect(player.debugInfo()).toMatchObject({ outputLatencyMs: 0, baseLatencyMs: 0 });
  });
});
