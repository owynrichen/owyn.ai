import { describe, expect, it } from 'vitest';
import { alignmentToVisemes, graphemesToVisemes, VISEMES } from '../src/engines/visemes.ts';

const names = (text: string) => graphemesToVisemes(text).map(([, , v]) => v.slice(7));

describe('graphemesToVisemes', () => {
  it('maps digraphs before single letters', () => {
    expect(names('the')).toEqual(['TH', 'E']);
    expect(names('shop')).toEqual(['CH', 'O', 'PP']);
    expect(names('phone')).toEqual(['FF', 'O', 'nn', 'E']);
    expect(names('watch')).toEqual(['U', 'aa', 'CH']);
  });
  it('treats spaces and punctuation as silence', () => {
    expect(names('a, b')).toEqual(['aa', 'sil', 'sil', 'PP']);
  });
  it('only emits Oculus viseme names', () => {
    for (const [, , v] of graphemesToVisemes('Hello, world! Quick brown fox jumps; 42 ünïcode.')) expect(VISEMES).toContain(v);
  });
});

describe('alignmentToVisemes', () => {
  const chars = [...'hi mom'];
  const a = { characters: chars, starts: chars.map((_, i) => i * 0.1), ends: chars.map((_, i) => i * 0.1 + 0.1) };
  it('times visemes from character starts, merges repeats, applies the offset and closes with silence', () => {
    const v = alignmentToVisemes(a, 1);
    expect(v.map((x) => [x.t, x.viseme.slice(7)])).toEqual([
      [1, 'kk'], [1.1, 'I'], [1.2, 'sil'], [1.3, 'PP'], [1.4, 'O'], [1.5, 'PP'], [1.6, 'sil'],
    ]);
    expect(v.find((x) => x.viseme === 'viseme_sil')!.weight).toBe(0);
  });
  it('can leave the end open for streamed chunks', () => {
    expect(alignmentToVisemes(a, 0, false).at(-1)!.viseme).toBe('viseme_PP');
  });
});
