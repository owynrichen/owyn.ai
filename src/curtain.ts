// A short fade of the picture over a change of clothes or room (docs/architecture/client.md "Changes of clothes and
// room"). It is the canvas's CSS opacity, so the compositor runs it: the render loop, the mouth and the sound go on, and
// whatever a swap costs in frames happens while there is nothing to see.

export const FADE = { out: 300, in: 400, reduced: 120 };
/** never leave him hidden, whatever a swap or its drawing does; longer than the waits of src/avatar.ts `onScreen` together */
export const LIMIT_MS = 10_000;
/** the CSS transition starts a frame or two after it is asked for: a swap before it ends would be seen */
const SETTLE_MS = 60;

/** two frames on, so what was asked for before is on its way (or a moment, in a tab that draws none) */
export const painted = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame !== 'function') return resolve();
    const done = () => (clearTimeout(timer), resolve());
    const timer = setTimeout(done, 250);
    requestAnimationFrame(() => requestAnimationFrame(done));
  });

export class Curtain {
  private swaps = 0;
  private reveals = 0;
  private closed: Promise<void> | null = null;
  private hidden = false;
  private limit: ReturnType<typeof setTimeout> | null = null;

  /** `shown`: once what is there now has been drawn, all of it */
  constructor(private el: { style: { opacity: string; transition: string } }, private reduced: () => boolean, private shown: () => Promise<unknown> = painted) {}

  /** nothing shows and a swap is under way: drawing now would only hold up the page */
  get dark() {
    return this.hidden && this.swaps > 0;
  }

  private async fade(to: number, ms: number) {
    this.el.style.transition = `opacity ${ms}ms ease-in-out`;
    this.el.style.opacity = String(to);
    // a busy page starts the transition late
    await painted();
    await new Promise<void>((resolve) => setTimeout(resolve, ms + SETTLE_MS));
  }

  private open() {
    if (this.limit) clearTimeout(this.limit);
    this.limit = this.closed = null;
    this.hidden = false;
    void this.fade(1, this.reduced() ? FADE.reduced : FADE.in);
  }

  /** Back in once all swaps are on screen; another one meanwhile sees to it itself. */
  private async reveal() {
    const mine = ++this.reveals;
    await this.shown().catch((err) => console.info('fade:', err));
    if (mine === this.reveals && !this.swaps && this.closed) this.open();
  }

  /** Fades out, runs `swap` (load what it needs first), waits until it is on screen and fades back in. Calls may nest or overlap. */
  async cover<T>(swap: () => T | Promise<T>): Promise<T> {
    this.swaps++;
    this.limit ??= setTimeout(() => this.open(), LIMIT_MS);
    try {
      const closed = (this.closed ??= this.fade(0, this.reduced() ? FADE.reduced : FADE.out));
      await closed;
      if (this.closed === closed) this.hidden = true;
      return await swap();
    } finally {
      if (--this.swaps === 0 && this.closed) await this.reveal();
    }
  }
}
