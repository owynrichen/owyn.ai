// Who to look at. A small tracker gives faces stable ids across detections (nearest centre), smooths each face's
// position (One Euro), and drops faces unseen for a moment. The attention policy then picks one, like a person would:
// - hold attention on someone for 3-6 s before reconsidering;
// - while the visitor is talking (state `hearing`), look at the active speaker (speaker.ts: mouth movement while the
//   VAD hears speech; without mouth data, the largest/closest face, after 1 s); switch as soon as the estimate does
//   (it has its own ~0.25 s hysteresis; the eyes jump first and the head follows in gaze.ts); no glances away;
// - thinking: stay with whoever asked (the speaker at the end of their turn);
// - while Owyn talks to a group, share his gaze: start with whoever asked, hold on one person for about a phrase
//   (`phraseS`), then move on, favouring the asker; now and then a short glance at a quiet person;
// - otherwise, when the hold runs out with several people there, sometimes glance at another person (0.6-1.2 s, then
//   back), sometimes move attention to them;
// - look briefly at a newcomer once they have been in view for 0.3 s (not while listening);
// - never look at someone turned away (|yaw| > maxYaw); if everyone is, no target;
// - nobody there: no target (the caller falls back to idle saccades and pointer gaze).
// Thinking-time gaze aversion is an offset in life.ts on top of this target, so it still wins while thinking.
import type { Vec3 } from '../gaze';
import type { ConvState } from '../state';
import type { FaceBox } from './mapping';
import { OneEuro3 } from './smoothing';

export type Detection = { box: FaceBox; pos: Vec3 };

export type Track = {
  id: number;
  box: FaceBox;
  /** smoothed screen-space position, metres */
  pos: Vec3;
  firstSeen: number;
  lastSeen: number;
  greeted: boolean;
  filter: OneEuro3;
};

/** One Euro settings for face positions (metres): calm when still, ~0.1 s lag when walking */
export const SMOOTH_MIN_CUTOFF = 0.5;
export const SMOOTH_BETA = 0.6;

const centre = (b: FaceBox) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

export class FaceTracker {
  tracks: Track[] = [];
  private nextId = 1;

  /** seconds a face may go undetected before it is dropped */
  constructor(private keep = 0.8) {}

  /** `now` in seconds. Greedy nearest-centre matching, gated by face size. */
  update(now: number, dets: Detection[]): Track[] {
    const free = new Set(this.tracks);
    const pairs: Array<{ t: Track; d: Detection; dist: number }> = [];
    for (const d of dets) {
      const c = centre(d.box);
      for (const t of this.tracks) {
        const tc = centre(t.box);
        const dist = Math.hypot(c.x - tc.x, c.y - tc.y);
        if (dist < Math.max(0.08, Math.max(d.box.w, t.box.w) * 1.2)) pairs.push({ t, d, dist });
      }
    }
    pairs.sort((a, b) => a.dist - b.dist);
    const used = new Set<Detection>();
    for (const { t, d } of pairs) {
      if (!free.has(t) || used.has(d)) continue;
      free.delete(t);
      used.add(d);
      t.pos = t.filter.filter(d.pos, Math.max(1e-3, now - t.lastSeen));
      t.box = d.box;
      t.lastSeen = now;
    }
    for (const d of dets) {
      if (used.has(d)) continue;
      const filter = new OneEuro3(SMOOTH_MIN_CUTOFF, SMOOTH_BETA);
      filter.filter(d.pos, 0);
      this.tracks.push({ id: this.nextId++, box: d.box, pos: d.pos, firstSeen: now, lastSeen: now, greeted: false, filter });
    }
    this.tracks = this.tracks.filter((t) => now - t.lastSeen <= this.keep);
    return this.tracks;
  }
}

export type AttentionConfig = {
  /** while Owyn talks to a group: seconds on one person (about a phrase), randomised +-30% */
  phraseS: number;
  /** chance that a hand-over while talking is a short glance at a quiet person instead */
  quietGlance: number;
  /** weight of the asker when choosing who to talk to next (others 1) */
  askerWeight: number;
  /** |yaw| above this = turned away: never looked at */
  maxYaw: number;
};

export const DEFAULT_ATTENTION: AttentionConfig = { phraseS: 2.8, quietGlance: 0.25, askerWeight: 2.5, maxYaw: 0.5 };

export type AttentionContext = {
  state: ConvState;
  /** active speaker estimate (speaker.ts); source 'size' = only the closest-face guess */
  speaker?: { id: number | null; source: 'mouth' | 'size' | 'none' };
};
export type AttentionReason = 'none' | 'focus' | 'speaker' | 'asker' | 'share' | 'glance' | 'newcomer';
export type Attention = { target: Vec3 | null; id: number | null; reason: AttentionReason };

export class AttentionPolicy {
  private focus: number | null = null;
  private focusSince = 0;
  private holdUntil = 0;
  private focusReason: AttentionReason = 'focus';
  private glance: { id: number; until: number; reason: 'glance' | 'newcomer' } | null = null;
  /** who spoke last (the speaker when their turn ended): Owyn answers them */
  asker: number | null = null;
  private lastState: ConvState = 'idle';

  constructor(
    private rand: () => number = Math.random,
    public o: AttentionConfig = { ...DEFAULT_ATTENTION },
  ) {}

  private hold(now: number) {
    this.holdUntil = now + 3 + this.rand() * 3;
  }

  private setFocus(id: number, now: number, reason: AttentionReason = 'focus', holdS?: number) {
    if (id !== this.focus) this.focusSince = now;
    this.focus = id;
    this.focusReason = reason;
    if (holdS === undefined) this.hold(now);
    else this.holdUntil = now + holdS;
  }

  /** Attract mode: look at this person now (the one being greeted) and hold. */
  prefer(id: number, now: number) {
    this.setFocus(id, now);
    this.glance = null;
  }

  private phrase() {
    return this.o.phraseS * (0.7 + this.rand() * 0.6);
  }

  pick(now: number, all: Track[], ctx: AttentionContext): Attention {
    const facing = (t: Track) => t.box.yaw === undefined || Math.abs(t.box.yaw) <= this.o.maxYaw;
    const tracks = all.filter(facing);
    const allIds = new Set(all.map((t) => t.id));
    if (this.asker !== null && !allIds.has(this.asker)) this.asker = null;
    const prev = this.lastState;
    this.lastState = ctx.state;
    if (!tracks.length) {
      this.focus = null;
      this.glance = null;
      return { target: null, id: null, reason: 'none' };
    }
    const byId = new Map(tracks.map((t) => [t.id, t]));
    const largest = tracks.reduce((a, b) => (b.box.w > a.box.w ? b : a));
    const listening = ctx.state === 'hearing';
    const talking = ctx.state === 'speaking';
    const sp = ctx.speaker;
    const estimated = sp && sp.id !== null && byId.has(sp.id) ? sp : null;

    if (this.focus === null || !byId.has(this.focus)) {
      this.setFocus(largest.id, now);
      for (const t of tracks) if (now - t.firstSeen < 0.3 || t.id === largest.id) t.greeted = true;
    }

    if (listening && tracks.length > 1) {
      if (estimated?.source === 'mouth') {
        // the estimate is already debounced: follow it at once
        if (estimated.id !== this.focus || this.focusReason !== 'speaker') this.setFocus(estimated.id!, now, 'speaker');
        this.asker = estimated.id;
      } else if (largest.id !== this.focus && now - this.focusSince > 1) {
        // no mouth data: the closest face is who the mic hears best (after 1 s on the current person, no flicker)
        this.setFocus(largest.id, now, 'speaker');
      } else if (largest.id === this.focus) this.focusReason = 'speaker';
      if (this.focusReason === 'speaker') this.asker = this.focus;
      this.glance = null;
    } else if (listening) {
      this.asker = tracks[0]!.id;
    }

    // Owyn starts answering (or thinking about) someone: look at whoever asked
    if ((ctx.state === 'thinking' || talking) && prev !== ctx.state && this.asker !== null && byId.has(this.asker)) {
      if (prev === 'hearing' || prev === 'idle' || ctx.state === 'thinking') this.setFocus(this.asker, now, 'asker', talking ? this.phrase() : undefined);
      this.glance = null;
    }
    if (ctx.state === 'thinking' && this.focus !== null) this.holdUntil = Math.max(this.holdUntil, now + 0.5);

    if (this.glance && (this.glance.until <= now || !byId.has(this.glance.id) || listening)) {
      // back on the focus person: stay a while before the next glance or switch
      this.glance = null;
      if (talking) this.holdUntil = now + this.phrase() * 0.6;
      else this.hold(now);
    }

    if (!this.glance && !listening) {
      const newcomer = tracks.find((t) => !t.greeted && t.id !== this.focus && now - t.firstSeen >= 0.3);
      if (newcomer) {
        newcomer.greeted = true;
        this.glance = { id: newcomer.id, until: now + 0.7 + this.rand() * 0.5, reason: 'newcomer' };
      }
    }
    for (const t of tracks) if (t.id === this.focus) t.greeted = true;

    if (!this.glance && now >= this.holdUntil && !listening) {
      const others = tracks.filter((t) => t.id !== this.focus);
      if (talking && others.length) {
        // sharing the answer: next person for a phrase, favouring the asker; sometimes a glance at a quiet one
        const quiet = others.filter((t) => t.id !== this.asker);
        if (quiet.length && this.rand() < this.o.quietGlance) {
          const q = quiet[Math.floor(this.rand() * quiet.length)]!;
          this.glance = { id: q.id, until: now + 0.5 + this.rand() * 0.5, reason: 'glance' };
        } else {
          const w = others.map((t) => (t.id === this.asker ? this.o.askerWeight : 1));
          let r = this.rand() * w.reduce((a, b) => a + b, 0);
          let i = 0;
          while (i < others.length - 1 && (r -= w[i]!) > 0) i++;
          const next = others[i]!;
          this.setFocus(next.id, now, next.id === this.asker ? 'asker' : 'share', this.phrase());
        }
      } else if (talking) {
        this.holdUntil = now + this.phrase();
      } else if (others.length && ctx.state !== 'thinking') {
        const r = this.rand();
        const other = others[Math.floor(this.rand() * others.length)]!;
        if (r < 0.35) this.glance = { id: other.id, until: now + 0.6 + this.rand() * 0.6, reason: 'glance' };
        else if (r < 0.6) this.setFocus(other.id, now);
      }
      if (now >= this.holdUntil) this.hold(now);
    }

    if (this.glance) {
      const g = byId.get(this.glance.id)!;
      return { target: g.pos, id: g.id, reason: this.glance.reason };
    }
    const f = byId.get(this.focus!)!;
    const reason = listening && tracks.length > 1 ? 'speaker' : this.focusReason === 'speaker' ? 'focus' : this.focusReason;
    return { target: f.pos, id: f.id, reason };
  }
}
