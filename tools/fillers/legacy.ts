// The grapheme mapper the server used before phoneme visemes (owyn-vwb.8). Kept only to recover word timings from
// filler manifests written by it (their alignment wasn't stored) and as the "before" baseline in tools/lipsync.
import type { Viseme } from '../../shared/protocol.ts';
import type { Word } from '../../server/src/engines/visemes.ts';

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


/** Maps text to a viseme per grapheme: returns [startIndex, length, viseme] with null viseme for silence/punctuation. */
export function legacyGraphemes(text: string): Array<[number, number, string]> {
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


/**
 * Recovers aligned words from a legacy track: each kept grapheme item is a character start; a word ends where the
 * next silence (space or punctuation) starts, the last one at the track's closing silence.
 */
export function wordsFromLegacyTrack(text: string, track: Viseme[]): Word[] {
  const entries = legacyGraphemes(text);
  const times: number[] = new Array(text.length).fill(NaN);
  let k = 0;
  let last = '';
  for (const [start, len, v] of entries) {
    if (v === last) {
      for (let c = start; c < start + len; c++) times[c] = track[k - 1]?.t ?? 0;
      continue;
    }
    last = v;
    for (let c = start; c < start + len; c++) times[c] = track[k]?.t ?? NaN;
    k++;
  }
  const end = track.at(-1)?.t ?? 0;
  const words: Word[] = [];
  const re = /[\p{L}\p{N}'’]+/gu;
  for (const m of text.matchAll(re)) {
    const i = m.index!;
    const j = i + m[0].length;
    let e = end;
    for (let c = j; c < text.length; c++) if (!Number.isNaN(times[c]!) && !/[\p{L}\p{N}'’]/u.test(text[c]!)) { e = times[c]!; break; }
    const after = text.slice(j).match(/^[^\p{L}\p{N}]*/u)![0];
    words.push({ word: m[0], start: times[i] ?? 0, end: e, pause: /[.,;:!?…—]/.test(after) });
  }
  return words;
}

/** The legacy client's sampling: the active viseme crossfaded with the previous one over 60 ms. */
export function legacySample(track: Viseme[], t: number): Record<string, number> {
  let i = -1;
  for (let k = 0; k < track.length && track[k]!.t <= t; k++) i = k;
  if (i < 0) return {};
  const cur = track[i]!;
  const prev = track[i - 1];
  const f = Math.min(1, (t - cur.t) / 0.06);
  const w: Record<string, number> = {};
  if (prev && f < 1) w[prev.viseme] = prev.weight * (1 - f);
  w[cur.viseme] = (w[cur.viseme] ?? 0) + cur.weight * f;
  return w;
}
