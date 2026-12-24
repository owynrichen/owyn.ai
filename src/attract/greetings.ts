// Attract mode: which greeting clip to play (no repeats) and the hand-off after it (wait for speech, one gentle
// nudge, then back to idle). Pure: callers pass `now` in seconds.
import type { GreetingAudience, GreetingClip } from '../../shared/fillers';

export type DayPart = 'morning' | 'afternoon' | 'evening';

export const dayPart = (hour: number): DayPart => (hour >= 4 && hour < 12 ? 'morning' : hour < 18 && hour >= 12 ? 'afternoon' : 'evening');

export class GreetingPicker {
  private recent: string[] = [];

  constructor(
    private clips: GreetingClip[],
    private rand: () => number = Math.random,
    private noRepeat = 3,
  ) {}

  setClips(clips: GreetingClip[]) {
    this.clips = clips;
  }

  /** A greeting for `people` visitors at `hour` (local), or the nudge; never one of the last few played. */
  pick(kind: 'greet' | 'nudge', people: number, hour: number): GreetingClip | null {
    const audience: GreetingAudience[] = kind === 'nudge' ? ['nudge'] : people >= 3 ? ['group', 'any'] : people === 2 ? ['pair', 'group', 'any'] : ['single', 'any'];
    const part = dayPart(hour);
    let pool = this.clips.filter((c) => audience.includes(c.audience) && (!c.time || c.time === part));
    // a group gets a group line when there is one
    if (kind === 'greet' && people >= 2) {
      const exact = pool.filter((c) => c.audience === (people === 2 ? 'pair' : 'group'));
      const groupish = pool.filter((c) => c.audience !== 'any');
      if (exact.length) pool = exact;
      else if (groupish.length) pool = groupish;
    }
    const fresh = pool.filter((c) => !this.recent.includes(c.id));
    const from = fresh.length ? fresh : pool.filter((c) => c.id !== this.recent.at(-1));
    const clip = from.length ? from[Math.floor(this.rand() * from.length)]! : pool[0] ?? null;
    if (clip) this.recent = [...this.recent, clip.id].slice(-this.noRepeat);
    return clip;
  }
}

export type HandoffConfig = {
  /** seconds after the greeting ends to wait for the visitor to speak */
  waitS: number;
  /** a second, gentler line once if nobody spoke */
  nudge: boolean;
};

export const DEFAULT_HANDOFF: HandoffConfig = { waitS: 10, nudge: true };

export type HandoffPhase = 'off' | 'greeting' | 'waiting' | 'nudging' | 'last-wait';

/**
 * After a greeting: `greeting` while the clip plays, then `waiting` for speech; no speech by `waitS` -> the nudge
 * (once), its clip, `last-wait`; still nothing -> off (back to idle). Speech at any point -> off (engaged).
 */
export class Handoff {
  phase: HandoffPhase = 'off';
  private until = 0;

  constructor(public o: HandoffConfig = DEFAULT_HANDOFF) {}

  get active() {
    return this.phase !== 'off';
  }

  /** the greeting clip starts now and lasts `duration` seconds */
  start(now: number, duration: number) {
    this.phase = 'greeting';
    this.until = now + duration;
  }

  /** the visitor spoke (or typed, or a conversation started): hand-off done */
  engaged() {
    this.phase = 'off';
  }

  cancel() {
    this.phase = 'off';
  }

  /** seconds left in the current phase (debug) */
  left(now: number) {
    return this.active ? Math.max(0, this.until - now) : 0;
  }

  /**
   * Per frame. Returns 'listen' when the greeting ends (open the mic if allowed), 'nudge' when the nudge should play
   * (call nudgeStarted with its length), 'idle' when the hand-off gives up.
   */
  tick(now: number): 'listen' | 'nudge' | 'idle' | null {
    if (this.phase === 'off' || now < this.until) return null;
    switch (this.phase) {
      case 'greeting':
        this.phase = 'waiting';
        this.until = now + this.o.waitS;
        return 'listen';
      case 'waiting':
        if (this.o.nudge) {
          this.phase = 'nudging';
          this.until = now + 3; // replaced by nudgeStarted
          return 'nudge';
        }
        this.phase = 'off';
        return 'idle';
      case 'nudging':
        this.phase = 'last-wait';
        this.until = now + this.o.waitS;
        return null;
      default:
        this.phase = 'off';
        return 'idle';
    }
  }

  nudgeStarted(now: number, duration: number) {
    if (this.phase === 'nudging') this.until = now + duration;
  }
}
