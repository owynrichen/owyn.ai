// Visemes for a voice that reports no timings (the fallback TTS): word times are estimated from the text (a constant
// per phoneme, fitted to Pocket TTS's "george" voice, 9% mean error over 20 sentences), re-anchored at the pauses
// heard after punctuation, and the last words are fitted to where the speech really ended. The client's envelope gate
// keeps the mouth shut in silence whatever this says.
import type { Viseme } from '../../../shared/protocol.ts';
import { wordPhonemes } from './phonemes.ts';
import { PAUSE, wordsToVisemes } from './visemes.ts';

const PHONEME = 0.057;
const COMMA = 0.25;
const STOP = 0.5;
/** a word is released once this much audio past its start has arrived, so the last ones can be fitted at the end */
const LOOKAHEAD = 0.4;
/** how far a heard pause may be from where the text puts it */
const REACH = 0.6;

type Word = { word: string; length: number; pause: number };

export class EstimatedVisemes {
  private words: Word[];
  private next = 0;
  private at: number | null = null; // where the next word starts
  private perPhoneme = PHONEME;
  private gaps: Array<[number, number]> = [];
  private end = 0; // last sound
  private segment = { start: 0, phonemes: 0 };

  constructor(text: string) {
    this.words = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’]*([^\p{L}\p{N}]*)/gu)].map((m) => {
      const word = m[0].slice(0, m[0].length - m[1]!.length);
      return { word, length: Math.max(1, wordPhonemes(word).length), pause: /[.!?…]/.test(m[1]!) ? STOP : /[,;:—]/.test(m[1]!) ? COMMA : 0 };
    });
  }

  /** speech heard up to `t` seconds (of the audio as played) */
  sound(t: number) {
    this.at ??= Math.max(0, t - 0.01);
    this.end = t;
  }

  /** a silent stretch inside the speech */
  silence(from: number, to: number) {
    if (to - from >= PAUSE) this.gaps.push([from, to]);
  }

  /** the visemes that are due with `received` seconds of audio known; `final` = the audio is complete */
  take(received: number, final = false): Viseme[] {
    if (this.at === null) return [];
    let scale = 1;
    if (final) {
      const rest = this.words.slice(this.next);
      const planned = rest.reduce((s, w, i) => s + w.length * this.perPhoneme + (i < rest.length - 1 ? w.pause : 0), 0);
      if (planned > 0) scale = Math.min(1.8, Math.max(0.5, (this.end - this.at) / planned));
    }
    const out: Viseme[] = [];
    while (this.next < this.words.length && (final || received >= this.at + (this.next ? LOOKAHEAD : 0.05))) {
      const w = this.words[this.next]!;
      const start: number = this.at;
      if (this.next === 0) this.segment = { start, phonemes: 0 };
      let end = start + w.length * this.perPhoneme * scale;
      let following = end + w.pause * scale;
      if (w.pause && !final) {
        const i = this.gaps.findIndex(([from]) => Math.abs(from - end) < REACH);
        // wait for the pause after punctuation to be heard before timing what follows it
        if (i < 0 && received < following + REACH) break;
        if (i >= 0) {
          const [from, to] = this.gaps[i]!;
          this.gaps.splice(0, i + 1);
          const phonemes = this.segment.phonemes + w.length;
          const heard = (from - this.segment.start) / phonemes;
          this.perPhoneme = Math.min(PHONEME * 1.35, Math.max(PHONEME * 0.7, (this.perPhoneme + heard) / 2));
          end = Math.max(start + 0.05, from);
          following = to;
          this.segment = { start: to, phonemes: -w.length };
        }
      }
      this.segment.phonemes += w.length;
      out.push(...wordsToVisemes([{ word: w.word, start, end, pause: !!w.pause }], 0, !!w.pause || this.next === this.words.length - 1));
      this.at = following;
      this.next++;
    }
    return out;
  }
}
