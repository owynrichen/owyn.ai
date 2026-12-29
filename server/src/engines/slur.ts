// Drunk mode's slurred speech (docs/architecture/tts.md, Drunk mode): neither TTS engine can slur, so the text is
// bent on its way to the voice. Only the TTS input changes; captions, checks and history keep the clean text, and the
// visemes are made from what is said. Lowercase words only: names, sentence starts and numbers stay as they are.
import type { SpeechStream, TTS } from './types.ts';

/** the same word in the same place always slurs the same way (tests, and `previous_text`) */
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

const BENDS: Array<(w: string) => string> = [
  // a drawn-out vowel: "so" -> "sooo"
  (w) => w.replace(/[aeiou](?![aeiou])/, (v) => v + v + v),
  // a softened s: "just" -> "jusht"
  (w) => w.replace(/s(?=t|$)|(?<!s)s(?=[aeiou])/, 'sh'),
  // a dropped g: "flying" -> "flyin'"
  (w) => w.replace(/ing$/, "in'"),
];

export function slur(text: string): string {
  let at = 0;
  const bent = text.replace(/(?<![\p{L}\p{N}'’])\p{Ll}{2,}(?![\p{L}\p{N}'’])/gu, (w) => {
    const h = hash(`${w} ${at++}`);
    // not one the reply already drew out ("sooo")
    if (h % 5 > 1 || w === 'hic' || /(.)\1\1/.test(w)) return w;
    for (let i = 0; i < BENDS.length; i++) {
      const out = BENDS[(h + i) % BENDS.length]!(w);
      if (out !== w) return out;
    }
    return w;
  });
  // the odd hiccup, between two words
  const h = hash(text);
  const gaps = [...bent.matchAll(/ (?=\p{Ll})/gu)];
  if (h % 4 || !gaps.length || /\bhi+c\b/i.test(text)) return bent;
  const i = gaps[(h >>> 2) % gaps.length]!.index;
  return `${bent.slice(0, i)}, hic,${bent.slice(i)}`;
}

/** `tts`, slurring what it is given while `on()` says so (asked for each piece, so distress sobers him mid-reply) */
export function slurred(tts: TTS, on: () => boolean): TTS {
  const bend = (text: string) => (on() ? slur(text) : text);
  const out: TTS = {
    sampleRate: tts.sampleRate,
    get model() {
      return tts.model;
    },
    speak: (text, signal, previousText, settings) => tts.speak(bend(text), signal, previousText, settings),
    voiceSettings: () => tts.voiceSettings?.() ?? Promise.resolve(null),
  };
  if (tts.openStream)
    out.openStream = (signal, settings): SpeechStream => {
      const stream = tts.openStream!(signal, settings);
      return { push: (text) => stream.push(bend(text)), end: () => stream.end(), [Symbol.asyncIterator]: () => stream[Symbol.asyncIterator]() };
    };
  return out;
}
