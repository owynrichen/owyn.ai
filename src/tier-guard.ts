// When the auto quality tier should step down (docs/architecture/performance.md). Only the settled picture is judged:
// the start, a change of clothes or a new shader is work of its own that says nothing about the frame rate, and counted
// it once put a fast phone on the low tier for the whole visit.

const SETTLE_MS = 4000; // after the last time something was being loaded or built
const WINDOW_MS = 3000;
/** a picture under this many frames a second is slow */
export const LEAST_FPS = 45;
/**
 * The same while long hair is on screen, for a step that would take its strands away (the low tier draws ribbons): all of
 * them at 30 look better than that at 60. A little under 30, so that a power saver's cap doesn't count.
 */
export const LEAST_FPS_LONG_HAIR = 27;
/** slow windows in a row before it counts */
const SLOW_WINDOWS = 2;
/** a gap this long is a hidden page or a debugger, not a frame */
const AWAY_MS = 1000;
/** share of the longest frames left out of the mean: single hitches */
const HITCHES = 0.05;

/** a window of frames: their rate without the hitches, and the gaps between them at the 5th, 50th and 95th percentile, ms */
export type Window = { fps: number; gaps: [number, number, number] };

export function tierGuard() {
  let gaps: number[] = [], span = 0, slow = 0, settled = 0, last: Window | null = null;
  const restart = () => void ((gaps = []), (span = 0));
  return {
    /** start over, e.g. after the tier changed or while the tier is not the guard's to change */
    reset() {
      restart();
      slow = 0;
      settled = 0;
    },
    /** the last whole window judged */
    last: () => last,
    /**
     * One frame: `gap` ms since the last, `busy` while the page is loading or building something. Returns the last window
     * when the rate has stayed under `least`, else null.
     */
    frame(now: number, gap: number, busy: boolean, least = LEAST_FPS): Window | null {
      if (busy || !settled) {
        restart();
        settled = now + SETTLE_MS;
        return null;
      }
      if (now < settled || gap <= 0 || gap > AWAY_MS) return null;
      gaps.push(gap);
      span += gap;
      if (span < WINDOW_MS) return null;
      const n = gaps.sort((a, b) => a - b).length, at = (q: number) => gaps[Math.min(n - 1, Math.floor(n * q))]!;
      const kept = gaps.slice(0, Math.max(1, n - Math.ceil(n * HITCHES)));
      const fps = (1000 * kept.length) / kept.reduce((a, b) => a + b, 0);
      last = { fps, gaps: [at(0.05), at(0.5), at(0.95)] };
      restart();
      slow = fps < least ? slow + 1 : 0;
      if (slow < SLOW_WINDOWS) return null;
      slow = 0;
      return last;
    },
  };
}

/** Why the tier is what it is: the first choice, each change after it, and what was going on; for ?perf=1. */
export class TierLog {
  private lines: string[] = [];
  constructor(private most = 14) {}
  add(now: number, what: string) {
    this.lines.push(`${(now / 1000).toFixed(1)} s ${what}`);
    // the first choice stays
    if (this.lines.length > this.most) this.lines.splice(1, 1);
  }
  list = () => [...this.lines];
}

/** the gaps of a window as text: 16.7/25.0/25.2 ms */
export const gapsText = (w: Window) => `${w.gaps.map((g) => g.toFixed(1)).join('/')} ms`;

/** pixels per CSS pixel while his long hair is on screen, which is mostly filling pixels (owyn-9ah.188) */
const LONG_HAIR_RATIO = { touch: 1.25, desktop: 1.5 };
const RATIO_STEP = 1 / 8, RATIO_MS = 120;

/**
 * The picture's resolution: the tier's own, lower the more long hair there is, and there in small steps, each too small
 * to see. Returns the ratio for this frame.
 */
export function ratioStepper(touch: boolean) {
  let due = 0;
  return (now: number, at: number, full: number, longHair: number) => {
    const low = Math.min(full, touch ? LONG_HAIR_RATIO.touch : LONG_HAIR_RATIO.desktop);
    const want = full - Math.ceil(((full - low) * longHair) / RATIO_STEP) * RATIO_STEP;
    const aim = Math.max(low, want);
    if (aim === at || now < due) return at;
    due = now + RATIO_MS;
    return aim < at ? Math.max(aim, at - RATIO_STEP) : Math.min(aim, at + RATIO_STEP);
  };
}
