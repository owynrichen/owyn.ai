import { describe, expect, it } from 'vitest';
import type { Viseme } from '../shared/protocol';
import type { V } from './arms';
import { cue, Gestures, phrases, sentences, syllables, type GestureInput } from './gesture';

/** a track of phrases, each of `n` syllables 0.2 s apart (every second one stressed), with pauses between */
function track(...counts: number[]): Viseme[] {
  const out: Viseme[] = [];
  let t = 0.1;
  for (const n of counts) {
    for (let i = 0; i < n; i++, t += 0.2) {
      out.push({ t, viseme: 'viseme_PP', weight: 1, phoneme: 'M' });
      out.push({ t: t + 0.08, viseme: 'viseme_aa', weight: 1, phoneme: 'AA', stress: i % 2 ? 0 : 1 });
    }
    out.push({ t, viseme: 'viseme_sil', weight: 1 });
    t += 0.5;
  }
  return out;
}

const run = (g: Gestures, input: (t: number) => GestureInput, to: number, each?: (t: number) => void) => {
  let last = g.update(0, input(0));
  for (let t = 0; t < to; t += 1 / 60) {
    last = g.update(1 / 60, input(t));
    each?.(t);
  }
  return last;
};
const seeded = () => {
  let s = 7;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};

describe('phrases', () => {
  it('splits at the pauses and finds syllables and stresses', () => {
    const p = phrases(track(4, 3));
    expect(p.map((x) => [x.syllables, x.syllable])).toEqual([[4, 0], [3, 4]]);
    expect(p[0]!.beats).toHaveLength(2);
    expect(p[1]!.start).toBeGreaterThan(p[0]!.end);
  });
});

describe('text', () => {
  it('counts syllables roughly and cuts sentences', () => {
    expect(syllables('I make music on the computer.')).toBeGreaterThanOrEqual(7);
    expect(sentences('One. Two, three! Four?').map((s) => s.text.trim())).toEqual(['One.', 'Two, three!', 'Four?']);
  });
  it.each([
    ["Honestly, I don't know.", 'shrug'],
    ['Hello there!', 'wave'],
    ['Guitars, synths, and a drum machine.', 'count'],
    ['It works, but slowly.', 'weigh'],
    ['That is really important.', 'chop'],
    ['I built it myself.', 'self'],
    ['What about you?', 'you'],
    ['Is that so?', 'offer'],
  ])('%s -> %s', (text, gesture) => expect(cue(text)?.gesture).toBe(gesture));
});

describe('gestures', () => {
  const speak = (words: Viseme[]) => (t: number): GestureInput => ({ state: 'speaking', speech: { track: words, t } });
  const idle = (): GestureInput => ({ state: 'idle', speech: null });

  it('raises the hands while he talks, varies what they do and puts them down again', () => {
    const g = new Gestures(seeded()), words = track(6, 6, 6, 6, 6, 6, 6, 6);
    g.say('One thing I like. Another thing is this. What do you think? Maybe it depends. ');
    const rest = run(new Gestures(seeded()), idle, 1);
    const seen: string[] = [];
    let high = -1e9;
    const end = words.at(-1)!.t;
    run(g, speak(words), end, () => {
      if (g.current !== 'rest' && g.current !== seen.at(-1)) seen.push(g.current);
      const p = g.update(0, { state: 'speaking', speech: { track: words, t: 0 } });
      high = Math.max(high, p.right.at[1], p.left.at[1]);
    });
    expect(seen.length).toBeGreaterThan(2);
    seen.forEach((x, i) => i && x !== 'count' && expect(x).not.toBe(seen[i - 1]));
    expect(high).toBeGreaterThan(rest.right.at[1] + 80);
    const after = run(g, idle, 4);
    expect(Math.abs(after.right.at[1] - rest.right.at[1])).toBeLessThan(30);
    expect(g.current).toBe('rest');
  });

  it('moves without jumps', () => {
    const g = new Gestures(seeded()), words = track(6, 5, 7, 4);
    let was = g.update(0, idle()).right.at;
    for (let t = 0; t < 6; t += 1 / 60) {
      const at = g.update(1 / 60, { state: 'speaking', speech: { track: words, t } }).right.at;
      expect(Math.hypot(at[0] - was[0], at[1] - was[1], at[2] - was[2])).toBeLessThan(40);
      was = at;
    }
  });

  it('stays at rest with reduced motion', () => {
    const g = new Gestures(seeded()), words = track(6, 6, 6);
    const start = g.update(0, { state: 'idle', speech: null, reduced: true });
    for (let t = 0; t < 4; t += 0.05) expect(g.update(0.05, { state: 'speaking', speech: { track: words, t }, reduced: true })).toEqual(start);
  });

  it('holds still together while the visitor talks', () => {
    const g = new Gestures(seeded());
    const a = run(g, () => ({ state: 'hearing', speech: null }), 3), b = run(g, () => ({ state: 'hearing', speech: null }), 1);
    expect(b.right.at[1]).toBeCloseTo(a.right.at[1], 1);
    expect(Math.abs(b.right.at[0])).toBeLessThan(80);
  });

  it('counts a finger more on each phrase of a list', () => {
    const g = new Gestures(() => 0.1), words = track(5, 5, 5);
    g.say('Red, green, and also a little blue.');
    const curled = () => g.update(0, { state: 'speaking', speech: { track: words, t: 0 } }).right.curl.slice(1).filter((f) => f[0]! < 0.5).length;
    const counts: number[] = [];
    run(g, speak(words), words.at(-1)!.t, (t) => {
      if ([0.9, 2.5, 4].some((at) => Math.abs(t - at) < 1 / 120)) counts.push(curled());
    });
    expect(counts).toEqual([1, 2, 3]);
  });
});

describe('a free elbow (Key.follow)', () => {
  const thigh = { at: [146, -645, 82] as V, point: [0, 0, 1] as V, palm: [0, -1, 0] as V, shape: 'lay' as const, flare: 1.3, follow: 0.85, on: 'set' as const };
  const clipHand = { at: [200, -300, 200] as V, point: [1, 0, 0] as V, palm: [0, 1, 0] as V, pole: [0, 0, -1] as V, curl: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], spread: 0 };

  it('stays where it is laid while the elbow takes some of the clip and drifts', () => {
    const g = new Gestures(seeded());
    g.setStyle({ rests: [[thigh, thigh]] });
    const clip: [typeof clipHand, typeof clipHand] = [clipHand, clipHand];
    const poles: number[] = [];
    const speech = { track: track(1), t: 100 };
    const last = run(g, () => ({ state: 'speaking', speech, clip }), 8, () => poles.push(g.update(0, { state: 'speaking', speech, clip }).left.pole![0]));
    expect(last.left.at).toEqual([expect.closeTo(146, 0), expect.closeTo(-645, 0), expect.closeTo(82, 0)]);
    expect(last.left.follow).toBeCloseTo(0.85);
    expect(Math.max(...poles) - Math.min(...poles)).toBeGreaterThan(0.05);
  });

  it('holds still with reduced motion, on the pose alone or with the clip', () => {
    const g = new Gestures(seeded());
    g.setStyle({ rests: [[thigh, thigh]] });
    const alone = g.update(0, { state: 'idle', speech: null, reduced: true }).left.pole!;
    const clipped = g.update(1, { state: 'idle', speech: null, reduced: true, clip: [clipHand, clipHand] }).left.pole!;
    expect(clipped[2]).toBeLessThan(alone[2]);
  });
});
