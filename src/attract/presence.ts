// Attract mode, presence: who is approaching, from the camera's face tracks only (box size and position, an optional
// yaw from the detector's keypoints; no identity, nothing stored). Pure: callers pass `now` in seconds.
// - approach: a face inside the distance band (box width) that stays for `dwellS`, or that grows (walks closer) by
//   `growth` over at least `growMinS`; a face moving sideways fast (a passer-by) or turned away never qualifies;
// - greet once, then cooldowns: per track id and global, so nobody is re-greeted and greetings never spam;
// - engaged while a conversation runs; leave = no faces for `leaveS`, then back to idle.

export type PresenceTrack = {
  id: number;
  /** face box width, 0..1 of the image (bigger = closer) */
  w: number;
  /** box centre x, 0..1 of the image */
  cx: number;
  /** head yaw estimate, -1..1 (0 = facing the camera); undefined when the detector gave no keypoints */
  yaw?: number;
};

export type PresenceState = 'idle' | 'approach' | 'greeting' | 'engaged' | 'cooldown';

export type PresenceConfig = {
  /** seconds in the band before a greeting */
  dwellS: number;
  /** box width ratio since entering the band that counts as walking up (with at least growMinS in view) */
  growth: number;
  growMinS: number;
  /** distance band as face box width: below minW too far, above maxW too close / partial */
  minW: number;
  maxW: number;
  /** |yaw| above this = not facing the screen */
  maxYaw: number;
  /** sideways speed (image widths per second) above which a face is passing by; its dwell restarts */
  passSpeed: number;
  /** nobody seen for this long = they left */
  leaveS: number;
  /** no new greeting within this of the last one (any person) */
  globalCooldownS: number;
  /** the same track is never greeted twice within this */
  trackCooldownS: number;
  /** others dwelling at least this long join a group greeting */
  groupMinS: number;
};

export const DEFAULT_PRESENCE: PresenceConfig = {
  dwellS: 1.2,
  growth: 1.3,
  growMinS: 0.6,
  minW: 0.07,
  maxW: 0.7,
  maxYaw: 0.4,
  passSpeed: 0.35,
  leaveS: 4,
  globalCooldownS: 90,
  trackCooldownS: 180,
  groupMinS: 0.5,
};

export type Greet = { ids: number[]; target: number; group: number };

type Watch = { since: number; w0: number; lastCx: number; lastAt: number; dwell: number };

export class Presence {
  state: PresenceState = 'idle';
  /** last frame's per-track dwell (s) in the band, for the debug overlay */
  dwell = new Map<number, number>();
  lastGreet: { at: number; ids: number[]; target: number } | null = null;
  private watch = new Map<number, Watch>();
  private greetedAt = new Map<number, number>();
  private lastFaceAt = -Infinity;
  private globalAt = -Infinity;

  constructor(public o: PresenceConfig = DEFAULT_PRESENCE) {}

  /** A conversation (or a greeting's hand-off) is running: no greetings, and nobody present doesn't mean idle yet. */
  update(now: number, tracks: PresenceTrack[], ctx: { conversing: boolean; greeting: boolean }): Greet | null {
    const o = this.o;
    if (tracks.length) this.lastFaceAt = now;
    const gone = now - this.lastFaceAt >= o.leaveS;

    // per-track dwell inside the band, restarted by turning away, leaving the band or moving sideways fast
    const seen = new Set<number>();
    for (const t of tracks) {
      seen.add(t.id);
      const inBand = t.w >= o.minW && t.w <= o.maxW && (t.yaw === undefined || Math.abs(t.yaw) <= o.maxYaw);
      const w = this.watch.get(t.id);
      const speed = w ? Math.abs(t.cx - w.lastCx) / Math.max(1e-3, now - w.lastAt) : 0;
      if (!inBand || (w && speed > o.passSpeed)) {
        this.watch.set(t.id, { since: now, w0: t.w, lastCx: t.cx, lastAt: now, dwell: 0 });
        if (!inBand) this.watch.delete(t.id);
        continue;
      }
      if (!w) this.watch.set(t.id, { since: now, w0: t.w, lastCx: t.cx, lastAt: now, dwell: 0 });
      else {
        w.dwell = now - w.since;
        w.lastCx = t.cx;
        w.lastAt = now;
      }
    }
    for (const id of [...this.watch.keys()]) if (!seen.has(id)) this.watch.delete(id);
    this.dwell = new Map([...this.watch].map(([id, w]) => [id, w.dwell]));
    for (const [id, at] of this.greetedAt) if (now - at > o.trackCooldownS) this.greetedAt.delete(id);

    const markPresent = () => {
      for (const t of tracks) this.greetedAt.set(t.id, this.greetedAt.get(t.id) ?? now);
    };
    if (ctx.greeting || ctx.conversing) {
      // whoever is around during a greeting or a conversation has met him: never greeted again
      markPresent();
      this.state = ctx.greeting ? 'greeting' : 'engaged';
      return null;
    }
    if (!tracks.length) {
      if (gone) this.state = 'idle';
      else if (this.state === 'engaged' || this.state === 'greeting' || this.state === 'approach') this.state = 'cooldown';
      return null;
    }
    const cooling = now - this.globalAt < o.globalCooldownS;
    const fresh = tracks.filter((t) => this.watch.has(t.id) && !this.greetedAt.has(t.id));
    if (cooling) {
      // people arriving during the cooldown count as greeted: they saw him greet, or chat, a moment ago
      markPresent();
      this.state = 'cooldown';
      return null;
    }
    if (!fresh.length) {
      this.state = tracks.some((t) => this.greetedAt.has(t.id)) ? 'cooldown' : 'idle';
      return null;
    }
    const ready = fresh.filter((t) => {
      const w = this.watch.get(t.id)!;
      return w.dwell >= o.dwellS || (w.dwell >= o.growMinS && t.w / w.w0 >= o.growth);
    });
    this.state = 'approach';
    if (!ready.length) return null;
    const target = ready.reduce((a, b) => (b.w > a.w ? b : a));
    const ids = tracks.filter((t) => t.id === target.id || (this.watch.get(t.id)?.dwell ?? 0) >= o.groupMinS).map((t) => t.id);
    for (const id of ids) this.greetedAt.set(id, now);
    // everyone else in view right now counts as greeted too (they saw it)
    for (const t of tracks) this.greetedAt.set(t.id, this.greetedAt.get(t.id) ?? now);
    this.globalAt = now;
    this.state = 'greeting';
    this.lastGreet = { at: now, ids, target: target.id };
    return { ids, target: target.id, group: ids.length };
  }

  /** seconds of global cooldown left (debug) */
  cooldownLeft(now: number) {
    return Math.max(0, this.o.globalCooldownS - (now - this.globalAt));
  }
}
