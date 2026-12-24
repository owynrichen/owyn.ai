// Character alignment -> Oculus viseme timeline. Words are cut out of the aligned characters, converted to phonemes
// (CMUdict with a letter-to-sound fallback, ./phonemes.ts) and spread over each word's aligned time span. The mouth
// only closes (viseme_sil) at pauses and punctuation, not between every word. Coarticulation (blending, anticipation,
// bilabial closure) is the client's job (src/lipsync.ts); this only says which shape is due when.
import type { Viseme } from '../../../shared/protocol.ts';
import { isFunctionWord, phonemesToSegments, timedToSegments, wordPhonemes, type Segment, type TimedPhoneme } from './phonemes.ts';

export const VISEMES = [
  'viseme_sil', 'viseme_PP', 'viseme_FF', 'viseme_TH', 'viseme_DD', 'viseme_kk', 'viseme_CH', 'viseme_SS',
  'viseme_nn', 'viseme_RR', 'viseme_aa', 'viseme_E', 'viseme_I', 'viseme_O', 'viseme_U',
] as const;

/** a gap between words at least this long (seconds) closes the mouth */
export const PAUSE = 0.15;

export type Alignment = { characters: string[]; starts: number[]; ends: number[] };
/** one aligned word; `pause` is true when punctuation follows it (the mouth may close after it) */
export type Word = { word: string; start: number; end: number; pause?: boolean };

/** how much of the space before a word belongs to the word (fitted to the forced alignment, tools/lipsync/timing.ts) */
const SPACE_SHARE = 2 / 3;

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
    // ElevenLabs gives the space before a word its own time, but the word is already being spoken in it (forced
    // alignment puts word onsets earlier than the first letter's time): the word starts most of the way back into it
    const space = i > 0 && a.characters[i - 1] === ' ' && (a.starts[i] ?? 0) - (a.starts[i - 1] ?? 0) < PAUSE ? i - 1 : i;
    if (j === n && partial) return { words, rest: space };
    words.push({ word: a.characters.slice(i, j).join(''), start: (a.starts[i] ?? 0) - SPACE_SHARE * ((a.starts[i] ?? 0) - (a.starts[space] ?? 0)), end: a.ends[j - 1] ?? a.starts[j - 1] ?? 0 });
    i = j;
  }
  return { words, rest: n };
}

/** A track under construction: repeats merge and a silence that would end after the next shape is dropped. */
function timeline(offset = 0) {
  const out: Viseme[] = [];
  const push = (t: number, viseme: string, weight: number, phoneme?: string, stress?: number) => {
    const last = out.at(-1);
    if (last && last.viseme === viseme && last.phoneme === phoneme && last.stress === stress && Math.abs(last.weight - weight) < 0.05) return;
    if (last && round(offset + t) <= last.t && last.viseme === 'viseme_sil') out.pop();
    out.push({ t: round(offset + t), viseme, weight: Math.round(weight * 100) / 100, ...(phoneme ? { phoneme } : {}), ...(stress !== undefined ? { stress } : {}) });
  };
  const add = (s: Segment) => push(s.start, `viseme_${s.viseme}`, s.weight, s.phoneme, s.stress);
  return { out, add, close: (t: number) => push(t, 'viseme_sil', 0) };
}

/** Builds a viseme timeline (seconds, offset by `offset`) from aligned words. */
export function wordsToVisemes(words: Word[], offset = 0, closeAtEnd = true): Viseme[] {
  const { out, add, close } = timeline(offset);
  words.forEach((w, i) => {
    for (const s of phonemesToSegments(wordPhonemes(w.word), w.start, w.end, isFunctionWord(w.word))) add(s);
    const next = words[i + 1];
    if (next ? w.pause || next.start - w.end >= PAUSE : closeAtEnd) close(w.end);
  });
  return out;
}

/**
 * Builds a viseme timeline from forced-aligned phones (tools/lipsync/align.ts; silences are any other label), `words`
 * (when known) saying which are function words. A word the aligner didn't know (`spn`) is spread over its span.
 */
export function phonesToVisemes(phones: TimedPhoneme[], words: Word[] = []): Viseme[] {
  const { out, add, close } = timeline();
  const speech = phones.filter((p) => /^([A-Z]+[0-9]?|spn)$/.test(p.phoneme));
  const wordAt = (p: TimedPhoneme) => words.find((w) => (p.start + p.end) / 2 >= w.start - 0.1 && (p.start + p.end) / 2 <= w.end + 0.1);
  let i = 0;
  while (i < speech.length) {
    // a run of phones without a pause between them, cut at the words the function-word rule needs
    const word = wordAt(speech[i]!);
    let j = i + 1;
    while (j < speech.length && speech[j]!.start - speech[j - 1]!.end < PAUSE && wordAt(speech[j]!) === word) j++;
    const run = speech.slice(i, j);
    const demote = !!word && isFunctionWord(word.word);
    const known = run.every((p) => p.phoneme !== 'spn');
    for (const s of known ? timedToSegments(run, demote) : phonemesToSegments(wordPhonemes(word?.word ?? ''), run[0]!.start, run.at(-1)!.end, demote)) add(s);
    const next = speech[j];
    if (!next || next.start - run.at(-1)!.end >= PAUSE) close(run.at(-1)!.end);
    i = j;
  }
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
