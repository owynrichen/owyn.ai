import { describe, expect, it } from 'vitest';
import { onsetShift, phoneClass, refineOnsets, refinedOnset } from './timing';
import { beats, browMorphs, lifts, prosodyAt } from './prosody';
import { compassSvg } from './compass';
import type { Envelope } from './lipsync';
import type { Viseme } from '../shared/protocol';

/** an envelope at 100 frames/s from a function of time; null outside [0, end) */
const env = (f: (t: number) => number, end = 10) => ({ rate: 100, at: (t: number) => (t < 0 || t >= end ? null : f(t)) }) as unknown as Envelope;
const v = (t: number, phoneme?: string): Viseme => ({ t, viseme: 'viseme_aa', weight: 1, phoneme });
const rise = env((t) => (t < 0.53 ? 0 : 1));
const fall = env((t) => (t < 0.47 ? 1 : 0));

describe('onset refinement', () => {
  it('classes phonemes', () => {
    expect(['P', 'T', 'SH', 'AA', 'L'].map(phoneClass)).toEqual(['bilabial', 'stop', 'fricative', 'vowel', 'other']);
  });

  it('finds the nearest clear rise or fall, 0 when flat and null past the audio', () => {
    expect(onsetShift(rise, 0.5, 1, 0.06)).toBeCloseTo(0.03, 1);
    expect(onsetShift(fall, 0.5, -1, 0.06)).toBeCloseTo(-0.03, 1);
    expect(onsetShift(env(() => 0.5), 0.5, 1, 0.06)).toBe(0);
    expect(onsetShift(env(() => 0.5, 0.5), 0.5, 1, 0.06)).toBeNull();
  });

  it('moves a vowel to the rise and a stop after a vowel to the fall, between its neighbours', () => {
    expect(refinedOnset([v(0.5, 'AA')], 0, rise, 0.06)).toBeGreaterThan(0.5);
    expect(refinedOnset([v(0.3, 'AA'), v(0.5, 'T')], 1, fall, 0.06)).toBeLessThan(0.5);
    // held in by the next and previous onsets
    expect(refinedOnset([v(0.5, 'AA'), v(0.525, 'N')], 0, rise, 0.06)).toBeCloseTo(0.505);
    expect(refinedOnset([v(0.48, 'AA'), v(0.5, 'T')], 1, fall, 0.06)).toBeCloseTo(0.5);
  });

  it('leaves other onsets alone, and unfinished audio at its aligned time', () => {
    const track = [v(0.5), v(0.5, 'N'), v(0.5, 'AA'), v(0.55, 'AA')];
    expect(refineOnsets([v(0.5), v(0.6, 'N')], rise)).toEqual([0.5, 0.6]);
    expect(refinedOnset(track, 3, rise, 0.06)).toBe(0.55); // same vowel continuing
    expect(refineOnsets([v(0.5, 'AA')], env(() => 0, 0.4))).toEqual([0.5]);
    expect(refineOnsets([v(0.5, 'AA')], env(() => 0))).toEqual([0.5]);
  });
});

describe('prosody', () => {
  const stressed = (t: number): Viseme => ({ t, viseme: 'viseme_aa', weight: 1, stress: 1 });

  it('spaces brow beats and nods, and recomputes as the track grows', () => {
    const track = [stressed(0), stressed(0.3), stressed(1), stressed(2)];
    expect(beats(track)).toEqual([{ t: 0, nod: true }, { t: 1, nod: false }, { t: 2, nod: true }]);
    expect(prosodyAt(track, 2.12).nod).toBeGreaterThan(0.9);
    track.push(stressed(4));
    expect(prosodyAt(track, 4.05).brow).toBeCloseTo(1);
  });

  it('is weaker on quiet syllables and full where the audio has not arrived', () => {
    const track = [stressed(1)];
    expect(prosodyAt(track, 1.05, env(() => 0.1)).brow).toBeCloseTo(0.4);
    expect(prosodyAt(track, 1.05, env(() => 0.1, 0.5)).brow).toBeCloseTo(1);
    expect(prosodyAt(track, 0)).toEqual({ brow: 0, nod: 0, lift: 0 });
    expect(prosodyAt(track, 3)).toEqual({ brow: 0, nod: 0, lift: 0 });
  });
});

describe('wind compass', () => {
  it('turns the arrow to the direction the wind comes from', () => {
    expect(compassSvg(90)).toContain('rotate(-90)');
    expect(compassSvg(0, 40)).toContain('width="40" height="40"');
  });
});

describe('raised brows on a phrase', () => {
  const v = (t: number, phoneme = 'AE', stress = 1): Viseme => ({ t, viseme: 'viseme_aa', weight: 1, phoneme, stress });
  const sil = (t: number): Viseme => ({ t, viseme: 'viseme_sil', weight: 0 });
  it('come after a short pause inside a line, not at its start or after a long one', () => {
    const track = [sil(0), v(0.3), sil(0.5), v(0.8), v(1.4, 'IY'), sil(1.7), v(2), sil(2.3), v(3), sil(3.4), v(5)];
    // smaller after a longer pause; too soon after another one: none
    expect(lifts(track)).toEqual([{ t: 2, size: 1 }]);
    expect(lifts([v(0), v(1, 'IY'), sil(1.4), v(2.1)])).toEqual([{ t: 2.1, size: 0.75 }]);
    expect(lifts([])).toEqual([]);
  });

  it('only raises them for a word said with weight', () => {
    const track = [v(0), v(1, 'IY'), sil(1.4), v(1.8), v(2.4)];
    const at = (loud: number, end?: number) => prosodyAt(track, 2, env(() => loud, end)).lift;
    expect(prosodyAt(track, 2).lift).toBe(1);
    expect(at(0.6)).toBe(1);
    expect(at(0.25)).toBe(0);
    expect(at(0.37)).toBeCloseTo(0.5);
    expect(at(0.1, 1.5)).toBe(1); // not heard yet
  });
  it('come once in a long stretch without a pause', () => {
    const track = Array.from({ length: 12 }, (_, i) => v(i * 0.4, i % 2 ? 'AE' : 'IY'));
    expect(lifts(track).map((l) => l.t)).toEqual([2, 4]);
  });
  it('go up with the word, hold and come down', () => {
    const track = [v(0), v(1, 'IY'), sil(1.7), v(2)];
    const at = (t: number) => prosodyAt(track, t).lift;
    expect(at(1.85)).toBe(0);
    expect(at(2.1)).toBe(1);
    expect(at(2.5)).toBe(1);
    expect(at(2.75)).toBeGreaterThan(0.2);
    expect(at(2.75)).toBeLessThan(0.8);
    expect(at(3)).toBe(0);
    const m = browMorphs({ brow: 0, nod: 0, lift: 1 });
    expect(m.browOuterUpLeft).toBeGreaterThan(m.browOuterUpRight!);
    expect(m.browInnerUp).toBeGreaterThan(0.4);
  });
});
