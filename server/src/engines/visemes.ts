// Character alignment -> Oculus viseme timeline. Words are cut out of the aligned characters, converted to phonemes
// (CMUdict with a letter-to-sound fallback, ./phonemes.ts) and spread over each word's aligned time span. The mouth
// only closes (viseme_sil) at pauses and punctuation, not between every word. Coarticulation (blending, anticipation,
// bilabial closure) is the client's job (src/lipsync.ts); this only says which shape is due when.
import type { Viseme } from '../../../shared/protocol.ts';
import { isFunctionWord, phonemesToSegments, wordPhonemes } from './phonemes.ts';

export const VISEMES = [
  'viseme_sil', 'viseme_PP', 'viseme_FF', 'viseme_TH', 'viseme_DD', 'viseme_kk', 'viseme_CH', 'viseme_SS',
  'viseme_nn', 'viseme_RR', 'viseme_aa', 'viseme_E', 'viseme_I', 'viseme_O', 'viseme_U',
] as const;

/** a gap between words at least this long (seconds) closes the mouth */
export const PAUSE = 0.15;

export type Alignment = { characters: string[]; starts: number[]; ends: number[] };
/** one aligned word; `pause` is true when punctuation follows it (the mouth may close after it) */
export type Word = { word: string; start: number; end: number; pause?: boolean };

const WORD_CHAR = /[\p{L}\p{N}'’-]/u;

/**
 * Cuts aligned characters into words. With `partial`, a trailing word that may continue in the next chunk is left
 * out and its first character index returned as `rest`.
 */
export function wordsFromAlignment(a: Alignment, partial = false): { words: Word[]; rest: number } {
  const words: Word[] = [];
  let i = 0;
  const n = a.characters.length;
  while (i < n) {
    if (!WORD_CHAR.test(a.characters[i]!) || a.characters[i] === '-' || a.characters[i] === "'") {
      if (/[.,;:!?…—]/.test(a.characters[i]!) && words.length) words.at(-1)!.pause = true;
      i++;
      continue;
    }
    let j = i;
    while (j < n && WORD_CHAR.test(a.characters[j]!)) j++;
    if (j === n && partial) return { words, rest: i };
    words.push({ word: a.characters.slice(i, j).join(''), start: a.starts[i] ?? 0, end: a.ends[j - 1] ?? a.starts[j - 1] ?? 0 });
    i = j;
  }
  return { words, rest: n };
}

/** Builds a viseme timeline (seconds, offset by `offset`) from aligned words. */
export function wordsToVisemes(words: Word[], offset = 0, closeAtEnd = true): Viseme[] {
  const out: Viseme[] = [];
  const push = (t: number, viseme: string, weight: number, phoneme?: string, stress?: number) => {
    const last = out.at(-1);
    if (last && last.viseme === viseme && last.phoneme === phoneme && last.stress === stress && Math.abs(last.weight - weight) < 0.05) return;
    if (last && round(offset + t) <= last.t && last.viseme === 'viseme_sil') out.pop();
    out.push({ t: round(offset + t), viseme, weight: Math.round(weight * 100) / 100, ...(phoneme ? { phoneme } : {}), ...(stress !== undefined ? { stress } : {}) });
  };
  words.forEach((w, i) => {
    for (const s of phonemesToSegments(wordPhonemes(w.word), w.start, w.end, isFunctionWord(w.word))) push(s.start, `viseme_${s.viseme}`, s.weight, s.phoneme, s.stress);
    const next = words[i + 1];
    if (next ? w.pause || next.start - w.end >= PAUSE : closeAtEnd) push(w.end, 'viseme_sil', 0);
  });
  return out;
}

/** Builds a viseme timeline (seconds, offset by `offset`) from character-level alignment. */
export function alignmentToVisemes(a: Alignment, offset = 0, closeAtEnd = true): Viseme[] {
  return wordsToVisemes(wordsFromAlignment(a).words, offset, closeAtEnd);
}

/**
 * Streaming form: ElevenLabs sends alignment in pieces that may split a word, so a word is only mapped once the
 * character after it has arrived (or at `end()`).
 */
export class VisemeStream {
  private buf: Alignment = { characters: [], starts: [], ends: [] };
  private pendingPause: Word | null = null;

  push(a: Alignment): Viseme[] {
    this.buf.characters.push(...a.characters);
    this.buf.starts.push(...a.starts);
    this.buf.ends.push(...a.ends);
    const { words, rest } = wordsFromAlignment(this.buf, true);
    this.buf = { characters: this.buf.characters.slice(rest), starts: this.buf.starts.slice(rest), ends: this.buf.ends.slice(rest) };
    return this.emit(words, false);
  }

  end(): Viseme[] {
    const { words } = wordsFromAlignment(this.buf);
    this.buf = { characters: [], starts: [], ends: [] };
    return this.emit(words, true);
  }

  // the decision to close after a word needs the next word's start, so the last word of each batch waits
  private emit(words: Word[], final: boolean): Viseme[] {
    const all = this.pendingPause ? [this.pendingPause, ...words] : words;
    if (!all.length) return [];
    const keep = final ? null : all.at(-1)!;
    const ready = final ? all : all.slice(0, -1);
    this.pendingPause = keep;
    if (!ready.length) return [];
    // include the held word for the gap check, then drop its visemes
    const v = wordsToVisemes(keep ? [...ready, { ...keep, word: '' }] : ready, 0, final);
    return v;
  }
}

const round = (t: number) => Math.round(t * 1000) / 1000;
