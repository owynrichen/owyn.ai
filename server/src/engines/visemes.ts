// Character alignment -> Oculus viseme timeline. English spelling is a rough proxy for phonemes, but at speaking speed
// a grapheme mapper with common digraphs reads well enough; a phonemizer can replace it behind the same function.
import type { Viseme } from '../../../shared/protocol.ts';

export const VISEMES = [
  'viseme_sil', 'viseme_PP', 'viseme_FF', 'viseme_TH', 'viseme_DD', 'viseme_kk', 'viseme_CH', 'viseme_SS',
  'viseme_nn', 'viseme_RR', 'viseme_aa', 'viseme_E', 'viseme_I', 'viseme_O', 'viseme_U',
] as const;

// checked longest-first at each position
const DIGRAPHS: Record<string, string> = {
  tch: 'CH', igh: 'I',
  th: 'TH', ch: 'CH', sh: 'CH', zh: 'CH', ph: 'FF', gh: 'kk', ng: 'nn', ck: 'kk', qu: 'kk', wh: 'U',
  ee: 'I', ea: 'I', oo: 'U', ou: 'aa', ow: 'O', oa: 'O', ai: 'E', ay: 'E', ey: 'E', oi: 'O', oy: 'O', au: 'O', aw: 'O',
};

const SINGLE: Record<string, string> = {
  a: 'aa', e: 'E', i: 'I', o: 'O', u: 'U', y: 'I',
  b: 'PP', m: 'PP', p: 'PP',
  f: 'FF', v: 'FF',
  d: 'DD', t: 'DD', l: 'DD',
  c: 'kk', g: 'kk', k: 'kk', q: 'kk', x: 'kk', h: 'kk',
  j: 'CH',
  s: 'SS', z: 'SS',
  n: 'nn',
  r: 'RR', w: 'U',
};

const VOWELS = new Set(['aa', 'E', 'I', 'O', 'U']);

/** Maps text to a viseme per grapheme: returns [startIndex, length, viseme] with null viseme for silence/punctuation. */
export function graphemesToVisemes(text: string): Array<[number, number, string]> {
  const lower = text.toLowerCase();
  const out: Array<[number, number, string]> = [];
  let i = 0;
  while (i < lower.length) {
    let matched = false;
    for (const len of [3, 2]) {
      const v = DIGRAPHS[lower.slice(i, i + len)];
      if (v) {
        out.push([i, len, `viseme_${v}`]);
        i += len;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    const v = SINGLE[lower[i]!];
    out.push([i, 1, v ? `viseme_${v}` : 'viseme_sil']);
    i++;
  }
  return out;
}

export type Alignment = { characters: string[]; starts: number[]; ends: number[] };

/** Builds a viseme timeline (seconds, offset by `offset`) from character-level alignment. */
export function alignmentToVisemes(a: Alignment, offset = 0, closeAtEnd = true): Viseme[] {
  const text = a.characters.join('');
  // alignment is per character; map string indexes back to character indexes (characters are usually length 1)
  const charAt: number[] = [];
  a.characters.forEach((c, idx) => {
    for (let k = 0; k < c.length; k++) charAt.push(idx);
  });
  const out: Viseme[] = [];
  for (const [start, , viseme] of graphemesToVisemes(text)) {
    const ci = charAt[start]!;
    const t = offset + (a.starts[ci] ?? 0);
    const last = out.at(-1);
    if (last && last.viseme === viseme) continue;
    const weight = viseme === 'viseme_sil' ? 0 : VOWELS.has(viseme.slice(7)) ? 1 : 0.7;
    out.push({ t: round(t), viseme, weight });
  }
  // close the last shape at the end of the audio (streamed chunks leave that to the caller)
  const endIdx = a.ends.length - 1;
  if (closeAtEnd && endIdx >= 0 && out.at(-1)?.viseme !== 'viseme_sil') out.push({ t: round(offset + a.ends[endIdx]!), viseme: 'viseme_sil', weight: 0 });
  return out;
}

const round = (t: number) => Math.round(t * 1000) / 1000;
