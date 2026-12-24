// Who to look at. A small tracker gives faces stable ids across detections (nearest centre), smooths each face's
// position (One Euro), and drops faces unseen for a moment. The attention policy then picks one, like a person would:
// - hold attention on someone for 3-6 s before reconsidering;
// - while the visitor is talking (state `hearing`), look at the likely speaker: the largest (closest) face, which is
//   who the mic hears best; no glances away while listening;
// - otherwise, when the hold runs out with several people there, sometimes glance at another person (0.6-1.2 s, then
//   back), sometimes move attention to them;
// - look briefly at a newcomer once they have been in view for 0.3 s;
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

export type AttentionContext = { state: ConvState };
export type Attention = { target: Vec3 | null; id: number | null; reason: 'none' | 'focus' | 'speaker' | 'glance' | 'newcomer' };

export class AttentionPolicy {
  private focus: number | null = null;
  private focusSince = 0;
  private holdUntil = 0;
  private glance: { id: number; until: number; reason: 'glance' | 'newcomer' } | null = null;

  constructor(private rand: () => number = Math.random) {}

  private hold(now: number) {
    this.holdUntil = now + 3 + this.rand() * 3;
  }

  private setFocus(id: number, now: number) {
    this.focus = id;
    this.focusSince = now;
    this.hold(now);
  }

  /** Attract mode: look at this person now (the one being greeted) and hold. */
  prefer(id: number, now: number) {
    this.setFocus(id, now);
    this.glance = null;
  }

  pick(now: number, tracks: Track[], ctx: AttentionContext): Attention {
    if (!tracks.length) {
      this.focus = null;
      this.glance = null;
      return { target: null, id: null, reason: 'none' };
    }
    const byId = new Map(tracks.map((t) => [t.id, t]));
    const largest = tracks.reduce((a, b) => (b.box.w > a.box.w ? b : a));
    const listening = ctx.state === 'hearing';
    const speaker = listening && tracks.length > 1;

    if (this.focus === null || !byId.has(this.focus)) {
      this.setFocus(largest.id, now);
      for (const t of tracks) if (now - t.firstSeen < 0.3 || t.id === largest.id) t.greeted = true;
    }

    // the likely speaker takes attention quickly (after 1 s on the current person, so it doesn't flicker)
    if (speaker && largest.id !== this.focus && now - this.focusSince > 1) {
      this.setFocus(largest.id, now);
      this.glance = null;
    }

    if (this.glance && (this.glance.until <= now || !byId.has(this.glance.id) || listening)) {
      // back on the focus person: stay a while before the next glance or switch
      this.glance = null;
      this.hold(now);
    }

    if (!this.glance && !listening) {
      const newcomer = tracks.find((t) => !t.greeted && t.id !== this.focus && now - t.firstSeen >= 0.3);
      if (newcomer) {
        newcomer.greeted = true;
        this.glance = { id: newcomer.id, until: now + 0.7 + this.rand() * 0.5, reason: 'newcomer' };
      }
    }
    for (const t of tracks) if (t.id === this.focus) t.greeted = true;

    if (!this.glance && now >= this.holdUntil) {
      const others = tracks.filter((t) => t.id !== this.focus);
      if (others.length && !listening) {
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
    return { target: f.pos, id: f.id, reason: speaker && f.id === largest.id ? 'speaker' : 'focus' };
  }
}
