// When he is drawn and what time the picture shows (docs/architecture/performance.md, "Frame pacing"). A screen shows a picture
// for whole refreshes. A picture that takes 1.4 of them is up for one, then two, then one: that is seen as stutter at any frame
// rate, and the more so where his movement goes by when the work happened to start. So a picture that can't keep up is drawn at every
// second (third, ...) refresh, evenly, and his movement goes by the refreshes.

/** refreshes a second screens and power savers have */
const RATES = [30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 240];
const CALLS = 48, ALIKE_MS = 1.6, ALIKE = 0.85;
/**
 * Pictures the graphics chip may have waiting, drawing freely and on a beat; without a limit WebKit lets them pile up for seconds.
 * Chrome stops at four by itself: a limit there or lower would leave the chip idle between a picture done and the next call.
 */
const IN_FLIGHT = { free: 6, beat: 3 };
/** a picture not done after this long is not waited for (a hidden page, a browser that doesn't say) */
const LOST_MS = 1000;
/**
 * The rhythm is judged over this long; it slows down when pictures came late by this share of a refresh on average, twice running.
 * Where a picture misses its refresh, Safari calls for the next as soon as it is done, not on a refresh: every gap is then 22 ms, say,
 * and none a whole refresh late, though on screen they are up for one and two in turn.
 */
const JUDGED_MS = 1000, LATE = 0.15, UNEVEN = 2;
/** late by less than this share of a refresh is the browser's own unsteadiness */
const SLACK = 0.2;
/** on a beat that its own rate says it can hold, only this much is a reason for a slower one */
const MISSED = 0.4;
/** no slower than this by choice: what can't do 30 a second is drawn as often as it manages */
const SLOWEST_MS = 34;
/** how long a slower rhythm is kept before the faster one is tried, doubling each time it still doesn't hold */
const TRY_MS = 10_000, TRY_MOST_MS = 320_000;
/** work this many times over what the faster rhythm leaves it, counting the wait to hear of it, is not worth a try for this long */
// (generous: a graphics chip with time to spare runs slower)
const NEAR = 1.6, WAIT_MS = 40_000;
/** a longer gap is a pause, not a slow picture */
const PAUSE_MS = 400;

export class Pacer {
  /** ms from one refresh to the next */
  refresh = 1000 / 60;
  /** refreshes each picture is meant to be up for */
  every = 1;
  /** seconds: what everything that moves goes by */
  clock = 0;
  private alone: number | null = null;
  /** ms from the last pictures' start to the graphics chip being done with them (0: it doesn't say) */
  work = 0;
  /** ms between pictures if each were drawn as soon as it can be; null while they are */
  get free() {
    return this.alone === null ? null : this.work ? Math.min(this.alone, Math.max(this.work, this.refresh)) : this.alone;
  }
  /** calls passed over because the graphics chip was behind */
  held = 0;
  /** off: as many pictures as it manages, for comparing */
  steady = true;
  private calls: number[] = [];
  private called = 0;
  private drawn = 0;
  private due = 0;
  private waiting: number[] = [];
  private since = 0;
  private pictures = 0;
  private late = 0;
  private uneven = 0;
  private tryAt = 0;
  private tryIn = TRY_MS;
  private trying = 0;
  /** not before this is a beat tried again, after the slowest one was missed */
  private freely = 0;

  /** The browser's call at `now` (ms, its own time for the frame): whether to draw. `busy`: loading or building, which says nothing about the rate. */
  call(now: number, busy = false): boolean {
    this.watchScreen(now);
    const gap = now - this.drawn, step = this.every * this.refresh;
    if (!this.drawn || gap > PAUSE_MS || gap < 0) {
      this.restart();
      this.due = now;
    }
    // (not soon after a late one either, or long and short would take turns)
    if (this.every > 1 && (now < this.due - this.refresh * 0.2 || gap < step - this.refresh * 0.35)) return false;
    while (this.waiting.length && now - this.waiting[0]! > LOST_MS) this.waiting.shift();
    if (this.waiting.length >= (this.every > 1 ? IN_FLIGHT.beat : IN_FLIGHT.free)) {
      this.held++;
      return false;
    }
    // the next one is due on the same beat, unless this one missed it
    this.due = now - this.due > this.refresh * 0.7 ? now + step : this.due + step;
    if (busy) this.restart();
    else this.judge(now, gap, step);
    this.tick(now);
    this.drawn = now;
    return true;
  }

  /** A picture was given to the graphics chip; `done` once it has drawn it. */
  sent(now: number, done: Promise<unknown>) {
    this.waiting.push(now);
    const over = () => {
      const i = this.waiting.indexOf(now);
      if (i < 0) return;
      this.waiting.splice(i, 1);
      const ms = performance.now() - now;
      this.work = this.work ? this.work + (ms - this.work) * 0.1 : ms;
    };
    done.then(over, over);
  }

  /** What is drawn has changed (hair, tier, clothes): the faster rhythm may hold now. */
  changed() {
    this.tryIn = TRY_MS;
    this.tryAt = this.called;
    this.freely = 0;
  }

  /** Another picture altogether (a tier step): start from the fastest rhythm. */
  reset() {
    this.every = 1;
    this.alone = null;
    this.trying = 0;
    this.tryIn = TRY_MS;
    this.freely = 0;
    this.restart();
  }

  private restart() {
    this.since = this.pictures = this.late = this.uneven = 0;
  }

  private watchScreen(now: number) {
    const gap = now - this.called;
    this.called = now;
    if (gap <= 0 || gap > PAUSE_MS) return;
    this.calls.push(gap);
    if (this.calls.length < CALLS) return;
    const sorted = [...this.calls].sort((a, b) => a - b), mid = sorted[CALLS >> 1]!;
    this.calls.length = 0;
    const alike = sorted.filter((g) => Math.abs(g - mid) <= ALIKE_MS);
    if (alike.length < ALIKE * CALLS) return;
    const rate = (1000 * alike.length) / alike.reduce((a, b) => a + b, 0);
    const known = RATES.find((r) => Math.abs(r / rate - 1) < 0.03);
    if (!known || Math.abs(1000 / known - this.refresh) < 0.01) return;
    // (a browser calls less often, too, where the graphics chip is behind: no slower screen)
    if (1000 / known > this.refresh && (this.waiting.length > 1 || this.work > 1000 / known)) return;
    // the same pictures a second on the other screen rate, as near as it goes
    const step = this.every * this.refresh;
    this.refresh = 1000 / known;
    this.every = this.alone === null ? 1 : Math.max(1, Math.round(step / this.refresh));
    this.restart();
  }

  private slowest = () => Math.max(1, Math.floor(SLOWEST_MS / this.refresh));

  private judge(now: number, gap: number, step: number) {
    if (!this.steady) {
      this.every = 1;
      this.alone = null;
      return;
    }
    if (!this.since) {
      this.since = now;
      return;
    }
    this.pictures++;
    const late = (gap - step) / this.refresh;
    if (late > SLACK) this.late += Math.min(1, late);
    const span = now - this.since;
    if (span < JUDGED_MS) return;
    const lateness = this.late / this.pictures, mean = span / this.pictures;
    this.since = now;
    this.pictures = this.late = 0;
    const holds = this.every > 1 && !this.trying && this.alone !== null && this.alone < step;
    if (lateness > (holds ? MISSED : LATE)) {
      if (++this.uneven < (this.trying ? 1 : UNEVEN) || now < this.freely) return;
      if (this.trying) this.tryIn = Math.min(this.tryIn * 2, TRY_MOST_MS);
      // (the rate it reached by itself says what it can do; on a beat, where the chip may slow down to save power, only missing it by far does)
      if (this.every === 1 || mean > step + this.refresh) this.alone = mean;
      const next = Math.max(this.trying || this.every + 1, Math.ceil(mean / this.refresh - 0.05));
      if (next <= this.slowest()) this.every = next;
      else {
        if (this.every > 1) this.tryIn = Math.min(this.tryIn * 2, TRY_MOST_MS);
        this.every = 1;
        this.alone = null;
        this.freely = now + this.tryIn;
      }
      this.uneven = this.trying = 0;
      this.tryAt = now + this.tryIn;
      return;
    }
    this.uneven = 0;
    if (this.trying) {
      // it holds
      this.trying = 0;
      this.tryIn = TRY_MS;
      this.tryAt = now + this.tryIn;
      if (this.every === 1) this.alone = null;
    }
    // (not while the graphics chip plainly needs longer, for a while)
    const hopeless = this.work > (this.every - 1) * this.refresh * NEAR && now < this.tryAt + WAIT_MS;
    if (this.every > 1 && now >= this.tryAt && !hopeless) {
      this.trying = this.every--;
      this.restart();
    }
  }

  private tick(now: number) {
    const at = now / 1000, step = this.refresh / 1000;
    if (!this.clock || Math.abs(at - this.clock) > PAUSE_MS / 1000) {
      this.clock = at;
      return;
    }
    this.clock += Math.max(0, Math.round((at - this.clock) / step)) * step;
    // kept with the browser's own time, too slowly to see
    this.clock += (at - this.clock) * 0.02;
  }
}

let shown = -Infinity;
/** sets the time of the picture being made */
export const showTime = (seconds: number) => void (shown = seconds);
/** the time the picture being made shows, in seconds; the browser's clock where no picture is being made */
export function frameTime() {
  const now = performance.now() / 1000;
  return Math.abs(now - shown) < 1 ? shown : now;
}
