// The register of a turn (docs/architecture/expressions-in-conversation.md section 3): how much his face may do,
// read from the visitor's words, the server's mood and his own reply. Within a turn it only gets more restrained. Pure.
import type { Mood } from '../shared/protocol';

export type Level = 'light' | 'neutral' | 'serious' | 'grave';

/** 0..1 multipliers, eased so nothing snaps. `soft`: how much of the still, concerned face shows. */
export type Tone = { smile: number; brows: number; nods: number; soft: number };

const TONES: Record<Level, Tone> = {
  light: { smile: 1, brows: 1, nods: 1, soft: 0 },
  neutral: { smile: 1, brows: 1, nods: 1, soft: 0 },
  serious: { smile: 0, brows: 0.5, nods: 0.5, soft: 0 },
  grave: { smile: 0, brows: 0, nods: 0, soft: 1 },
};
export const NEUTRAL_TONE: Tone = TONES.neutral;

const RANK: Record<Level, number> = { light: 0, neutral: 1, serious: 2, grave: 3 };

const GRAVE_WORDS = /\b(died|passed away|funeral|cancer|diagnos\w+|lost my|laid off|got fired|divorce|depress\w+|suicid\w*|kill myself|want to die|hurt(ing)? myself|self[- ]harm|i('m| am) (so |really |very )?(sad|lonely|anxious|struggling))\b/i;
const SERIOUS_WORDS = /\b(layoffs?|lay off|war|shooting|election|politic\w*|sick|hospital|accident|worried|scared|afraid|angry|upset|frustrat\w+|stupid|useless|hate (you|this))\b/i;
const LIGHT_WORDS = /\b(ha(ha)+|lol|lmao|jokes?|funny|hilarious)\b/i;
/** his reply giving a support line or refusing */
const GRAVE_REPLY = /\b988\b|\b(crisis (line|text)|helpline|lifeline)\b|\b(so sorry|sorry to hear)\b|\bi (can't|cannot|won't) (help|do)( you)?( with)? that\b/i;

/** seconds the ramp from one tone to the next takes */
const EASE_S = 0.4;
/** how long a sad or serious face stays once the turn is over (s) */
const REST_AFTER: Partial<Record<Level, number>> = { serious: 8, grave: 30 };

export class Register {
  level: Level = 'neutral';
  readonly tone: Tone = { ...NEUTRAL_TONE };
  /** the turn before was grave: this one isn't light */
  private after = false;
  private touched = false;
  private quiet = 0;

  /** A new question. */
  newTurn() {
    if (this.touched) this.after = this.level === 'grave';
    this.touched = false;
    this.level = 'neutral';
    this.quiet = 0;
  }

  /** A new visitor. */
  reset() {
    this.level = 'neutral';
    this.after = this.touched = false;
  }

  private restrain(to: 'serious' | 'grave') {
    if (RANK[to] > RANK[this.level]) this.level = to;
  }

  private cheer() {
    if (this.level === 'neutral' && !this.after) this.level = 'light';
  }

  /** The visitor's words, partial or final. */
  visitorSaid(text: string) {
    this.touched = true;
    if (GRAVE_WORDS.test(text)) this.restrain('grave');
    else if (SERIOUS_WORDS.test(text)) this.restrain('serious');
    else if (LIGHT_WORDS.test(text)) this.cheer();
  }

  mood(m: Mood) {
    this.touched = true;
    if (m === 'sad' || m === 'distressed') this.restrain('grave');
    else if (m === 'frustrated' || m === 'hostile') this.restrain('serious');
    else if (m === 'upbeat') this.cheer();
  }

  /** His reply so far. */
  reply(text: string) {
    if (!GRAVE_REPLY.test(text)) return;
    this.touched = true;
    this.restrain('grave');
  }

  /** `idle`: nothing is being said; after a while the face may smile again. */
  update(dt: number, idle = false): Tone {
    this.quiet = idle ? this.quiet + dt : 0;
    const rest = REST_AFTER[this.level];
    if (rest && this.quiet >= rest) {
      if (this.level === 'grave') this.after = true;
      this.level = 'neutral';
      this.touched = false;
    }
    const goal = TONES[this.level];
    const step = dt / EASE_S;
    for (const k of Object.keys(goal) as (keyof Tone)[]) {
      const d = goal[k] - this.tone[k];
      this.tone[k] = Math.abs(d) <= step ? goal[k] : this.tone[k] + Math.sign(d) * step;
    }
    return this.tone;
  }
}

const SMILE_KEYS = /^(mouthSmile|mouthSmirk|cheekSquint)/;

/** Takes the smiles of any layer down to what the register allows (in place). */
export function restrain(morphs: Record<string, number>, tone: Tone): Record<string, number> {
  if (tone.smile < 1) for (const k of Object.keys(morphs)) if (SMILE_KEYS.test(k)) morphs[k]! *= tone.smile;
  return morphs;
}

/** The still, attentive face for sad news: inner brows up a little, the mouth barely down. */
export function softFace(tone: Tone): Record<string, number> {
  const k = tone.soft;
  return k > 0 ? { browInnerUp: 0.32 * k, browDownLeft: 0.06 * k, browDownRight: 0.06 * k, mouthFrownLeft: 0.08 * k, mouthFrownRight: 0.08 * k } : {};
}
