// A short fade of the picture over a change of clothes or room (docs/architecture/client.md "Changes of clothes and
// room"). It is the canvas's CSS opacity, so the compositor runs it: the render loop, the mouth and the sound go on, and
// whatever a swap costs in frames happens while there is nothing to see.

export const FADE = { out: 300, in: 400, reduced: 120 };
/** never leave him hidden, whatever a swap does */
const LIMIT_MS = 6000;
/** the CSS transition starts a frame or two after it is asked for: a swap before it ends would be seen */
const SETTLE_MS = 60;

/** two frames drawn (or a moment, in a tab that draws none) */
const drawn = () =>
  new Promise<void>((resolve) => {
    const done = () => (clearTimeout(timer), resolve());
    const timer = setTimeout(done, 250);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(done));
  });

export class Curtain {
  private holds = 0;
  private closed: Promise<void> | null = null;
  private limit: ReturnType<typeof setTimeout> | null = null;

  constructor(private el: { style: { opacity: string; transition: string } }, private reduced: () => boolean) {}

  private fade(to: number, ms: number) {
    this.el.style.transition = `opacity ${ms}ms ease-in-out`;
    this.el.style.opacity = String(to);
    return new Promise<void>((resolve) => setTimeout(resolve, ms + SETTLE_MS));
  }

  private open() {
    if (this.limit) clearTimeout(this.limit);
    this.limit = this.closed = null;
    void this.fade(1, this.reduced() ? FADE.reduced : FADE.in);
  }

  /** Fades out, runs `swap` (load what it needs first), lets it be drawn and fades back in. Calls may nest or overlap. */
  async cover<T>(swap: () => T | Promise<T>): Promise<T> {
    this.holds++;
    this.limit ??= setTimeout(() => this.open(), LIMIT_MS);
    try {
      await (this.closed ??= this.fade(0, this.reduced() ? FADE.reduced : FADE.out));
      return await swap();
    } finally {
      if (this.holds === 1) await drawn();
      if (--this.holds === 0 && this.closed) this.open();
    }
  }
}
