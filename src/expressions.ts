// The expression library (docs/architecture/lipsync-spec.md section 8): Owyn's measured expressions as data
// (expressions.json), a player that runs one at a time (onset, hold, release, head pose, nods) and a director that
// decides when: the thinking face, the visitor talking, the reply's words and now and then while idle. Never on every
// sentence. The mouth keys give way to lip-sync in src/mouth.ts. Pure: the avatar and the eval drive it the same way.
import library from './expressions.json';
import type { Mood } from '../shared/protocol';
import { reactionTo, Reactions, turnEnd } from './reactions';
import { Register, type Tone } from './register';

export type Expression = {
  id: string;
  label: string;
  /** measured: Owyn's own take; provisional: not recorded, a candidate recipe */
  source: string;
  /** default intensity in use (his posed takes are full strength) */
  level: number;
  weights: Record<string, number>;
  onsetMs: number;
  holdMs: number;
  releaseMs: number;
  /** degrees: yaw to his left, pitch up, roll to his right shoulder */
  head: { yaw: number; pitch: number; roll: number };
  /** while held: swing (peak to peak, degrees) and rate; `shake` turns the head instead of nodding */
  nod?: { deg: number; hz: number; shake?: boolean };
  added?: string[];
  /** measured weights that were raised in `weights`, because his brow moved further (mm) than MediaPipe's weight says */
  measured?: Record<string, number>;
};

export const EXPRESSIONS_LIBRARY: Expression[] = library.expressions as unknown as Expression[];
const BY_ID = new Map(EXPRESSIONS_LIBRARY.map((e) => [e.id, e]));
const ALIASES: Record<string, string> = { smile: 'warm', hmm: 'considering', press: 'considering', brow: 'listener', brows: 'listener', laugh: 'amused', surprise: 'surprised' };
export const findExpression = (name: string): Expression | undefined => BY_ID.get(ALIASES[name] ?? name);

const DEG = Math.PI / 180;
/** his takes snap off in 130 ms (a posed face being dropped): in use nothing comes or goes faster than this (ms) */
const MIN_ONSET = 150;
const MIN_RELEASE = 350;
/** reduced motion: slower, and the head stays still */
const REDUCED_ONSET = 500;
/** smiles: onset and release at least this, held at most that (ms) */
const SMILE_RAMP = 400;
const SMILE_HOLD = 2000;
/** how fast a replaced expression leaves (ms) */
const REPLACED_MS = 300;

const ease = (p: number) => (p <= 0 ? 0 : p >= 1 ? 1 : p * p * (3 - 2 * p));

export type ExpressionFrame = { morphs: Record<string, number>; yaw: number; pitch: number; roll: number };

/** `gain` scales the recipe's level; `test`: played by hand, so hold and loop apply until something replaces it */
type Playing = { e: Expression; gain: number; age: number; onset: number; hold: number; release: number; delay: number; test: boolean };

/** how fast a held weight follows its slider (ms, time constant) */
const HELD_EASE = 90;
/** pause between two plays of a looped expression (ms) */
const LOOP_GAP = 600;

/** envelope 0..1 of a playing expression at its age (ms) */
function level(p: Playing): number {
  const a = p.age - p.delay;
  if (a <= 0) return 0;
  return Math.min(ease(a / p.onset), 1 - ease((a - p.onset - p.hold) / p.release));
}

export class ExpressionPlayer {
  private playing: Playing[] = [];
  reducedMotion = false;
  /** the Expressions panel: weights held by hand (1 = as in use), mixed on top of whatever plays */
  readonly held: Record<string, number> = {};
  private eased: Record<string, number> = {};
  private time = 0;
  /** scales the whole expression layer */
  strength = 1;
  /** played by hand: freeze at the peak / start again when it ends */
  freeze = false;
  loop = false;
  /** the expression asked for last (null once it has ended) */
  get current(): string | null {
    return this.playing.at(-1)?.e.id ?? null;
  }

  /** Starts an expression (`gain` scales its level) and lets any other leave. Unknown names are ignored. */
  play(name: string | Expression, gain = 1, delaySec = 0, test = false): boolean {
    const e = typeof name === 'string' ? findExpression(name) : name;
    if (!e) return false;
    const delay = delaySec * 1000;
    this.releaseAll(REPLACED_MS, delay);
    // in use a smile comes and goes slowly and isn't held long
    const smiles = !test && (e.weights.mouthSmileLeft ?? 0) > 0.3;
    this.playing.push({
      e,
      gain,
      test,
      age: 0,
      delay,
      onset: Math.max(this.reducedMotion ? REDUCED_ONSET : smiles ? SMILE_RAMP : MIN_ONSET, e.onsetMs),
      hold: smiles ? Math.min(SMILE_HOLD, e.holdMs) : e.holdMs,
      release: Math.max(smiles ? SMILE_RAMP : MIN_RELEASE, e.releaseMs),
    });
    return true;
  }

  /** Lets everything go (barge-in, a new turn). */
  stop(releaseMs = REPLACED_MS) {
    this.releaseAll(releaseMs, 0);
  }

  /** Drops held weights, hold and loop, and lets what is playing leave. */
  stopAll() {
    for (const k of Object.keys(this.held)) delete this.held[k];
    this.freeze = this.loop = false;
    this.stop();
  }

  private releaseAll(releaseMs: number, afterMs: number) {
    this.playing = this.playing.filter((p) => p.age > p.delay); // never started: drop
    for (const p of this.playing) {
      p.test = false;
      const into = p.age - p.delay;
      if (into >= p.onset + p.hold) continue; // already leaving
      // end the hold where the next one starts; keep the level continuous by shortening the onset if still rising
      if (into + afterMs < p.onset) {
        p.gain *= ease((into + afterMs) / p.onset);
        p.onset = Math.max(1, into + afterMs);
      }
      p.hold = Math.max(0, into + afterMs - p.onset);
      p.release = releaseMs;
    }
  }

  update(dt: number): ExpressionFrame {
    const out: ExpressionFrame = { morphs: {}, yaw: 0, pitch: 0, roll: 0 };
    this.time += dt * 1000;
    for (const p of this.playing) {
      const peak = p.delay + p.onset;
      const leaving = p.age > peak + p.hold;
      p.age += dt * 1000;
      if (!p.test) continue;
      if (this.freeze && !leaving) p.age = Math.min(p.age, peak);
      else if (this.loop && p.age >= peak + p.hold + p.release) {
        p.age = 0;
        p.delay = LOOP_GAP;
      }
    }
    this.playing = this.playing.filter((p) => p.age - p.delay < p.onset + p.hold + p.release);
    for (const p of this.playing) {
      const env = level(p);
      this.add(out, p.e, env * p.gain * p.e.level, env, p.age - p.delay);
    }
    const a = 1 - Math.exp(-(dt * 1000) / HELD_EASE);
    for (const id of new Set([...Object.keys(this.held), ...Object.keys(this.eased)])) {
      const e = BY_ID.get(id);
      const want = this.held[id] ?? 0;
      let w = this.eased[id] ?? 0;
      w += (want - w) * a;
      if (!e || (!want && w < 0.001)) {
        delete this.eased[id];
        continue;
      }
      this.eased[id] = w;
      this.add(out, e, w * e.level, Math.min(1, w), this.time);
    }
    if (this.strength !== 1) {
      for (const k of Object.keys(out.morphs)) out.morphs[k]! *= this.strength;
      out.yaw *= this.strength;
      out.pitch *= this.strength;
      out.roll *= this.strength;
    }
    return out;
  }

  /** Adds one expression at strength `k`; `env` sizes its nod, `ms` is the nod's clock. */
  private add(out: ExpressionFrame, e: Expression, k: number, env: number, ms: number) {
    if (k <= 0) return;
    for (const [key, w] of Object.entries(e.weights)) out.morphs[key] = (out.morphs[key] ?? 0) + w * k;
    if (this.reducedMotion) return;
    out.yaw += e.head.yaw * DEG * k;
    out.pitch += e.head.pitch * DEG * k;
    out.roll += e.head.roll * DEG * k;
    const n = e.nod;
    if (!n) return;
    const swing = (n.deg / 2) * DEG * Math.sin((2 * Math.PI * n.hz * Math.max(0, ms)) / 1000) * env;
    if (n.shake) out.yaw += swing;
    else out.pitch += swing;
  }
}

/** Reply cues: the first that matches a sentence wins. `gain` < 1 plays it smaller. */
const CUES: ReadonlyArray<{ re: RegExp; id: string; gain?: number; smile?: boolean }> = [
  { re: /\b(sorry to hear|that('s| is) (really )?(hard|tough|rough|awful)|condolences|so sorry)\b/i, id: 'concerned' },
  { re: /\b(ha(ha)+|heh|that('s| is) funny|hilarious|joke|joking|kidding)\b/i, id: 'amused', smile: true },
  { re: /\b(pixels|digital (twin|version|me)|just a(n)? (ai|computer|program))\b/i, id: 'sheepish' },
  { re: /\b(not quite|not really|i('d| would) disagree|i don't think so)\b/i, id: 'disagree' },
  { re: /\b(back in the day|myspace|i used to|those days)\b/i, id: 'nostalgic' },
  { re: /\b(hmm+|not sure|hard to say|let me think|it depends|good question)\b/i, id: 'considering', gain: 0.8 },
  { re: /\b(wow|no way|really\?)/i, id: 'surprised', gain: 0.6 },
  { re: /\b(proud|shipped|we built|my team)\b/i, id: 'proud', smile: true, gain: 0.8 },
  { re: /\b(awesome|amazing|fantastic|love (it|that|this)|favou?rite)\b/i, id: 'grin', smile: true, gain: 0.8 },
  { re: /\b(thanks|thank you|nice to meet|great to (meet|see|hear))\b|^\s*(hi|hey|hello)\b/i, id: 'warm', smile: true },
  { re: /^\s*(yeah|yes|yep|absolutely|definitely|totally|exactly|for sure)\b/i, id: 'agree', smile: true, gain: 0.8 },
];
export const cueFor = (sentence: string) => CUES.find((c) => c.re.test(sentence));

/** at most this many reply cues per turn, and this long (s) between any two cued or idle expressions */
const CUES_PER_TURN = 2;
const GAP_S = 9;
/** not every match shows */
const CHANCE = 0.75;
/** how fast a reply is spoken, to place a cue at its sentence (characters per second) */
const CHARS_PER_S = 15;
/** all a serious or grave turn may add from the library */
const SOBER = new Set(['concerned', 'considering', 'thinking', 'disagree']);

/** how much and how often (setting `liveliness`) */
const LIVELINESS = {
  calm: { strength: 0.6, gap: 2, chance: 0.4 },
  normal: { strength: 1, gap: 1, chance: CHANCE },
  lively: { strength: 1.2, gap: 0.8, chance: 0.85 },
};
export type Liveliness = keyof typeof LIVELINESS;
/** while he talks, what the automatic layer may ask for, before the lip-sync takes a third off the mouth's corners */
const TALKING_CAPS: ReadonlyArray<[RegExp, number]> = [[/^mouthSmile/, 0.5], [/^mouthSmirk/, 0.6], [/^eyeSquint/, 0.25]];
const TALKING_HEAD = 6 * (Math.PI / 180);
/** a kiosk is seen from farther away: head moves and brows read this much bigger */
const FAR_VIEW = 1.2;
/** a reply this long as he starts it (characters): he looks away for a moment first */
const LONG_REPLY = 120;
const WH_QUESTION = /^\W*(so |and |but )?(what|why|how|who|where|when|which)\b/i;
/** idle: seconds between small expressions; hearing: how long the visitor talks before the brows may go up */
const IDLE_MIN_S = 25;
const IDLE_SPAN_S = 30;
const LISTEN_AFTER_S = 3.5;

export type DirectorState = 'intro' | 'idle' | 'hearing' | 'thinking' | 'speaking';

export class ExpressionDirector {
  private t = 0;
  private lastAt = -Infinity;
  private lastId = '';
  private nextIdle: number;
  private state: DirectorState = 'intro';
  private since = 0;
  private listened = false;
  private considered = false;
  /** how much the face may do this turn (src/register.ts) */
  readonly register = new Register();
  /** the small gestures that run beside the library (src/reactions.ts) */
  readonly reactions = new Reactions();
  private reacted = false;
  private joked = false;
  private liveliness: Liveliness = 'normal';
  /** a kiosk */
  farView = false;
  /** the head shown has the smirk keys */
  hasSmirk = true;
  private cutOff = false;
  private mood: Mood = 'neutral';
  private reply = '';
  private read = 0;
  private cues = 0;
  private speakStart = -1;
  private automatic = false;
  private playingAutomatic = false;
  /** ?expr=: this one (or `all`) on a loop, nothing else */
  private forced: { ids: string[]; gain: number; i: number; next: number } | null = null;

  constructor(readonly player: ExpressionPlayer = new ExpressionPlayer(), private rand: () => number = Math.random) {
    this.nextIdle = IDLE_MIN_S;
  }

  /** Automatic library reactions are opt-in; manual playback is independent. */
  setAutomatic(on: boolean) {
    if (this.automatic === on) return;
    this.automatic = on;
    if (!on && this.playingAutomatic) this.player.stop();
    if (!on) this.playingAutomatic = false;
  }

  /** `name`, `name:gain` or `all` on a loop, `off` for none at all, null for the normal triggers. */
  force(spec: string | null) {
    this.forced = null;
    this.playingAutomatic = false;
    if (!spec) return this.player.stop();
    const [name = '', g] = spec.split(':');
    const ids = name === 'all' ? EXPRESSIONS_LIBRARY.map((e) => e.id) : findExpression(name) ? [name] : [];
    if (name === 'off') this.player.stop();
    if (ids.length || name === 'off') this.forced = { ids, gain: Number(g) || 1, i: 0, next: this.t };
  }

  /** Once now, by hand (the debug buttons and the Expressions panel). */
  fire(id: string | Expression) {
    if (this.player.play(id, 1, 0, true)) this.playingAutomatic = false;
  }

  /** A new question: forget the last reply. */
  newTurn() {
    this.reply = '';
    this.read = this.cues = 0;
    this.speakStart = -1;
    this.register.newTurn();
    this.reacted = false;
    this.joked = false;
    this.mood = 'neutral';
    this.considered = false;
  }

  /** Barge-in or stop: the face lets go. */
  interrupt() {
    this.newTurn();
    this.cutOff = true;
    this.reactions.clear();
    if (!this.forced) this.player.stop();
  }

  visitorSaid(text: string) {
    this.register.visitorSaid(text);
    const g = this.reacted || !this.automatic || this.forced || this.register.level === 'grave' ? null : reactionTo(text);
    if (!g) return;
    this.reacted = true;
    // a smile never starts at serious words; the brows are smaller then
    if (this.sober && g.morphs?.mouthSmileLeft) return;
    this.reactions.play(g, 0, (this.sober ? 0.5 : 1) * this.level.strength);
  }

  /**
   * The server's reading of the visitor's mood this turn (protocol `mood`), on top of visitorSaid: it sets the
   * register, and upbeat starts the reply warm.
   */
  visitorMood(mood: Mood) {
    this.mood = mood;
    this.register.mood(mood);
  }

  setLiveliness(l: string | null) {
    this.liveliness = l === 'calm' || l === 'lively' ? l : 'normal';
  }

  /** the server says this reply was a joke (`turn.end`): the wry face once it has been said */
  joke() {
    this.joked = true;
  }

  get longReply() {
    return this.reply.length > LONG_REPLY;
  }

  private get level() {
    return LIVELINESS[this.liveliness];
  }

  replyDelta(text: string) {
    this.reply += text;
    this.register.reply(this.reply);
  }

  /** what the register lets the face do right now */
  get tone(): Tone {
    return this.register.tone;
  }

  /** serious or grave: no smiles, no brow raises from the library */
  private get sober() {
    return this.register.level === 'serious' || this.register.level === 'grave';
  }

  private play(id: string, gain: number, delay = 0) {
    // ±15 % so it never looks the same twice
    if (!this.player.play(id, gain * this.level.strength * (0.85 + this.rand() * 0.3), delay)) return;
    this.playingAutomatic = true;
    this.lastId = id;
    this.lastAt = this.t + delay;
  }

  private free(id: string, delay = 0) {
    return this.t + delay - this.lastAt >= GAP_S * this.level.gap && id !== this.lastId;
  }

  /** brows for a question of his: drawn a little through a wh-question, up on the last words of any other */
  private question(sentence: string, from: number, to: number) {
    const tone = this.register.level === 'grave' ? 0 : this.sober ? 0.5 : 1;
    if (!tone) return;
    const start = Math.max(0, this.speakStart + from / CHARS_PER_S - this.t);
    const end = Math.max(0, this.speakStart + to / CHARS_PER_S - this.t);
    const k = tone * this.level.strength;
    if (WH_QUESTION.test(sentence)) this.reactions.play({ morphs: { browDownLeft: 0.2, browDownRight: 0.2 }, onset: 0.4, hold: Math.max(0.2, end - start - 0.4), release: 0.4 }, start, k);
    else this.reactions.play({ morphs: { browInnerUp: 0.3, browOuterUpLeft: 0.3, browOuterUpRight: 0.3 }, onset: 0.25, hold: 0.25, release: 0.4 }, Math.max(start, end - 0.6), k);
  }

  /** his turn is over: how he hands it back */
  private endTurn() {
    const level = this.register.level;
    if (this.joked && (level === 'light' || level === 'neutral')) {
      const wry = findExpression('wry')!;
      const morphs = this.hasSmirk ? wry.weights : { mouthSmileLeft: 0.5, mouthSmileRight: 0.5 };
      return this.reactions.play({ morphs, onset: 0.4, hold: wry.holdMs / 1000, release: wry.releaseMs / 1000 }, 0.1, this.level.strength);
    }
    for (const g of turnEnd(level, /\?\s*$/.test(this.reply), this.rand)) this.reactions.play(g, 0, this.level.strength);
  }

  /** the library's frame with the small gestures on top */
  private frame(dt: number): ExpressionFrame {
    const out = this.player.update(dt);
    const r = this.reactions.update(dt);
    // while he listens to something light, the hint of a smile
    if (this.automatic && this.state === 'hearing' && this.register.level === 'light') for (const k of ['mouthSmileLeft', 'mouthSmileRight']) r.morphs[k] = Math.max(r.morphs[k] ?? 0, 0.05);
    for (const [k, v] of Object.entries(r.morphs)) out.morphs[k] = (out.morphs[k] ?? 0) + v;
    out.pitch += r.pitch;
    if (this.state === 'speaking' && this.playingAutomatic) {
      for (const [re, max] of TALKING_CAPS) for (const k of Object.keys(out.morphs)) if (re.test(k)) out.morphs[k] = Math.min(max, out.morphs[k]!);
      delete out.morphs.jawOpen;
      const head = (a: number) => Math.max(-TALKING_HEAD, Math.min(TALKING_HEAD, a));
      out.yaw = head(out.yaw);
      out.pitch = head(out.pitch);
      out.roll = head(out.roll);
    }
    if (this.farView && this.automatic) {
      for (const k of Object.keys(out.morphs)) if (k.startsWith('brow')) out.morphs[k] = Math.min(1, out.morphs[k]! * FAR_VIEW);
      out.yaw *= FAR_VIEW;
      out.pitch *= FAR_VIEW;
      out.roll *= FAR_VIEW;
    }
    return out;
  }

  /** `thinking`: life.ts's sub-phase. */
  update(dt: number, state: DirectorState, thinking: string | null = null): ExpressionFrame {
    this.t += dt;
    const t = this.t;
    this.register.update(dt, state === 'idle' || state === 'intro');
    if (state !== this.state) {
      const was = this.state;
      this.state = state;
      this.since = t;
      this.listened = false;
      if (state === 'hearing' && was !== 'thinking') this.newTurn();
      if (state === 'speaking') {
        this.speakStart = t;
        if (this.automatic && !this.forced && this.mood === 'upbeat' && !this.sober && this.free('warm')) this.play('warm', 0.8);
      }
      this.nextIdle = t + IDLE_MIN_S + this.rand() * IDLE_SPAN_S;
      if (was === 'speaking' && state === 'idle' && !this.cutOff && this.automatic && !this.forced) this.endTurn();
      if (state === 'thinking' || state === 'speaking') this.cutOff = false;
    }
    const f = this.forced;
    if (f) {
      if (f.ids.length && t >= f.next) {
        const id = f.ids[f.i++ % f.ids.length]!;
        this.player.play(id, f.gain);
        const e = findExpression(id)!;
        f.next = t + (Math.max(MIN_ONSET, e.onsetMs) + e.holdMs + Math.max(MIN_RELEASE, e.releaseMs)) / 1000 + 0.8;
      }
      return this.frame(dt);
    }
    this.reactions.reducedMotion = this.player.reducedMotion;

    if (!this.automatic) {
      // Do not replay old text or mid-state reactions when the switch is enabled later.
      this.read = this.reply.length;
      if (state === 'thinking') this.considered = true;
      if (state === 'hearing') this.listened = true;
      if (state === 'idle') this.nextIdle = t + IDLE_MIN_S + this.rand() * IDLE_SPAN_S;
      return this.frame(dt);
    }

    if (state === 'thinking' && thinking === 'considering' && !this.considered) {
      this.considered = true;
      if (this.register.level === 'grave') {
        // the still, soft face is already showing (softFace)
      } else if (this.rand() < 0.5) this.play(this.rand() < 0.6 ? 'considering' : 'thinking', 0.7);
    }
    if (state === 'hearing' && !this.listened && t - this.since >= LISTEN_AFTER_S) {
      this.listened = true;
      if (!this.sober && this.free('listener') && this.rand() < 0.35) this.play('listener', 0.7);
    }
    if (state === 'speaking') this.readReply();
    if (state === 'idle' && t >= this.nextIdle) {
      this.nextIdle = t + IDLE_MIN_S + this.rand() * IDLE_SPAN_S;
      const id = this.rand() < 0.6 ? 'polite' : 'interested';
      if (!this.sober && !this.player.reducedMotion && this.free(id)) this.play(id, 0.6);
    }
    return this.frame(dt);
  }

  /** Looks for a cue in each whole sentence of the reply and schedules it for about when it is said. */
  private readReply() {
    const sentence = /[^.!?]*[.!?]+/g;
    sentence.lastIndex = this.read;
    for (let m = sentence.exec(this.reply); m; m = sentence.exec(this.reply)) {
      this.read = sentence.lastIndex;
      if (m[0].endsWith('?')) this.question(m[0].trim(), m.index, sentence.lastIndex);
      const cue = cueFor(m[0]);
      if (!cue || (this.liveliness === 'calm' && cue.id === 'grin') || (this.sober && !SOBER.has(cue.id)) || this.cues >= CUES_PER_TURN) continue;
      const delay = Math.max(0, this.speakStart + m.index / CHARS_PER_S - this.t);
      if ((this.register.level === 'grave' && cue.id !== 'concerned') || !this.free(cue.id, delay) || this.rand() >= this.level.chance) continue;
      this.cues++;
      this.play(cue.id, cue.gain ?? 1, delay);
    }
  }
}
