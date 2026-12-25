import { describe, expect, it } from 'vitest';
import { letterToSound, wordPhonemes } from '../src/engines/phonemes.ts';
import { alignmentToVisemes, phonesToVisemes, VISEMES, VisemeStream, wordsFromAlignment, wordsToVisemes } from '../src/engines/visemes.ts';

const strip = (ps: string[]) => ps.map((p) => p.replace(/\d$/, ''));

describe('wordPhonemes (G2P)', () => {
  it('uses CMUdict for known words', () => {
    expect(strip(wordPhonemes('thought'))).toEqual(['TH', 'AO', 'T']);
    expect(strip(wordPhonemes('Owen'))).toEqual(['OW', 'AH', 'N']);
    // silent letters and digraphs that fooled the grapheme mapper
    expect(strip(wordPhonemes('make'))).toEqual(['M', 'EY', 'K']);
    expect(strip(wordPhonemes('phone'))).toEqual(['F', 'OW', 'N']);
  });
  it('handles contractions, possessives, numbers and curly apostrophes', () => {
    expect(strip(wordPhonemes('that’s'))).toEqual(['DH', 'AE', 'T', 'S']);
    expect(strip(wordPhonemes('42'))).toEqual(strip([...wordPhonemes('forty'), ...wordPhonemes('two')]));
  });
  it('falls back to letter-to-sound rules for unknown words', () => {
    expect(wordPhonemes('blorptastic').length).toBeGreaterThan(5);
    expect(letterToSound('shmoop')).toEqual(['SH', 'M', 'UW', 'P']);
    expect(letterToSound('blake')).toEqual(['B', 'L', 'AE', 'K']);
  });
});

describe('wordsToVisemes', () => {
  it('maps phonemes to Oculus visemes spread over the word, bilabials at full weight', () => {
    const v = wordsToVisemes([{ word: 'mop', start: 0, end: 0.3 }]);
    expect(v.map((x) => x.viseme.slice(7))).toEqual(['PP', 'aa', 'PP', 'sil']);
    expect(v[0]!.weight).toBe(1);
    expect(v[1]!.t).toBeGreaterThan(0.05);
    expect(v.at(-1)!.t).toBe(0.3);
  });
  it('carries the phoneme, and stress on vowels only (function words demoted to 2)', () => {
    const v = wordsToVisemes([{ word: 'you', start: 0, end: 0.2 }, { word: 'mop', start: 0.21, end: 0.5 }]);
    expect(v.map((x) => [x.phoneme, x.stress])).toEqual([['Y', undefined], ['UW', 2], ['M', undefined], ['AA', 1], ['P', undefined], [undefined, undefined]]);
  });
  it('keeps the mouth moving between words; closes only at pauses and punctuation', () => {
    const v = wordsToVisemes([
      { word: 'so', start: 0, end: 0.2 },
      { word: 'see', start: 0.22, end: 0.4, pause: true },
      { word: 'you', start: 0.45, end: 0.6 },
      { word: 'too', start: 0.9, end: 1.1 },
    ]);
    const sils = v.filter((x) => x.viseme === 'viseme_sil').map((x) => x.t);
    expect(sils).toEqual([0.4, 0.6, 1.1]);
  });
  it('only emits Oculus viseme names', () => {
    const text = 'Hello, world! Quick brown fox jumps; 42 ünïcode. Xylophone rhythm';
    const chars = [...text];
    for (const x of alignmentToVisemes({ characters: chars, starts: chars.map((_, i) => i * 0.05), ends: chars.map((_, i) => i * 0.05 + 0.05) })) {
      expect(VISEMES).toContain(x.viseme);
    }
  });
});

describe('alignmentToVisemes / VisemeStream', () => {
  const text = 'Hi mom, my pal.';
  const chars = [...text];
  const a = { characters: chars, starts: chars.map((_, i) => i * 0.06), ends: chars.map((_, i) => i * 0.06 + 0.06) };
  it('cuts words from aligned characters (starting inside the space before) and marks punctuation', () => {
    const { words } = wordsFromAlignment(a);
    expect(words.map((w) => [w.word, +w.start.toFixed(3), !!w.pause])).toEqual([['Hi', 0, false], ['mom', 0.14, true], ['my', 0.44, false], ['pal', 0.62, true]]);
  });
  it('applies the offset', () => {
    const v = alignmentToVisemes(a, 1);
    expect(v[0]!.t).toBe(1);
    expect(v.find((x) => x.viseme === 'viseme_sil')!.weight).toBe(0);
  });
  it('gives the same timeline when the alignment arrives split mid-word', () => {
    const whole = alignmentToVisemes(a, 0, true);
    for (const cut of [1, 5, 6, 9, 12]) {
      const s = new VisemeStream();
      const part = (i: number, j: number) => ({ characters: a.characters.slice(i, j), starts: a.starts.slice(i, j), ends: a.ends.slice(i, j) });
      const got = [...s.push(part(0, cut)), ...s.push(part(cut, chars.length)), ...s.end()];
      // repeats across a batch boundary are harmless; compare the shapes in order
      const dedupe = (xs: typeof got) => xs.filter((x, i) => !(i && xs[i - 1]!.viseme === x.viseme && xs[i - 1]!.weight === x.weight));
      expect(dedupe(got)).toEqual(whole);
    }
  });
});

describe('phonesToVisemes (forced alignment)', () => {
  const phone = (phoneme: string, start: number, end: number) => ({ phoneme, start, end });

  it('maps aligned phones, closing the mouth at pauses and ignoring silence labels', () => {
    const v = phonesToVisemes([phone('M', 0, 0.1), phone('AA1', 0.1, 0.3), phone('sil', 0.3, 0.8), phone('P', 0.8, 0.9)]);
    expect(v.map((x) => x.viseme.slice(7))).toEqual(['PP', 'aa', 'sil', 'PP', 'sil']);
    expect(v[2]!.t).toBe(0.3);
  });

  it('spreads a word the aligner did not know over its span', () => {
    const v = phonesToVisemes([phone('spn', 0, 0.4)], [{ word: 'mop', start: 0, end: 0.4 }]);
    expect(v.map((x) => x.viseme.slice(7))).toEqual(['PP', 'aa', 'PP', 'sil']);
  });
});
