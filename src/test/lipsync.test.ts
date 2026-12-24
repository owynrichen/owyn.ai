import { describe, expect, it } from 'vitest';
import type { Viseme } from '../../shared/protocol';
import { wordsToVisemes } from '../../server/src/engines/visemes';
import { beats, prosodyAt } from '../prosody';
import { closureShift, DEFAULT_LIPSYNC, Envelope, lipSyncOptions, lipWeights, visemesToArkit } from '../lipsync';

const NO_AHEAD = { ...DEFAULT_LIPSYNC, anticipationMs: 0 };
const v = (t: number, viseme: string, weight = 1): Viseme => ({ t, viseme: `viseme_${viseme}`, weight });

/** envelope from a loudness function of time (0..1) */
function envFrom(f: (t: number) => number, dur: number): Envelope {
  const e = new Envelope(1000);
  const s = new Float32Array(Math.round(dur * 1000));
  for (let i = 0; i < s.length; i++) s[i] = f(i / 1000) * 0.3 * (i % 2 ? 1 : -1);
  e.add(s);
  return e;
}

describe('lipWeights coarticulation', () => {
  const track = [v(0, 'aa'), v(0.2, 'DD', 0.8), v(0.26, 'aa'), v(0.5, 'sil', 0)];
  it('reaches a vowel fully in its middle and closes in silence', () => {
    expect(lipWeights(track, 0.1, NO_AHEAD).viseme_aa).toBeGreaterThan(0.85);
    expect(lipWeights(track, 0.8, NO_AHEAD)).toEqual({});
  });
  it('blends a short consonant with the vowels around it instead of popping', () => {
    const w = lipWeights(track, 0.23, NO_AHEAD);
    expect(w.viseme_DD).toBeGreaterThan(0.2);
    expect(w.viseme_DD).toBeLessThan(0.8);
    expect(w.viseme_aa).toBeGreaterThan(0.2);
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
    const t2 = [v(0, 'sil', 0), v(0.3, 'O'), v(0.6, 'sil', 0)];
    const half = (o: typeof DEFAULT_LIPSYNC) => {
      for (let t = 0; t < 0.6; t += 0.001) if ((lipWeights(t2, t, o).viseme_O ?? 0) >= 0.5) return t;
      return NaN;
    };
    expect(half(NO_AHEAD) - half({ ...DEFAULT_LIPSYNC, anticipationMs: 60 })).toBeCloseTo(0.06, 2);
  });
});

describe('bilabial closure', () => {
  const track = [v(0, 'aa'), v(0.2, 'PP'), v(0.26, 'aa'), v(0.5, 'sil', 0)];
  it('closes the lips fully mid-closure and suppresses the jaw and open shapes, even when short', () => {
    const w = lipWeights(track, 0.23, NO_AHEAD);
    expect(w.viseme_PP).toBeGreaterThan(0.9);
    expect(w.viseme_aa ?? 0).toBeLessThan(0.1);
    expect(w.jawOpen ?? 0).toBeLessThan(0.05);
  });
  it('moves the closure onto the audio dip when the alignment is off', () => {
    // loud vowels with a quiet gap at 0.27-0.31 (the real closure), 50 ms after the aligned PP
    const env = envFrom((t) => (t > 0.27 && t < 0.31 ? 0.01 : 1), 0.6);
    expect(closureShift(env, 0.2, 0.26)).toBeCloseTo(0.06, 1);
    const w = lipWeights(track, 0.29, NO_AHEAD, env);
    expect(w.viseme_PP).toBeGreaterThan(0.9);
  });
});

describe('envelope', () => {
  it('keeps the mouth shut where the audio is silent, whatever the track says', () => {
    const env = envFrom((t) => (t < 0.3 ? 1 : 0), 1);
    const track = [v(0, 'aa'), v(0.9, 'sil', 0)];
    expect(lipWeights(track, 0.15, NO_AHEAD, env).viseme_aa).toBeGreaterThan(0.6);
    expect(lipWeights(track, 0.6, NO_AHEAD, env).viseme_aa ?? 0).toBeLessThan(0.05);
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
    const w = lipWeights(track, t, NO_AHEAD);
    const top = Object.entries(w).filter(([k]) => k !== 'jawOpen').sort((a, b) => b[1] - a[1])[0];
    return `${t.toFixed(2)} ${top ? `${top[0].slice(7)} ${top[1].toFixed(2)}` : '-'}`;
  });
  it('renders a stable timeline', () => {
    expect(track.map((x) => x.viseme.slice(7)).join(' ')).toBe('PP E I PP I U I CH U DD DD O kk aa PP aa U DD I DD sil');
    expect(frames).toMatchSnapshot();
  });
  it('closes the lips for each bilabial (m, b, b) and opens for the vowels', () => {
    for (const x of track.filter((y) => y.viseme === 'viseme_PP')) {
      const end = track[track.indexOf(x) + 1]!.t;
      expect(lipWeights(track, (x.t + end) / 2, NO_AHEAD).viseme_PP).toBeGreaterThan(0.85);
    }
  });
});

describe('heads and knobs', () => {
  it('maps visemes onto ARKit shapes for heads without viseme keys', () => {
    const w = visemesToArkit({ viseme_aa: 1, viseme_PP: 0.5, jawOpen: 0.1 });
    expect(w.jawOpen).toBeCloseTo(0.6);
    expect(w.mouthClose).toBeCloseTo(0.3);
  });
  it('reads knobs from the server config, URL params winning', () => {
    const o = lipSyncOptions({ lipAnticipationMs: 70, lipJaw: 0.1 }, new URLSearchParams('lipAhead=20&lipEnv=0'));
    expect(o.anticipationMs).toBe(20);
    expect(o.jaw).toBe(0.1);
    expect(o.envelope).toBe(0);
    expect(o.releaseMs).toBe(DEFAULT_LIPSYNC.releaseMs);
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
