// How Owyn talks with his hands (docs/architecture/client.md, "Arms, hands and gestures"): from the reply's viseme track (which
// runs ahead of the sound) come its phrases and stressed syllables, from its text what each sentence does (listing, asking,
// not knowing, "I", "you"). A gesture per phrase more often than not, its stroke on the first stressed syllable, small beats on
// the next ones, hands down again in the pauses. Never the same twice in a row. Poses are moved between with critically damped
// springs, so a change of mind half way is as smooth as any other. Pure: no DOM, randomness injected.
import type { Viseme } from '../shared/protocol';
import * as THREE from 'three';
import { noise } from './life';
import { poleOf, SHAPES, type ArmsPose, type HandPose, type ShapeName, type V } from './arms';
import type { Key } from './pose';
import type { ConvState } from './state';

export type Phrase = { start: number; end: number; /** times of stressed syllables */ beats: number[]; /** index of its first syllable */ syllable: number; syllables: number };

/** silence that ends a phrase, s */
const PAUSE = 0.18;

export function phrases(track: Viseme[]): Phrase[] {
  const out: Phrase[] = [];
  let open: Phrase | null = null, silent: number | null = null, n = 0, last = '';
  for (const v of track) {
    if (v.viseme === 'viseme_sil') {
      silent ??= v.t;
      continue;
    }
    if (open && silent !== null && v.t - silent >= PAUSE) open = null;
    if (!open) out.push((open = { start: v.t, end: v.t, beats: [], syllable: n, syllables: 0 }));
    silent = null;
    // a vowel is a syllable; a held one comes as the same phoneme again
    if (v.stress !== undefined && v.phoneme !== last) {
      n++;
      open.syllables++;
      if (v.stress === 1 && v.t - (open.beats.at(-1) ?? -9) > 0.28) open.beats.push(v.t);
    }
    last = v.phoneme ?? '';
    open.end = v.t + 0.12;
  }
  return out;
}

/** Syllables of English text, roughly: enough to find which sentence a phrase of the sound belongs to. */
export function syllables(text: string): number {
  return (text.toLowerCase().match(/[a-z']+|\d+/g) ?? []).reduce((n, w) => {
    if (/\d/.test(w)) return n + 2 * w.length;
    const v = w.replace(/(?<![aeiouy]l)e$|es$|ed$/, '').match(/[aeiouy]+/g)?.length ?? 0;
    return n + Math.max(1, v);
  }, 0);
}

export const GESTURES = ['offer', 'open', 'beat', 'chop', 'precise', 'weigh', 'count', 'self', 'you', 'shrug', 'wave'] as const;
export type Gesture = (typeof GESTURES)[number];

export type Cue = { gesture: Gesture; /** how sure the words are */ chance: number };

/** What a clause asks of the hands, if anything in particular. */
export function cue(text: string): Cue | null {
  const s = text.toLowerCase();
  if (/\b(i (don't|do not) know|not (really |entirely )?sure|no idea|who knows|maybe|perhaps|i guess|hard to say|it depends)\b/.test(s)) return { gesture: 'shrug', chance: 0.8 };
  if (/^\s*(hi|hey|hello|welcome|good (morning|afternoon|evening))\b/.test(s)) return { gesture: 'wave', chance: 0.7 };
  if (/\b(first(ly)?|second(ly)?|third(ly)?|one is|another|for one|two things|three things|a few things|a couple)\b/.test(s) || (s.match(/,/g)?.length ?? 0) >= 2) return { gesture: 'count', chance: 0.85 };
  if (/\b(on the other hand|but|whereas|instead|versus|or else|rather than)\b/.test(s)) return { gesture: 'weigh', chance: 0.55 };
  if (/\b(really|very|never|always|absolutely|huge|important|exactly|definitely|the whole point)\b/.test(s)) return { gesture: 'chop', chance: 0.5 };
  if (/\b(exactly|specific(ally)?|precise(ly)?|detail|little|tiny|the trick|the thing is)\b/.test(s)) return { gesture: 'precise', chance: 0.55 };
  if (/\b(i|i'm|i've|i'd|my|me|myself)\b/.test(s)) return { gesture: 'self', chance: 0.35 };
  if (/\b(you|your|you're|you've)\b/.test(s)) return { gesture: 'you', chance: 0.45 };
  if (/\?\s*$/.test(s)) return { gesture: 'offer', chance: 0.6 };
  return null;
}

/** The reply's text cut into sentences, with where each starts in syllables. */
export function sentences(text: string): Array<{ text: string; from: number; to: number }> {
  let n = 0;
  return (text.match(/[^.!?;]+[.!?;]*/g) ?? []).map((t) => ({ text: t, from: n, to: (n += syllables(t)) }));
}

// ---- the poses, for his left hand: x outward, y from the eyes down, z to the viewer (face mm)
/** `clip`: as the animation clip has the hand (GestureInput.clip) */
export type Rest = Key | 'clip';
export type Style = { rests?: Array<[Rest, Rest]>; held?: [boolean, boolean]; size?: number; /** 0..1 of how the clip holds a resting arm, against hanging loose */ arms?: number };
const key = (at: V, point: V, palm: V, shape: ShapeName, flare = 0.9): Key => ({ at, point, palm, shape, flare });

const STAYS: Record<'set' | 'hips' | 'loose' | 'chest', [number, number]> = { set: [1, 0], hips: [0, 1], loose: [0, 0.5], chest: [0, 0] };

/** the hands when he isn't using them */
export const REST: Record<'clasp' | 'hang' | 'hold', [Key, Key]> = {
  clasp: [key([68, -545, 112], [-0.8, -0.35, 0.3], [-0.35, -0.1, -0.93], 'clasp', 1.1), key([62, -532, 138], [-0.82, -0.4, 0.25], [-0.3, -0.2, -0.93], 'clasp', 1.1)],
  hang: [{ ...key([264, -720, 5], [0.08, -1, 0.15], [-1, 0, 0.1], 'relaxed', 1), on: 'loose' }, { ...key([264, -720, 5], [0.08, -1, 0.15], [-1, 0, 0.1], 'relaxed', 1), on: 'loose' }],
  hold: [key([34, -565, 100], [-0.9, -0.2, 0.35], [-0.2, 0, -1], 'relaxed', 1.1), key([4, -550, 138], [-0.9, -0.15, 0.1], [0, -0.3, -0.95], 'clasp', 1.1)],
};
/** while the visitor talks: hands together and a little raised, still */
export const LISTEN: [Key, Key] = [key([42, -525, 115], [-0.7, 0.1, 0.55], [-0.75, 0, -0.65], 'relaxed', 1.1), key([42, -525, 115], [-0.7, 0.1, 0.55], [-0.75, 0, -0.65], 'relaxed', 1.1)];

/** one hand's gestures, and two hands'; `null`: that hand stays at rest */
type Make = { one?: Key; other?: Key | null; two?: [Key, Key] };
const UP: V = [0, 1, 0];
// (away from his sides, elbows out: held close the arms look stuck to him)
const OPEN = key([252, -440, 130], [0.55, 0.05, 1], [-0.15, 1, 0.1], 'open', 1.7);
const SHRUG = key([262, -425, 100], [0.7, 0.1, 0.75], [0.05, 1, 0.25], 'open', 2);
export const POSES: Record<Exclude<Gesture, 'count'>, Make> = {
  offer: { one: key([185, -450, 165], [0.35, -0.05, 1], UP, 'offer', 1.3) },
  open: { two: [OPEN, OPEN] },
  beat: { one: key([165, -435, 170], [0.1, 0.3, 1], [-0.8, 0.55, 0], 'relaxed', 1.3) },
  chop: { one: key([155, -405, 180], [0, 0.4, 1], [-1, 0, 0.1], 'open', 1.3) },
  precise: { one: key([120, -390, 180], [-0.2, 0.7, 0.65], [-0.7, -0.1, -0.7], 'pinch', 1.2) },
  weigh: { two: [key([232, -420, 150], [0.45, 0, 1], UP, 'offer', 1.6), key([215, -505, 145], [0.45, -0.05, 1], UP, 'offer', 1.4)] },
  self: { one: key([80, -385, 95], [-0.93, 0.35, 0.05], [0, 0, -1], 'relaxed', 1.4) },
  you: { one: key([95, -430, 220], [-0.1, 0.1, 1], [-0.45, 0.9, 0], 'offer') },
  shrug: { two: [SHRUG, SHRUG] },
  wave: { one: key([262, -330, 140], [0.1, 1, 0.15], [-0.1, 0, 1], 'open', 1.5) },
};
/** counting: the hand held up, a finger more each time */
const COUNT: ShapeName[] = ['one', 'two', 'three', 'four', 'open'];
export const counting = (n: number): Key => key([140, -385, 180], [-0.2, 0.95, 0.1], [-0.35, -0.1, -0.93], COUNT[Math.min(Math.max(n, 1), 5) - 1]!, 1.1);

type Plan = { gesture: Gesture; hand: 'left' | 'right' | 'both'; from: number; until: number; beats: number[]; jitter: V; size: number; count: number };

/** s from the start of the movement to the stroke */
const LEAD = 0.42;
/** s the hands stay up after the last phrase with a gesture */
const HOLD = 0.45;
/** a free elbow (Key.follow): how much of the clip's way it takes, and how far it drifts by itself */
const CLIPS_ELBOW = 0.35, DRIFTS = 0.3;

const mix = (a: number, b: number, k: number) => a + (b - a) * k;

export type GestureInput = { state: ConvState; /** the reply being heard: its track and the time in it, s */ speech: { track: Viseme[]; t: number } | null; reduced?: boolean;
  /** where the clip under it all has his hands now (src/motion.ts) */ clip?: [HandPose, HandPose] };

export class Gestures {
  private text = '';
  private parsed: { n: number; list: Phrase[] } = { n: -1, list: [] };
  private decided = 0;
  private plan: Plan | null = null;
  private last: Gesture | null = null;
  private counted = 0;
  private rest: keyof typeof REST = 'clasp';
  private restFor = 0;
  private time = 0;
  private pos: number[] | null = null;
  private vel: number[] = [];
  /** for reviews and tests: hold one gesture (with a count) */
  force: { gesture: Gesture; hand?: Plan['hand']; count?: number } | null = null;
  /** one way to stand at rest, instead of changing now and then */
  still: keyof typeof REST | null = null;
  /** the scene's pose (src/pose.ts): its ways of resting, the hands that stay put, how big the gestures are */
  private style: Style = {};
  private way = 0;

  constructor(private random: () => number = Math.random) {}

  setStyle(style: Style) {
    this.style = style;
    this.way = 0;
    this.restFor = 0;
  }

  /** a new turn: its text starts again */
  newTurn() {
    this.text = '';
    this.decided = 0;
    this.plan = null;
    this.counted = 0;
    this.parsed = { n: -1, list: [] };
  }

  /** reply.text.delta */
  say(delta: string) {
    this.text += delta;
  }

  /** what the hands are doing now, for the debug overlay */
  get current(): string {
    return this.force?.gesture ?? this.plan?.gesture ?? 'rest';
  }

  private pick<T>(list: readonly T[]): T {
    return list[Math.min(list.length - 1, Math.floor(this.random() * list.length))]!;
  }

  /** the gesture of a phrase that is about to be heard, or none */
  private choose(p: Phrase, i: number, list: Phrase[]): Plan | null {
    const all = sentences(this.text);
    const middle = p.syllable + p.syllables / 2;
    const sentence = all.find((s) => middle < s.to) ?? all.at(-1);
    const words = sentence ? cue(sentence.text) : null;
    let gesture: Gesture | null = null;
    if (words?.gesture === 'count' && (this.counted || this.random() < words.chance)) {
      // one more finger each phrase of the list, from the second one on
      this.counted = Math.min(this.counted + 1, 5);
      gesture = 'count';
    } else {
      this.counted = 0;
      if (words && words.gesture !== 'count' && words.gesture !== this.last && this.random() < words.chance) gesture = words.gesture;
      else if (p.end - p.start >= 0.5 && this.random() < 0.68) gesture = this.pick((['offer', 'open', 'beat', 'beat', 'chop', 'precise'] as const).filter((g) => g !== this.last));
    }
    if (!gesture) return null;
    this.last = gesture;
    const stroke = p.beats[0] ?? p.start + 0.15;
    const two = gesture !== 'count' && !!POSES[gesture].two;
    const loose = gesture === 'offer' || gesture === 'beat';
    const r = this.random();
    const hand = two || (loose && r < 0.2) ? 'both' : gesture === 'count' ? 'right' : r < 0.68 ? 'right' : 'left';
    const later = list[i + 1];
    return {
      gesture, hand,
      from: stroke - LEAD,
      until: Math.max(p.end, stroke + 0.5) + (later && later.start - p.end < 0.5 ? later.start - p.end : HOLD),
      beats: p.beats.slice(1),
      jitter: [(this.random() - 0.5) * 34, (this.random() - 0.5) * 40, (this.random() - 0.5) * 24],
      size: 0.75 + this.random() * 0.4,
      count: this.counted,
    };
  }

  private follow(speech: NonNullable<GestureInput['speech']>) {
    const { track, t } = speech;
    if (this.parsed.n !== track.length) this.parsed = { n: track.length, list: phrases(track) };
    const list = this.parsed.list;
    // each phrase once, when its movement has to start
    for (let p = list[this.decided]; p && p.start - LEAD - 0.05 <= t; p = list[this.decided]) {
      const i = this.decided++;
      if (p.end < t) continue;
      const next = this.choose(p, i, list);
      if (next) this.plan = next;
      // (a phrase with no gesture of its own lets the last one finish)
    }
    // beats that came with more of the track, and the phrase's own end
    const now = this.plan && list.find((p) => p.start - LEAD <= this.plan!.from + 0.3 && p.end > this.plan!.from + LEAD - 0.3);
    if (now && this.plan) {
      this.plan.beats = now.beats.slice(1);
      this.plan.until = Math.max(this.plan.until, now.end + HOLD);
    }
    if (this.plan && t > this.plan.until) this.plan = null;
  }

  /** 0..1 on the stressed syllable being heard */
  private accent(input: GestureInput) {
    if (!input.speech || input.state !== 'speaking' || input.reduced) return 0;
    let most = 0;
    for (const p of this.parsed.list)
      for (const b of p.beats) {
        const d = input.speech.t - b - 0.04;
        if (d > -0.16 && d < 0.34) most = Math.max(most, (0.55 + 0.45 * Math.sin(b * 7.3)) * Math.cos((d / (d < 0 ? 0.16 : 0.34)) * (Math.PI / 2)) ** 2);
      }
    return most;
  }

  /** the pose aimed at, flattened (`flat`), then the shrug */
  private aim(input: GestureInput): number[] {
    const speaking = input.state === 'speaking' && !!input.speech;
    const listening = input.state === 'hearing';
    const { rests, held = [false, false], size = 1 } = this.style;
    const own = !this.still && rests ? rests[this.way % rests.length]! : null;
    let base = own ?? REST[this.rest];
    // listening, the hands come together, but for those that stay where they are
    if (listening && !this.still && !input.clip) base = [held[0] ? base[0] : LISTEN[0], held[1] ? base[1] : LISTEN[1]];
    let [left, right] = base.map((k, i) => this.hand(k, i, input)) as [HandPose, HandPose];
    // talking, a free hand comes and goes between where it rests and what the clip does with it
    if (speaking && input.clip && !input.reduced)
      [left, right] = [left, right].map((h, i) => {
        if (held[i]) return h;
        // (a hand whose elbow follows stays where it is laid: the clip moves only that)
        if (h.follow) return h;
        const w = THREE.MathUtils.smoothstep(noise(this.time * 0.55, 51 + 7 * i), -0.55, 0.15), a = flat(h), b = flat(input.clip![i]!);
        return unflat(a.map((v, k) => mix(v, b[k]!, w)), 0);
      }) as [HandPose, HandPose];
    let shrug = 0;
    const plan: Plan | null = this.force
      ? { gesture: this.force.gesture, hand: this.force.hand ?? (POSES[this.force.gesture as 'open']?.two ? 'both' : 'right'), from: 0, until: 1e9, beats: [], jitter: [0, 0, 0], size: 1, count: this.force.count ?? 1 }
      : speaking && !input.reduced ? this.plan : null;
    if (plan && (this.force || input.speech!.t >= plan.from)) {
      const t = input.speech?.t ?? 0;
      const make: Make = plan.gesture === 'count' ? { one: counting(plan.count) } : POSES[plan.gesture];
      // a beat on each further stressed syllable: down and forward, and back
      let beat = 0;
      for (const b of plan.beats) beat = Math.max(beat, Math.max(0, 1 - Math.abs(t - b - 0.03) / (t < b ? 0.16 : 0.24)));
      const strength = plan.gesture === 'chop' || plan.gesture === 'beat' ? 1.7 : plan.gesture === 'self' || plan.gesture === 'wave' ? 0.3 : 1;
      const moved = (k: Key, ph: number): HandPose => {
        const h = this.hand(k, 0, input);
        h.at = [h.at[0] + plan.jitter[0] * ph, h.at[1] + plan.jitter[1] - 24 * beat * strength * plan.size, h.at[2] + plan.jitter[2] + 14 * beat * strength * plan.size];
        h.point = [h.point[0], h.point[1] - 0.18 * beat * strength, h.point[2]];
        if (plan.gesture === 'wave') h.point = [0.05 + 0.35 * Math.sin(this.time * 9), 1, 0.15];
        return h;
      };
      if (make.two) [left, right] = [moved(make.two[0], 1), moved(make.two[1], 0.6)];
      else if (make.one) {
        if (plan.hand !== 'right') left = moved(make.one, 1);
        if (plan.hand !== 'left') right = moved(make.one, plan.hand === 'both' ? 0.5 : 1);
      }
      if (plan.gesture === 'shrug') shrug = 1;
      // the pose's hands: those held stay, the others reach as far as suits it
      const posed = (h: HandPose, k: Rest, i: number): HandPose =>
        held[i] ? this.hand(k, i, input) : size === 1 ? h : { ...h, at: [h.at[0] * size, -500 + (h.at[1] + 500) * size, h.at[2]] };
      [left, right] = [posed(left, base[0], 0), posed(right, base[1], 1)];
    }
    return [...flat(left), ...flat(right), shrug];
  }

  private hand(rest: Rest, i: number, input: GestureInput): HandPose {
    if (rest === 'clip' && input.clip) {
      const k = this.style.arms ?? 1, loose = k < 1 ? flat(this.hand(REST.hang[i]!, i, input)) : null;
      return loose ? unflat(flat(input.clip[i]!).map((v, n) => mix(loose[n]!, v, k)), 0) : input.clip[i]!;
    }
    const k = rest === 'clip' ? REST.hang[i]! : rest;
    const hand: HandPose = { at: [...k.at], point: [...k.point], palm: [...k.palm], flare: k.flare, stays: STAYS[k.on ?? 'chest'], ...(k.elbow && { elbow: k.elbow, leant: 1 }), ...SHAPES[k.shape] };
    return k.follow ? { ...hand, follow: k.follow, pole: this.loose(k.flare, i, input) } : hand;
  }

  /** the way a free elbow points: the pose's, some of the clip's, and never quite still */
  private loose(flare: number, i: number, input: GestureInput): V {
    const own = unit(poleOf(flare)), clip = input.clip?.[i]!.pole;
    const pole = clip ? (own.map((v, n) => mix(v, clip[n]!, CLIPS_ELBOW)) as V) : own;
    if (input.reduced) return pole;
    const drift = (seed: number) => DRIFTS * noise(this.time * 0.4, seed + 5 * i);
    return [pole[0] + drift(61), pole[1], pole[2] + drift(62)];
  }

  /** Advances by dt and returns the pose to show. */
  update(dt: number, input: GestureInput): ArmsPose {
    this.time += dt;
    const speaking = input.state === 'speaking' && !!input.speech;
    if (speaking && !input.reduced && !this.force) this.follow(input.speech!);
    else if (!speaking && input.state !== 'speaking') this.plan = null;
    if (input.state === 'idle' && !input.reduced && (this.restFor -= dt) <= 0) {
      if (this.restFor > -1 && this.time > 5) {
        const ways = this.style.rests?.length ?? 0;
        if (ways > 1) this.way = (this.way + 1 + Math.floor(this.random() * (ways - 1))) % ways;
        else if (!ways) this.rest = this.pick((['clasp', 'clasp', 'hold', 'hang'] as const).filter((r) => r !== this.rest));
      }
      this.restFor = 18 + this.random() * 25;
    }
    if (input.reduced) [this.rest, this.way] = ['clasp', 0];
    if (this.still) this.rest = this.still;
    const goal = this.aim(input);
    if (!this.pos || input.reduced) {
      this.pos = [...goal];
      this.vel = goal.map(() => 0);
    } else {
      // critically damped: quick into a gesture, a little slower back to rest
      const w = this.plan || this.force ? 10.5 : 7;
      const e = Math.exp(-w * dt);
      for (let i = 0; i < goal.length; i++) {
        const off = this.pos[i]! - goal[i]!, k = (this.vel[i]! + w * off) * dt;
        this.vel[i] = (this.vel[i]! - w * k) * e;
        this.pos[i] = goal[i]! + (off + k) * e;
      }
    }
    const p = this.pos, lively = !input.reduced && !!input.clip;
    // (fingers are never quite still, whatever the hand does; laid on something they hardly move, or they would go into it)
    if (lively) for (const [h, at] of [0, N].entries()) for (let k = 9; k < 24; k++) this.pos[at + k]! += dt * 0.35 * (1 - 0.8 * this.pos[at + 28]!) * noise(this.time * 0.9 + Math.floor((k - 9) / 3) * 0.5, 45 + h);
    return { left: unflat(p, 0), right: unflat(p, N), shrug: mix(0, 1, p[2 * N]!), accent: this.accent(input) };
  }
}

/** the arms standing at rest one way, settled */
export function restPose(kind: keyof typeof REST): ArmsPose {
  const g = new Gestures(() => 0.5);
  g.still = kind;
  return g.update(0, { state: 'idle', speech: null, reduced: true });
}

const N = 35;
// at(3) point(3) palm(3) curls(15) spread(1), the elbow's way(3), stays(2), where it leans(3) and how much(1), follow(1)
const flat = (h: HandPose) => [...h.at, ...h.point, ...h.palm, ...h.curl.flat(), h.spread, ...unit(h.pole ?? poleOf(h.flare)), ...(h.stays ?? [0, 0]), ...(h.elbow ?? [h.at[0] + 60, h.at[1], h.at[2] - 230]), h.elbow ? (h.leant ?? 1) : 0, h.follow ?? 0];
const unit = (v: V): V => v.map((x) => x / (Math.hypot(...v) || 1)) as V;
const unflat = (p: number[], i: number): HandPose => ({
  at: p.slice(i, i + 3) as V, point: p.slice(i + 3, i + 6) as V, palm: p.slice(i + 6, i + 9) as V,
  curl: [0, 1, 2, 3, 4].map((f) => p.slice(i + 9 + 3 * f, i + 12 + 3 * f)), spread: p[i + 24]!, pole: p.slice(i + 25, i + 28) as V, stays: [p[i + 28]!, p[i + 29]!], elbow: p.slice(i + 30, i + 33) as V, leant: p[i + 33]!, follow: p[i + 34]!,
});
