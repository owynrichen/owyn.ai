// A change of hair and beard eased over time, on the GPU: each drawing keeps the old per-hair values next to the new
// ones and one number mixes them, so a frame costs one uniform, not a rebuild (docs/art/hair-and-beard-spec.md).

/** how long a grow, trim or reset takes, seconds */
export const MORPH_S = 1.2;
/** the longest step one frame may take, so a hitch at the start doesn't skip the change */
const MAX_STEP = 1 / 30;

export class Morph {
  private at = 1;
  private seconds = 0;

  start(seconds: number) {
    this.seconds = seconds;
    this.at = seconds > 0 ? 0 : 1;
  }

  /** Advances by a frame of `dt` seconds; false once there is nothing left to do. */
  step(dt: number): boolean {
    if (this.at >= 1) return false;
    this.at = Math.min(1, this.at + Math.min(Math.max(dt, 0), MAX_STEP) / this.seconds);
    return true;
  }

  /** 0 = as before, 1 = the new look, eased at both ends */
  get t() {
    return this.at * this.at * (3 - 2 * this.at);
  }

  get done() {
    return this.at >= 1;
  }
}

/** Makes `from` what is on screen at `t` between it and `to`: where the next change starts from. */
export function freeze(from: ArrayLike<number> & { [i: number]: number }, to: ArrayLike<number>, t: number) {
  for (let i = 0; i < from.length; i++) from[i] = from[i]! + (to[i]! - from[i]!) * t;
}

/**
 * Work done a little at a time: each `yield` is a place to stop until the next frame, a promise one to wait for. A new look
 * is worked out this way while the old one stays on screen, then put on at once.
 */
export type Steps<T> = Generator<Promise<unknown> | void, T>;

/** all of it now (what it would wait for is not waited for) */
export function atOnce<T>(steps: Steps<T>): T {
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
  }
}

export class Job {
  private waiting = false;
  private over = false;

  constructor(private steps: Steps<unknown>) {}

  /** Goes on for about `ms`; true once it is finished. */
  run(ms: number): boolean {
    const end = performance.now() + ms;
    while (!this.over && !this.waiting) {
      const s = this.steps.next();
      if (s.done) this.over = true;
      else if (s.value) {
        this.waiting = true;
        const go = () => void (this.waiting = false);
        s.value.then(go, go);
      } else if (performance.now() >= end) break;
    }
    return this.over;
  }
}
