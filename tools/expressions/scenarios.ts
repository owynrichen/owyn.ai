// The scripted conversations the expressions are judged with (docs/architecture/expressions-in-conversation.md, Tests):
// what a visitor says, what the server would make of it and what he answers. Made-up text, no recordings.
import type { Mood, Viseme } from '../../shared/protocol.ts';

export type Scenario = {
  id: string;
  /** what the visitor says, in bursts: [starts at s, lasts s, the transcript so far] */
  bursts: Array<[number, number, string]>;
  mood: Mood;
  reply: string;
  joke?: boolean;
};

export const SCENARIOS: Scenario[] = [
  {
    id: 'listening',
    bursts: [[1, 2.6, 'So I was thinking'], [4.1, 2.4, 'So I was thinking about how teams work'], [7, 2.2, 'So I was thinking about how teams work when everyone is remote']],
    mood: 'curious',
    reply: 'Yeah, that takes some care. Writing things down helps a lot. It depends on the team, though.',
  },
  {
    id: 'joke',
    bursts: [[1, 1.6, 'Tell me a joke'], [3, 1.4, 'Tell me a joke, something funny']],
    mood: 'upbeat',
    reply: 'Ha ha, all right. I told my computer I needed a break. It said it would go to sleep.',
    joke: true,
  },
  {
    id: 'serious',
    bursts: [[1, 2, 'I have to tell you something'], [3.6, 2.6, 'I have to tell you something, my dad passed away last week']],
    mood: 'sad',
    reply: "I'm so sorry to hear that. That is really hard. Take the time you need. Do you want to tell me about him?",
  },
  {
    id: 'question',
    bursts: [[1, 2.4, 'What do you do for work?']],
    mood: 'curious',
    reply: 'I lead engineering teams, mostly on the web. What about you? Do you build things too?',
  },
];

/** s of one spoken syllable */
const SYLLABLE = 0.2;
const VOWELS = ['viseme_aa', 'viseme_E', 'viseme_O', 'viseme_I'];

/** A made-up viseme track for the reply: a syllable for every three letters, a pause after each sentence. */
export function trackOf(reply: string): { track: Viseme[]; seconds: number } {
  const track: Viseme[] = [];
  let t = 0;
  let n = 0;
  for (const sentence of reply.match(/[^.!?]+[.!?]+/g) ?? [reply]) {
    const syllables = Math.max(1, Math.round(sentence.trim().length / 3));
    for (let i = 0; i < syllables; i++, n++) {
      track.push({ t, viseme: n % 3 ? 'viseme_DD' : 'viseme_PP', weight: 1, phoneme: n % 3 ? 'D' : 'P' });
      track.push({ t: t + SYLLABLE * 0.4, viseme: VOWELS[n % 4]!, weight: 1, phoneme: `V${n}`, stress: n % 3 === 1 ? 1 : 0 });
      t += SYLLABLE;
    }
    track.push({ t, viseme: 'viseme_sil', weight: 1 });
    t += 0.35;
  }
  return { track, seconds: t };
}
