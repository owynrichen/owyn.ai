// English text -> phonemes (ARPAbet) -> Oculus visemes. Words come from CMUdict (cmu-pronouncing-dictionary, ISC;
// the dictionary itself is BSD-2), numbers are spelled out, and unknown words fall back to letter-to-sound rules.
import { dictionary } from 'cmu-pronouncing-dictionary';

/** ARPAbet phoneme (no stress digit) -> Oculus viseme suffix. HH has no shape of its own: it takes the next vowel's. */
export const PHONEME_VISEME: Record<string, string | null> = {
  AA: 'aa', AE: 'aa', AH: 'aa', AO: 'O', EH: 'E', ER: 'RR', IH: 'I', IY: 'I', UH: 'U', UW: 'U',
  // diphthongs are split into two shapes by phonemesToVisemes
  AW: 'aa', AY: 'aa', EY: 'E', OW: 'O', OY: 'O',
  B: 'PP', P: 'PP', M: 'PP',
  F: 'FF', V: 'FF',
  TH: 'TH', DH: 'TH',
  T: 'DD', D: 'DD',
  N: 'nn', L: 'nn',
  K: 'kk', G: 'kk', NG: 'kk',
  CH: 'CH', JH: 'CH', SH: 'CH', ZH: 'CH',
  S: 'SS', Z: 'SS',
  R: 'RR', W: 'U', Y: 'I',
  HH: null,
};
const OFFGLIDE: Record<string, string> = { AW: 'U', AY: 'I', EY: 'I', OW: 'U', OY: 'I' };
const VOWELS = new Set(['AA', 'AE', 'AH', 'AO', 'EH', 'ER', 'IH', 'IY', 'UH', 'UW', 'AW', 'AY', 'EY', 'OW', 'OY']);

/** relative durations used to spread a word's phonemes over its aligned time span */
const DURATION: Record<string, number> = { vowel: 1.6, diphthong: 2.2, stop: 0.9, fric: 1.1, nasal: 1, approx: 0.9, hh: 0.6 };
function durClass(p: string): number {
  if (OFFGLIDE[p]) return DURATION.diphthong!;
  if (VOWELS.has(p)) return DURATION.vowel!;
  if ('B P T D K G CH JH'.split(' ').includes(p)) return DURATION.stop!;
  if ('M N NG'.split(' ').includes(p)) return DURATION.nasal!;
  if (p === 'HH') return DURATION.hh!;
  if ('L R W Y'.split(' ').includes(p)) return DURATION.approx!;
  return DURATION.fric!;
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function spellNumber(n: number): string[] {
  if (n < 20) return [ONES[n]!];
  if (n < 100) return [TENS[Math.floor(n / 10)]!, ...(n % 10 ? [ONES[n % 10]!] : [])];
  if (n < 1000) return [ONES[Math.floor(n / 100)]!, 'hundred', ...(n % 100 ? spellNumber(n % 100) : [])];
  if (n < 1e6) return [...spellNumber(Math.floor(n / 1000)), 'thousand', ...(n % 1000 ? spellNumber(n % 1000) : [])];
  return [...String(n)].map((d) => ONES[Number(d)]!);
}

// letter-to-sound fallback for words CMUdict doesn't know (names, coinages): longest match first
const RULES: Array<[RegExp, string[]]> = [
  [/^tch/, ['CH']], [/^igh/, ['AY']], [/^ough/, ['OW']], [/^tion/, ['SH', 'AH', 'N']], [/^sion/, ['ZH', 'AH', 'N']],
  [/^th/, ['TH']], [/^ch/, ['CH']], [/^sh/, ['SH']], [/^ph/, ['F']], [/^gh/, []], [/^ng/, ['NG']], [/^ck/, ['K']],
  [/^qu/, ['K', 'W']], [/^wh/, ['W']], [/^wr/, ['R']], [/^kn/, ['N']],
  [/^ee/, ['IY']], [/^ea/, ['IY']], [/^oo/, ['UW']], [/^ou/, ['AW']], [/^ow/, ['OW']], [/^oa/, ['OW']], [/^ai/, ['EY']],
  [/^ay/, ['EY']], [/^ey/, ['EY']], [/^oi/, ['OY']], [/^oy/, ['OY']], [/^au/, ['AO']], [/^aw/, ['AO']], [/^ie/, ['IY']],
  [/^ue/, ['UW']], [/^er/, ['ER']], [/^ir/, ['ER']], [/^ur/, ['ER']], [/^ar/, ['AA', 'R']], [/^or/, ['AO', 'R']],
  [/^x/, ['K', 'S']], [/^c(?=[eiy])/, ['S']], [/^g(?=[eiy])/, ['JH']],
];
const LETTER: Record<string, string[]> = {
  a: ['AE'], b: ['B'], c: ['K'], d: ['D'], e: ['EH'], f: ['F'], g: ['G'], h: ['HH'], i: ['IH'], j: ['JH'], k: ['K'],
  l: ['L'], m: ['M'], n: ['N'], o: ['AA'], p: ['P'], q: ['K'], r: ['R'], s: ['S'], t: ['T'], u: ['AH'], v: ['V'],
  w: ['W'], y: ['IY'], z: ['Z'],
};
export function letterToSound(word: string): string[] {
  let w = word.toLowerCase().replace(/[^a-z]/g, '');
  // silent final e (make, time), but not in short words (the, be, me)
  if (w.length > 3 && /[^aeiou]e$/.test(w)) w = w.slice(0, -1);
  const out: string[] = [];
  let i = 0;
  while (i < w.length) {
    const rest = w.slice(i);
    const rule = RULES.find(([re]) => re.test(rest));
    if (rule) {
      out.push(...rule[1]);
      i += rest.match(rule[0])![0].length;
      continue;
    }
    const ch = w[i]!;
    // doubled consonants are one sound
    if (ch === w[i - 1] && !'aeiou'.includes(ch)) {
      i++;
      continue;
    }
    out.push(...(LETTER[ch] ?? []));
    i++;
  }
  return out;
}

/** Phonemes of one word (ARPAbet with stress digits). */
export function wordPhonemes(word: string): string[] {
  const w = word.toLowerCase().replace(/[’‘]/g, "'").replace(/^'+|'+$/g, '');
  if (!w) return [];
  if (/^\d+$/.test(w)) return spellNumber(Number(w)).flatMap(wordPhonemes);
  const hit = (dictionary as Record<string, string>)[w];
  if (hit) return hit.split(' ');
  // possessive / contraction of a known word
  const m = w.match(/^(.*?)('s|'re|'ll|'ve|'d|n't)$/);
  if (m && (dictionary as Record<string, string>)[m[1]!]) {
    const tail: Record<string, string[]> = { "'s": ['Z'], "'re": ['R'], "'ll": ['L'], "'ve": ['V'], "'d": ['D'], "n't": ['N', 'T'] };
    return [...(dictionary as Record<string, string>)[m[1]!]!.split(' '), ...tail[m[2]!]!];
  }
  // hyphenated or with digits inside: per part
  const parts = w.split(/[^a-z']+|(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/).filter(Boolean);
  if (parts.length > 1) return parts.flatMap(wordPhonemes);
  return letterToSound(w).map((p) => (VOWELS.has(p) ? p + '1' : p));
}

export type Segment = { viseme: string; start: number; end: number; weight: number; phoneme: string; stress?: number };

// unstressed in connected speech whatever the dictionary says: their vowels never carry the emphasis
const FUNCTION_WORDS = new Set(('a an and are as at be been but by can could do does for from had has have he her him his i ' +
  'if in into is it its may me might my of on or our out shall she should so some than that the their them then there ' +
  'these they this those to up us was we were what when where which who will with would you your am')
  .split(' '));
export const isFunctionWord = (word: string) => FUNCTION_WORDS.has(word.toLowerCase().replace(/[’‘]/g, "'").replace(/'(m|s|re|ll|ve|d)$/, ''));

/** A word's phonemes as one forced aligner or dictionary gives them: ARPAbet with the vowels' stress digit. */
export type TimedPhoneme = { phoneme: string; start: number; end: number };

/**
 * Spreads a word's phonemes over [start, end] (by typical relative durations) as viseme segments. `demote`: a function
 * word, whose primary stress counts as secondary.
 */
export function phonemesToSegments(phonemes: string[], start: number, end: number, demote = false): Segment[] {
  const d = phonemes.map((ph) => durClass(ph.replace(/\d$/, '')));
  const total = d.reduce((n, x) => n + x, 0) || 1;
  const span = Math.max(0, end - start);
  let t = start;
  return timedToSegments(phonemes.map((phoneme, i) => {
    const from = t;
    t += (d[i]! / total) * span;
    return { phoneme, start: from, end: t };
  }), demote);
}

/**
 * Timed phonemes as viseme segments. Stressed vowels get full weight, unstressed ones less (schwas barely open the
 * mouth); bilabials are always full (the lips must close).
 */
export function timedToSegments(items: TimedPhoneme[], demote = false): Segment[] {
  const out: Segment[] = [];
  items.forEach((x, i) => {
    const p = x.phoneme.replace(/\d$/, '');
    const digit = x.phoneme.match(/\d$/)?.[0] ?? '';
    const t = x.start;
    const d = x.end - x.start;
    let v = PHONEME_VISEME[p];
    if (v === undefined) return;
    if (v === null) {
      // HH: the mouth already shapes the following vowel, lightly
      const next = items[i + 1];
      v = next ? (PHONEME_VISEME[next.phoneme.replace(/\d$/, '')] ?? null) : null;
      if (v) out.push({ viseme: v, start: t, end: x.end, weight: 0.35, phoneme: p });
      return;
    }
    const vowel = VOWELS.has(p);
    const weight = vowel ? (digit === '0' ? (p === 'AH' || p === 'IH' ? 0.45 : 0.65) : digit === '2' ? 0.85 : 1) : v === 'PP' ? 1 : 0.8;
    const tag = vowel ? { phoneme: p, stress: digit === '1' && demote ? 2 : Number(digit || 0) } : { phoneme: p };
    const glide = OFFGLIDE[p];
    if (glide) {
      out.push({ viseme: v, start: t, end: t + d * 0.6, weight, ...tag });
      out.push({ viseme: glide, start: t + d * 0.6, end: x.end, weight: weight * 0.8, ...tag });
    } else out.push({ viseme: v, start: t, end: x.end, weight, ...tag });
  });
  return out;
}
