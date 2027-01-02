// The small gestures beside the expression library (docs/architecture/expressions-in-conversation.md section 3.1):
// a brow flash, a slight draw of the brows, a smile starting to grow, a nod. Several can run at once and none replaces
// an expression. Also what to answer the visitor's words with while he listens, and how a turn ends. Pure.
import type { Level } from './register';

export type Gesture = {
  morphs?: Record<string, number>;
  /** a single nod this deep (degrees) over the whole gesture */
  nod?: number;
  /** seconds */
  onset: number;
  hold: number;
  release: number;
};

export type ReactionFrame = { morphs: Record<string, number>; pitch: number };

const DEG = Math.PI / 180;
const both = (name: string, v: number) => ({ [`${name}Left`]: v, [`${name}Right`]: v });
const brows = (v: number) => ({ browInnerUp: v, ...both('browOuterUp', v) });

const SURPRISE = /\b(guess what|you won'?t believe|did you (hear|know))\b/i;
const LAUGH = /\b(ha(ha)+|lol|lmao|jokes?|funny|hilarious)\b/i;
const WH = /^\W*(so |and |but )?(what|why|how|who|where|when|which)\b|\b(what|why|how|who|where|when|which)\b[^.!]*\?/i;

/** What a listener does at the visitor's words: at most one thing an utterance. */
export function reactionTo(text: string): Gesture | null {
  if (SURPRISE.test(text)) return { morphs: brows(0.45), onset: 0.4, hold: 0.2, release: 0.5 };
  if (LAUGH.test(text)) return { morphs: both('mouthSmile', 0.22), onset: 0.7, hold: 1.2, release: 0.8 };
  if (WH.test(text)) return { morphs: both('browDown', 0.16), onset: 0.5, hold: 0.8, release: 0.6 };
  return null;
}

/** The end of his turn, eyes on the visitor: a small smile or a nod; `asked`: he ended on a question. */
export function turnEnd(level: Level, asked: boolean, rand: () => number): Gesture[] {
  if (level === 'grave') return [];
  const out: Gesture[] = [
    level !== 'serious' && rand() < 0.5
      ? { morphs: both('mouthSmile', 0.2), onset: 0.4, hold: 0.7, release: 0.4 }
      : { nod: level === 'serious' ? 2 : 2.5, onset: 0.15, hold: 0.2, release: 0.25 },
  ];
  if (asked) out.push({ morphs: brows(0.18), onset: 0.3, hold: 0.7, release: 0.5 });
  return out;
}

const ease = (p: number) => (p <= 0 ? 0 : p >= 1 ? 1 : p * p * (3 - 2 * p));

export class Reactions {
  private playing: { g: Gesture; age: number }[] = [];
  reducedMotion = false;

  /** `delay` seconds from now. */
  play(g: Gesture, delay = 0, gain = 1) {
    const morphs = g.morphs && Object.fromEntries(Object.entries(g.morphs).map(([k, v]) => [k, v * gain]));
    this.playing.push({ g: { ...g, ...(morphs ? { morphs } : {}), ...(g.nod ? { nod: g.nod * gain } : {}), ...(this.reducedMotion ? { onset: Math.max(0.5, g.onset) } : {}) }, age: -delay });
  }

  clear() {
    this.playing = [];
  }

  update(dt: number): ReactionFrame {
    const out: ReactionFrame = { morphs: {}, pitch: 0 };
    this.playing = this.playing.filter((p) => (p.age += dt) < p.g.onset + p.g.hold + p.g.release);
    for (const { g, age } of this.playing) {
      if (age <= 0) continue;
      const len = g.onset + g.hold + g.release;
      const env = Math.min(ease(age / g.onset), ease((len - age) / g.release));
      for (const [k, v] of Object.entries(g.morphs ?? {})) out.morphs[k] = Math.max(out.morphs[k] ?? 0, v * env);
      if (g.nod && !this.reducedMotion) out.pitch -= Math.sin((Math.PI * age) / len) ** 2 * g.nod * DEG;
    }
    return out;
  }
}
