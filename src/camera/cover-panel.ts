// The camera debug window's "what would be sent" panel (with the `vision` setting): runs FaceCover on the live frame and
// shows the covered JPEG with what was covered. Nothing is sent or stored; a picture lives only while it is on screen.
import { CoverError, type Area, type CoveredPicture, type FaceCover } from '../vision';
import type { Box } from '../vision/boxes';

export type CoverSource = () => { video: ImageBitmapSource; recent: readonly Box[] } | null;

/** Pause between two pictures, ms; never less than twice what the last one took. */
export const EVERY_MS = 1500;
export const EVERY_SLOW_MS = 5000;
/** The visitor flow gives up on a picture after this (FaceCover's default). The preview waits longer and says so. */
export const VISITOR_LIMIT_MS = 2000;
export const PANEL_LIMITS = { timeoutMs: 15_000, loadTimeoutMs: 90_000 };

export const AREA_KINDS: Record<Area['by'], { colour: string; label: string }> = {
  face: { colour: '#ffd400', label: 'face found' },
  recent: { colour: '#3cf', label: 'tracked face' },
  person: { colour: '#ff4fd8', label: 'whole head (person outline)' },
  faint: { colour: '#fa8', label: 'possible face' },
  shade: { colour: '#b9a5ff', label: 'dark shape against the light' },
  tap: { colour: '#7f7', label: 'tapped' },
};

export class CoverPanel {
  readonly el: HTMLElement;
  private img: HTMLImageElement;
  private boxes: HTMLElement;
  private status: HTMLElement;
  private auto: HTMLInputElement;
  private overlays: HTMLInputElement;
  private on: HTMLInputElement;
  private pic: CoveredPicture | null = null;
  private timer = 0;
  private running = false;
  private shown = false;
  /** bumped whenever what is in flight must not be shown any more */
  private generation = 0;
  private note = '';
  private tookMs = 0;

  constructor(
    private cover: FaceCover,
    private source: CoverSource,
    private slow = false,
  ) {
    const el = (this.el = document.createElement('div'));
    el.className = 'cover';
    el.innerHTML = `
      <div class="row"><label style="display:flex;gap:4px"><input type="checkbox" data-cover-on checked />what would be sent</label></div>
      <div data-cover-body>
        <div class="shot"><img alt="covered picture, as it would be sent (not mirrored); tap to cover a missed spot" hidden /><div class="areas"></div></div>
        <div class="row"><button data-cover-take>take</button><label style="display:flex;gap:4px"><input type="checkbox" data-cover-auto checked />auto</label><label style="display:flex;gap:4px"><input type="checkbox" data-cover-boxes checked />boxes</label></div>
        <pre class="covered"></pre>
      </div>`;
    this.img = el.querySelector('img')!;
    this.boxes = el.querySelector('.areas')!;
    this.status = el.querySelector('pre')!;
    this.on = el.querySelector('[data-cover-on]')!;
    this.auto = el.querySelector('[data-cover-auto]')!;
    this.overlays = el.querySelector('[data-cover-boxes]')!;
    this.on.addEventListener('change', () => {
      el.querySelector<HTMLElement>('[data-cover-body]')!.hidden = !this.on.checked;
      this.changed();
    });
    this.auto.addEventListener('change', () => this.changed());
    this.overlays.addEventListener('change', () => (this.boxes.hidden = !this.overlays.checked));
    el.querySelector('[data-cover-take]')!.addEventListener('click', () => void this.take());
    this.img.addEventListener('click', (e) => void this.tap(e));
    document.addEventListener('visibilitychange', () => this.changed());
    this.describe();
  }

  /** Whether the debug window is showing the panel. */
  set active(v: boolean) {
    if (v === this.shown) return;
    this.shown = v;
    this.changed();
  }

  private get live() {
    return this.shown && this.on.checked && !document.hidden;
  }

  private changed() {
    clearTimeout(this.timer);
    if (!this.live) return this.drop();
    if (this.auto.checked && !this.running) this.schedule(0);
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      // a failed detector stays failed until "take" is pressed: no reload loop
      if (this.live && this.auto.checked && this.cover.state !== 'failed') void this.take();
    }, ms);
  }

  private drop() {
    this.generation++;
    this.pic?.discard();
    this.pic = null;
    this.show();
  }

  /** One picture of the current frame; never two at once. */
  async take(): Promise<void> {
    if (this.running || !this.live) return;
    this.running = true;
    const generation = this.generation;
    try {
      if (this.cover.state !== 'ready') {
        this.note = 'loading detectors...';
        this.describe();
        await this.cover.load();
        this.note = 'taking...';
        this.describe();
      }
      if (generation !== this.generation) return;
      const frame = this.source();
      if (!frame) throw new CoverError('no-frame');
      const t0 = performance.now();
      const pic = await this.cover.take(frame.video, frame.recent);
      if (generation !== this.generation) return pic.discard();
      this.tookMs = performance.now() - t0;
      this.pic = pic;
      this.note = '';
      this.show();
    } catch (err) {
      if (generation === this.generation) this.refused(err);
    } finally {
      this.running = false;
      if (this.live && this.auto.checked) this.schedule(Math.max(this.slow ? EVERY_SLOW_MS : EVERY_MS, 2 * this.tookMs));
    }
  }

  private async tap(e: MouseEvent) {
    const pic = this.pic;
    const r = this.img.getBoundingClientRect();
    if (!pic || !r.width || !r.height) return;
    // the next picture would undo the tap
    this.auto.checked = false;
    clearTimeout(this.timer);
    try {
      await pic.cover((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      if (pic === this.pic) this.show();
    } catch (err) {
      if (pic === this.pic && !(err instanceof CoverError && err.reason === 'busy')) this.refused(err);
    }
  }

  /** Fail closed: whatever went wrong, the last picture goes too. */
  private refused(err: unknown) {
    const reason = err instanceof CoverError ? (err.reason as string) : '';
    this.note = `no picture: ${reason === 'too-dark' ? 'too dark' : err instanceof Error ? err.message.replace(/^no picture: /, '') : String(err)}`;
    this.pic?.discard();
    this.pic = null;
    this.show();
  }

  private show() {
    const pic = this.pic && !this.pic.gone ? this.pic : null;
    this.img.hidden = !pic;
    if (pic) this.img.src = pic.url;
    else this.img.removeAttribute('src');
    this.boxes.replaceChildren(
      ...(pic?.areas ?? []).map((a) => {
        const d = document.createElement('i');
        d.dataset.by = a.by;
        d.style.cssText = `left:${a.x * 100}%;top:${a.y * 100}%;width:${a.w * 100}%;height:${a.h * 100}%;border-color:${AREA_KINDS[a.by].colour}`;
        return d;
      }),
    );
    this.describe();
  }

  private describe() {
    const pic = this.pic;
    const counts = Object.entries(AREA_KINDS).map(([by, k]) => [k, pic?.areas.filter((a) => a.by === by).length ?? 0] as const);
    this.status.replaceChildren(
      `detectors ${this.cover.state}${this.cover.state === 'ready' ? `, workers ${this.cover.workers}` : ''}${this.cover.state === 'failed' ? ` (${this.cover.error}); "take" tries again` : ''}\n`,
      this.note
        ? `${this.note}\n`
        : pic
          ? `${pic.width}x${pic.height}  find+cover ${Math.round(pic.ms)} ms  total ${Math.round(this.tookMs)} ms\n${this.tookMs > VISITOR_LIMIT_MS ? `over ${VISITOR_LIMIT_MS / 1000} s: the visitor flow would give up on this one\n` : ''}`
          : 'no picture\n',
      ...counts.flatMap(([k, n]) => {
        const s = document.createElement('span');
        s.style.color = k.colour;
        s.textContent = `${k.label} ${n}\n`;
        return [s];
      }),
      'local only: nothing is sent or stored',
    );
  }
}
