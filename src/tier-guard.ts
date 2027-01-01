// When the auto quality tier should step down (docs/architecture/performance.md). Only the settled picture is judged:
// the start, a change of clothes or a new shader is work of its own that says nothing about the frame rate, and counted
// it once put a fast phone on the low tier for the whole visit.

const SETTLE_MS = 4000; // after the last time something was being loaded or built
const WINDOW_MS = 3000;
const SLOW_MS = 1000 / 45;
/** slow windows in a row before it counts */
const SLOW_WINDOWS = 2;
/** a gap this long is a hidden page or a debugger, not a frame */
const AWAY_MS = 1000;
/** share of the longest frames left out of the mean: single hitches */
const HITCHES = 0.05;

export function tierGuard() {
  let gaps: number[] = [], span = 0, slow = 0, settled = 0;
  const restart = () => void ((gaps = []), (span = 0));
  return {
    /** start over, e.g. after the tier changed or while the tier is not the guard's to change */
    reset() {
      restart();
      slow = 0;
      settled = 0;
    },
    /**
     * One frame: `gap` ms since the last, `busy` while the page is loading or building something. Returns the frames per
     * second when they have stayed under 45, else null.
     */
    frame(now: number, gap: number, busy: boolean): number | null {
      if (busy || !settled) {
        restart();
        settled = now + SETTLE_MS;
        return null;
      }
      if (now < settled || gap <= 0 || gap > AWAY_MS) return null;
      gaps.push(gap);
      span += gap;
      if (span < WINDOW_MS) return null;
      const kept = gaps.sort((a, b) => a - b).slice(0, Math.max(1, gaps.length - Math.ceil(gaps.length * HITCHES)));
      const mean = kept.reduce((a, b) => a + b, 0) / kept.length;
      restart();
      slow = mean > SLOW_MS ? slow + 1 : 0;
      if (slow < SLOW_WINDOWS) return null;
      slow = 0;
      return 1000 / mean;
    },
  };
}
