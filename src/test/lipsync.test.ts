import { describe, expect, it } from 'vitest';
import type { Viseme } from '../../shared/protocol';
import { wordsToVisemes } from '../../server/src/engines/visemes';
import { beats, prosodyAt } from '../prosody';
import { closureShift, DEFAULT_LIPSYNC, Envelope, lipChannels, lipSyncOptions, lipWeights, rigOf } from '../lipsync';
import { GENERIC, OWYN, OWYN_1, OWYN_2, OWYN_3 } from '../lipprofile';
import { MouthDriver, SEAL_JAW, TUCK_JAW } from '../mouth';

const NO_AHEAD = { ...DEFAULT_LIPSYNC, anticipationMs: 0, variation: 0 };
const ch = (track: Viseme[], t: number, env?: Envelope) => lipChannels(track, t, NO_AHEAD, env);
const v = (t: number, viseme: string, weight = 1): Viseme => ({ t, viseme: `viseme_${viseme}`, weight });

/** envelope from a loudness function of time (0..1) */
function envFrom(f: (t: number) => number, dur: number): Envelope {
  const e = new Envelope(1000);
  const s = new Float32Array(Math.round(dur * 1000));
  for (let i = 0; i < s.length; i++) s[i] = f(i / 1000) * 0.3 * (i % 2 ? 1 : -1);
  e.add(s);
  return e;
}

describe('coarticulation', () => {
  const track = [v(0, 'aa'), v(0.2, 'DD', 0.8), v(0.26, 'aa'), v(0.5, 'sil', 0)];
  it('reaches a vowel in its middle and rests in silence', () => {
    expect(ch(track, 0.1)!.jaw).toBeGreaterThan(0.45);
    expect(lipWeights(track, 0.8, NO_AHEAD)).toEqual({});
  });
  it('blends a short consonant with the vowels around it instead of popping', () => {
    const c = ch(track, 0.23)!;
    expect(c.tongue.tip).toBeGreaterThan(0.8);
    // the lips are still the vowel's
    expect(c.lips.lower).toBeGreaterThan(0.25);
    expect(c.jaw).toBeGreaterThan(0.2);
    expect(c.jaw).toBeLessThan(ch(track, 0.1)!.jaw);
  });
  it('is continuous (no jumps between frames)', () => {
    let prev = lipWeights(track, 0, NO_AHEAD);
    for (let t = 0; t < 0.7; t += 1 / 120) {
      const w = lipWeights(track, t, NO_AHEAD);
      for (const k of new Set([...Object.keys(w), ...Object.keys(prev)])) expect(Math.abs((w[k] ?? 0) - (prev[k] ?? 0))).toBeLessThan(0.25);
      prev = w;
    }
  });
  it('anticipates: the shape arrives anticipationMs early', () => {
    const t2 = [v(0, 'sil', 0), v(0.3, 'aa'), v(0.6, 'sil', 0)];
    const half = (o: typeof DEFAULT_LIPSYNC) => {
      for (let t = 0; t < 0.6; t += 0.001) if ((lipChannels(t2, t, o)?.jaw ?? 0) >= 0.25) return t;
      return NaN;
    };
    expect(half(NO_AHEAD) - half({ ...NO_AHEAD, anticipationMs: 60 })).toBeCloseTo(0.06, 2);
  });
  it('rounds ahead of a rounded vowel, before the jaw gets there', () => {
    const t2 = [v(0, 'DD'), v(0.3, 'U'), v(0.45, 'sil', 0)];
    expect(ch(t2, 0.2)!.lips.pucker).toBeGreaterThan(0.2);
  });
  it('opens unstressed and reduced syllables less than stressed ones', () => {
    const said = (stress: number, weight: number) => ch([{ t: 0, viseme: 'viseme_aa', weight, phoneme: 'AA', stress }, v(0.3, 'sil', 0)], 0.15)!.jaw;
    expect(said(1, 1) / said(0, 0.45)).toBeGreaterThan(1.4);
    expect(said(2, 1)).toBeLessThan(said(1, 1));
  });
});

describe('bilabial closure', () => {
  const track = [v(0, 'aa'), v(0.2, 'PP'), v(0.26, 'aa'), v(0.5, 'sil', 0)];
  it('closes the lips fully mid-closure and gives way with the jaw, even when short', () => {
    const w = lipWeights(track, 0.23, NO_AHEAD);
    expect(w.viseme_PP).toBeGreaterThan(0.9);
    expect(w.mouthLowerDownLeft ?? 0).toBeLessThan(0.05);
    expect(w.jawOpen ?? 0).toBeLessThan(0.08);
  });
  it('seals over the jaw on a head with lip keys', () => {
    const w = lipWeights(track, 0.23, { ...NO_AHEAD, rig: 'lipkeys' });
    expect(w.lipClosed).toBeGreaterThan(0.9);
    expect(w.lipSeal).toBeCloseTo(w.jawOpen! / SEAL_JAW, 1);
    expect(rigOf((k) => ['lipClosed', 'lipTuck', 'lipRound'].includes(k))).toBe('lipkeys');
    expect(rigOf((k) => k === 'jawOpen')).toBe('arkit');
  });
  it('moves the closure onto the audio dip when the alignment is off', () => {
    // loud vowels with a quiet gap at 0.27-0.31 (the real closure), 50 ms after the aligned PP
    const env = envFrom((t) => (t > 0.27 && t < 0.31 ? 0.01 : 1), 0.6);
    expect(closureShift(env, 0.2, 0.26)).toBeCloseTo(0.06, 1);
    expect(lipWeights(track, 0.29, NO_AHEAD, env).viseme_PP).toBeGreaterThan(0.9);
  });
});

describe('f/v and ch/sh', () => {
  const p = (t: number, viseme: string, phoneme: string): Viseme => ({ t, viseme: `viseme_${viseme}`, weight: 1, phoneme });
  const rig = { ...NO_AHEAD, rig: 'lipkeys' as const };
  const quiet = envFrom((t) => (t > 0.2 && t < 0.4 ? 0.01 : 1), 0.8);
  it('tucks at the jaw the key is made for, between open vowels and when quiet', () => {
    const track = [p(0, 'aa', 'AA'), p(0.25, 'FF', 'V'), p(0.33, 'aa', 'AA'), p(0.6, 'sil', '')];
    for (const env of [undefined, quiet]) {
      const w = lipWeights(track, 0.29, rig, env);
      expect(w.lipTuck).toBeGreaterThan(0.95);
      expect(w.jawOpen).toBeCloseTo(TUCK_JAW, 2);
    }
  });
  it('holds even a very short f/v long enough to be seen', () => {
    const track = [p(0, 'aa', 'AA'), p(0.25, 'FF', 'V'), p(0.28, 'aa', 'AA'), p(0.6, 'sil', '')];
    for (const t of [0.23, 0.265, 0.3]) expect(ch(track, t)!.lips.tuck).toBeGreaterThan(0.95);
  });
  it('flares ch/sh over closed teeth without rounding, through the silent start of the sound', () => {
    const track = [p(0, 'aa', 'AA'), p(0.25, 'CH', 'CH'), p(0.37, 'aa', 'AA'), p(0.6, 'sil', '')];
    const c = ch(track, 0.31, quiet)!;
    expect(c.lips.flare).toBeGreaterThan(0.65);
    expect(c.lips.round + c.lips.pucker).toBe(0);
    expect(c.jaw).toBeLessThan(0.08);
  });
});

describe("Owyn's profile", () => {
  const rig = { ...NO_AHEAD, ...OWYN.options, profile: OWYN, rig: 'lipkeys' as const };
  it('has every sound, and keeps the rules a front view cannot measure', () => {
    expect(Object.keys(OWYN.shapes).sort()).toEqual(Object.keys(GENERIC.shapes).sort());
    // only the upper lip comes down a little on them, and ch/sh flare a touch less over teeth a millimetre apart
    for (const p of ['F', 'V', 'CH', 'JH', 'SH', 'ZH']) {
      const { drop = 0, flare, ...lips } = OWYN.shapes[p]!.lips!;
      expect(drop).toBeLessThanOrEqual(0.18);
      if (flare) expect(flare).toBeGreaterThanOrEqual(0.9);
      expect(OWYN.shapes[p]!.jaw).toBeLessThanOrEqual(0.24);
      expect({ ...OWYN.shapes[p], jaw: 0, lips: { ...lips, ...(flare && { flare: 1 }) } }).toEqual({ ...GENERIC.shapes[p], jaw: 0 });
      expect(OWYN_2.shapes[p]).toEqual(GENERIC.shapes[p]);
    }
    // how open the jaw stays behind p/b/m is his
    for (const p of ['P', 'B', 'M']) expect(OWYN.shapes[p]!.lips).toEqual(GENERIC.shapes[p]!.lips);
    // the tongue passes between the teeth on TH
    for (const p of ['TH', 'DH']) expect(OWYN.shapes[p]!.jaw).toBeGreaterThanOrEqual(0.15);
  });
  it('rounds and opens less than the generic mouth, and still shuts on p/b/m', () => {
    const say = (phoneme: string, viseme: string, o: typeof DEFAULT_LIPSYNC) => lipChannels([{ t: 0, viseme: `viseme_${viseme}`, weight: 1, phoneme, stress: 1 }, v(0.3, 'sil', 0)], 0.12, o)!;
    const generic = { ...rig, profile: GENERIC };
    expect(say('OW', 'O', rig).lips.round).toBeLessThan(say('OW', 'O', generic).lips.round);
    expect(say('AE', 'aa', rig).jaw).toBeLessThan(say('AE', 'aa', generic).jaw);
    expect(lipWeights([v(0, 'aa'), v(0.2, 'PP'), v(0.26, 'aa'), v(0.5, 'sil', 0)], 0.23, rig).lipClosed).toBeGreaterThan(0.9);
  });
});

describe('the arched lips of a head with lipDrop, lipArch and lipCover', () => {
  const oh = [{ t: 0, viseme: 'viseme_O', weight: 1, phoneme: 'OW', stress: 1 }, v(0.4, 'sil', 0)];
  const o = { ...NO_AHEAD, ...OWYN.options, profile: OWYN };
  it('arch and lower on a rounded vowel', () => {
    const w = lipWeights(oh, 0.2, { ...o, rig: 'lipkeys2' });
    expect(w.lipArch).toBeGreaterThan(0.7);
    expect(w.lipDrop).toBeGreaterThan(0.1);
  });
  it('are gone while p/b/m shut the lips', () => {
    const w = lipWeights([{ ...oh[0]! }, { t: 0.2, viseme: 'viseme_PP', weight: 1, phoneme: 'P' }, { ...oh[0]!, t: 0.28 }, v(0.6, 'sil', 0)], 0.24, { ...o, rig: 'lipkeys2' });
    expect(w.lipClosed).toBeGreaterThan(0.9);
    expect(w.lipArch ?? 0).toBeLessThan(0.1);
    expect(w.lipDrop ?? 0).toBeLessThan(0.1);
  });
  it('leave a head without the keys on the fit made for it', () => {
    expect(rigOf((k) => ['lipClosed', 'lipTuck', 'lipRound', 'lipDrop', 'lipArch', 'lipCover'].includes(k))).toBe('lipkeys2');
    expect(lipWeights(oh, 0.2, { ...o, rig: 'lipkeys' })).toEqual(lipWeights(oh, 0.2, { ...o, profile: OWYN_2, rig: 'lipkeys' }));
  });
});

describe('corners and pauses', () => {
  const p = (t: number, viseme: string, phoneme?: string): Viseme => ({ t, viseme: `viseme_${viseme}`, weight: viseme === 'sil' ? 0 : 1, phoneme });
  const o = { ...NO_AHEAD, ...OWYN.options, profile: OWYN, rig: 'lipkeys2' as const };
  it('move the corners with the smile and frown keys, not while the lips are shut', () => {
    const table = { ...OWYN, shapes: { ...OWYN.shapes, AA: { jaw: 0.4, lips: { wide: 0.5, down: 0.5 } } } };
    const w = lipWeights([p(0, 'aa', 'AA'), p(0.4, 'sil')], 0.2, { ...o, profile: table });
    for (const k of ['mouthSmileRight', 'mouthFrownRight']) expect(w[k]).toBeGreaterThan(0.3);
    const shut = lipWeights([p(0, 'aa', 'AA'), p(0.2, 'PP', 'P'), p(0.3, 'aa', 'AA'), p(0.6, 'sil')], 0.25, { ...o, profile: table });
    expect(shut.mouthFrownRight ?? 0).toBeLessThan(0.05);
  });
  it('press the lips in a long pause, purse them in every third, and let go before the next word', () => {
    const track = [0, 2, 4, 6].flatMap((t) => [p(t, 'aa', 'AA'), p(t + 0.5, 'sil')]);
    const at = (t: number, profile = OWYN) => lipWeights(track, t, { ...o, profile });
    for (const t of [1.2, 3.2, 5.2]) expect(at(t).mouthPressLeft).toBeCloseTo(0.4, 1);
    expect(at(1.2).mouthShrugLower).toBeUndefined();
    expect(at(5.2).mouthShrugLower).toBeGreaterThan(0.6);
    expect(at(1.92).mouthPressLeft ?? 0).toBeLessThan(0.02);
    // the last pause may be the end of the turn: nothing until he goes on
    expect(at(7.2).mouthPressLeft).toBeUndefined();
    expect(at(1.2, OWYN_3).mouthPressLeft).toBeUndefined();
  });
  it('leave short breaks and long silences alone', () => {
    const track = [p(0, 'aa', 'AA'), p(0.5, 'sil'), p(1.1, 'aa', 'AA'), p(1.5, 'sil')];
    for (let t = 0.5; t < 1.1; t += 0.05) expect(lipWeights(track, t, o).mouthPressLeft).toBeUndefined();
    const long = [p(0, 'aa', 'AA'), p(0.5, 'sil'), p(5, 'aa', 'AA'), p(5.5, 'sil')];
    for (let t = 0.5; t < 5; t += 0.1) expect(lipWeights(long, t, o).mouthPressLeft).toBeUndefined();
  });
});

describe('flowing between sounds', () => {
  const p = (t: number, viseme: string, phoneme: string, stress?: number): Viseme => ({ t, viseme: `viseme_${viseme}`, weight: 1, phoneme, ...(stress === undefined ? {} : { stress }) });
  const of = (profile: typeof OWYN) => ({ ...NO_AHEAD, ...profile.options, profile, rig: 'lipkeys' as const });
  const curve = (track: Viseme[], profile: typeof OWYN, f: (c: ReturnType<typeof ch>) => number, from: number, to: number, env?: Envelope) => {
    const y: number[] = [];
    for (let t = from; t < to; t += 0.005) y.push(f(lipChannels(track, t, of(profile), env)));
    return y;
  };
  const jaw = (c: ReturnType<typeof ch>) => c?.jaw ?? 0;
  const syllables = [p(0, 'aa', 'AA', 1), p(0.12, 'DD', 'T'), p(0.18, 'aa', 'AA', 1), p(0.3, 'DD', 'T'), p(0.36, 'aa', 'AA', 1), p(0.5, 'sil', '')];
  it('spends less time parked than the plateaus did', () => {
    const parked = (profile: typeof OWYN) => {
      const y = curve(syllables, profile, jaw, 0.05, 0.42);
      return y.slice(1).filter((v, i) => Math.abs(v - y[i]!) < 0.001).length / y.length;
    };
    expect(parked(OWYN)).toBeLessThan(parked(OWYN_1) * 0.7);
  });
  it('keeps the jaw loose between syllables', () => {
    const y = curve(syllables, OWYN, jaw, 0.06, 0.4);
    expect(Math.min(...y)).toBeGreaterThan(Math.max(...y) * 0.4);
  });
  it('closes fully on even the shortest p/b/m, with the jaw still open behind the lips', () => {
    const c = lipChannels([p(0, 'aa', 'AA', 1), p(0.2, 'PP', 'P'), p(0.23, 'aa', 'AA', 1), p(0.5, 'sil', '')], 0.215, of(OWYN))!;
    expect(c.lips.closed).toBeGreaterThan(0.97);
    expect(c.jaw).toBeGreaterThan(0.1);
  });
  it('stays parted through a short pause, shuts in a long one and opens for the breath after it', () => {
    const say = (pause: number) => [p(0, 'aa', 'AA', 1), p(0.3, 'sil', ''), p(0.3 + pause, 'aa', 'AA', 1), p(0.7 + pause, 'sil', '')];
    const env = (pause: number) => envFrom((t) => (t < 0.3 || (t > 0.3 + pause && t < 0.7 + pause) ? 1 : 0), 1.2 + pause);
    expect(Math.min(...curve(say(0.3), OWYN, jaw, 0.3, 0.6, env(0.3)))).toBeGreaterThan(0.05);
    expect(Math.min(...curve(say(0.3), OWYN_1, jaw, 0.3, 0.6, env(0.3)))).toBeLessThan(0.01);
    const long = (t: number) => jaw(lipChannels(say(1.5), t, of(OWYN), env(1.5)));
    expect(long(1)).toBeLessThan(0.01);
    expect(long(1.65)).toBeGreaterThan(0.05);
  });
  it('shuts when he is done, and does not breathe in before a hum', () => {
    expect(jaw(lipChannels([p(0, 'aa', 'AA', 1), p(0.3, 'sil', '')], 0.5, of(OWYN)))).toBeLessThan(0.01);
    expect(jaw(lipChannels([p(0.4, 'PP', 'M'), p(0.9, 'sil', '')], 0.2, of(OWYN)))).toBeLessThan(0.01);
  });
});

describe('envelope', () => {
  it('keeps the mouth shut where the audio is silent, whatever the track says', () => {
    const env = envFrom((t) => (t < 0.3 ? 1 : 0), 1);
    const track = [v(0, 'aa'), v(0.9, 'sil', 0)];
    expect(ch(track, 0.15, env)!.jaw).toBeGreaterThan(0.45);
    expect(ch(track, 0.6, env)?.jaw ?? 0).toBeLessThan(0.05);
  });
  it('scales the jaw with loudness but keeps the lip shape', () => {
    const track = [v(0, 'O'), v(0.9, 'sil', 0)];
    const at = (level: number) => ch(track, 0.5, envFrom((t) => (t < 0.1 ? 1 : level), 1))!;
    expect(at(0.3).jaw).toBeLessThan(at(1).jaw * 0.85);
    expect(at(0.3).lips.round).toBeGreaterThan(at(1).lips.round * 0.8);
  });
});

describe('offline timeline of a known sentence', () => {
  // ElevenLabs-like word timings for "Maybe we should talk about it."
  const words = [
    { word: 'Maybe', start: 0.05, end: 0.36 },
    { word: 'we', start: 0.38, end: 0.5 },
    { word: 'should', start: 0.52, end: 0.72 },
    { word: 'talk', start: 0.74, end: 1.0 },
    { word: 'about', start: 1.02, end: 1.3 },
    { word: 'it', start: 1.32, end: 1.45, pause: true },
  ];
  const track = wordsToVisemes(words);
  const frames = Array.from({ length: 34 }, (_, i) => i * 0.05).map((t) => {
    const c = ch(track, t);
    if (!c) return `${t.toFixed(2)} -`;
    const top = Object.entries(c.lips).sort((a, b) => b[1] - a[1])[0]!;
    return `${t.toFixed(2)} jaw ${c.jaw.toFixed(2)} ${top[0]} ${top[1].toFixed(2)}`;
  });
  it('renders a stable timeline', () => {
    expect(track.map((x) => x.viseme.slice(7)).join(' ')).toBe('PP E I PP I U I CH U DD DD O kk aa PP aa U DD I DD sil');
    expect(frames).toMatchSnapshot();
  });
  it('closes the lips for each bilabial (m, b, b)', () => {
    for (const x of track.filter((y) => y.viseme === 'viseme_PP')) {
      const end = track[track.indexOf(x) + 1]!.t;
      expect(ch(track, (x.t + end) / 2)!.lips.closed).toBeGreaterThan(0.85);
    }
  });
});

describe('mouth driver', () => {
  it('keeps a smile through speech and drops what fights the lips', () => {
    const d = new MouthDriver();
    d.setTarget({ jawOpen: 0.5 }, 18);
    for (let i = 0; i < 30; i++) d.step(1 / 60);
    expect(d.current.jawOpen).toBeCloseTo(0.5, 2);
    const all: Record<string, number> = { mouthSmileLeft: 0.3, mouthPressLeft: 0.3 };
    d.combine(all);
    expect(all.mouthSmileLeft).toBeCloseTo(0.3);
    expect(all.mouthPressLeft).toBeLessThan(0.05);
  });
  it('eases the lips into a movement in a flowing profile, at the same pace', () => {
    const run = (flowing: boolean) => {
      const d = new MouthDriver();
      d.setTarget({ lipRound: 1 }, 18, flowing);
      return Array.from({ length: 30 }, () => (d.step(1 / 240), d.current.lipRound!));
    };
    const [plain, flowing] = [run(false), run(true)];
    expect(flowing[0]).toBeLessThan(plain[0]! / 2);
    expect(flowing.at(-1)).toBeGreaterThan(0.99);
  });
  it('limits how fast the jaw moves', () => {
    const d = new MouthDriver();
    d.setTarget({ jawOpen: 1 }, 18);
    let prev = 0;
    for (let i = 0; i < 30; i++) {
      d.step(1 / 60);
      expect(d.current.jawOpen! - prev).toBeLessThanOrEqual(8 / 60 + 1e-6);
      prev = d.current.jawOpen!;
    }
  });
});

describe('knobs', () => {
  it('reads knobs from the server config, URL params winning', () => {
    const o = lipSyncOptions({ lipAnticipationMs: 70, lipJaw: 0.8 }, new URLSearchParams('lipAhead=20&lipEnv=0'));
    expect(o.anticipationMs).toBe(20);
    expect(o.jaw).toBe(0.8);
    expect(o.envelope).toBe(0);
    expect(o.smoothMs).toBe(DEFAULT_LIPSYNC.smoothMs);
  });
  it('speaks like Owyn unless the server or the URL asks for the generic table', () => {
    const o = lipSyncOptions({}, null);
    expect(o.profile).toBe(OWYN);
    expect(o.releaseMs).toBe(OWYN.options!.releaseMs);
    const g = lipSyncOptions({ lipProfile: 'owyn' }, new URLSearchParams('lipProfile=generic'));
    expect(g.profile).toBe(GENERIC);
    expect(g.releaseMs).toBe(DEFAULT_LIPSYNC.releaseMs);
    expect(lipSyncOptions({ lipProfile: 'nobody', lipReleaseMs: 90 }, null)).toMatchObject({ profile: OWYN, releaseMs: 90 });
  });
});

describe('prosody', () => {
  const track = wordsToVisemes(['the', 'really', 'big', 'purple', 'dog', 'jumped', 'over', 'it'].map((word, i) => ({ word, start: i * 0.35, end: i * 0.35 + 0.3 })));
  it('emphasises some stressed syllables of content words, not every one', () => {
    const b = beats(track);
    const stressed = track.filter((x) => x.stress === 1);
    expect(b.length).toBeGreaterThan(1);
    expect(b.length).toBeLessThan(stressed.length);
    expect(b.filter((x) => x.nod).length).toBeLessThan(b.length);
    for (let i = 1; i < b.length; i++) expect(b[i]!.t - b[i - 1]!.t).toBeGreaterThanOrEqual(0.7);
    // nothing on the function word at the start
    expect(b[0]!.t).toBeGreaterThanOrEqual(0.35);
  });
  it('pulses smoothly around the beat', () => {
    const [b] = beats(track);
    expect(prosodyAt(track, b!.t + 0.05).brow).toBeCloseTo(1, 1);
    expect(prosodyAt(track, b!.t - 0.3).brow).toBe(0);
  });
});
