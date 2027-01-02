// Which style is over the picture (docs/architecture/style-shaders.md): the fade between styles and the frame-time
// guard. The passes themselves (src/styles/) are a chunk fetched the first time a style is asked for. No style costs
// nothing: the renderer draws as ever.
import type * as THREE from 'three';
import { FADE } from './curtain';
import type { Tier } from './skin';
import type { StylePass } from './styles';

/** centre x, y (shares of the picture, y up) and radii x, y (shares of its height) */
export type Ellipse = [number, number, number, number];
export type StyleMask = { weight: number; face: Ellipse; eyeL: Ellipse; eyeR: Ellipse; mouth: Ellipse };

export type StyleHost = {
  renderer: THREE.WebGLRenderer;
  tier(): Tier;
  fps(): number;
  /** seconds a frame takes by itself, where pictures are drawn slower than that on purpose */
  slowed?(): number | null;
  reducedMotion(): boolean;
  mask(): StyleMask;
  onDrawn(fn: (dt: number) => void): void;
  holdTier(fn: () => boolean): void;
};

export type StyleOptions = {
  /** how much of the style is mixed over the picture, 0..1 */
  strength: number;
  guard: boolean;
  brush?: number;
};

/** what the guard leaves of a style: all of it, the reduced version, the colours alone, nothing */
export const LEVELS = ['full', 'lite', 'grade', 'off'] as const;
export type Level = (typeof LEVELS)[number];

const WARMUP = 30, WINDOW = 120;

/**
 * The frame-time guard, like the cloth's: a 120-frame average under 45 fps and 15 % under the rate before the style
 * steps it down. A step that makes nothing faster means the rate is capped (a 30 fps power saver), not the style.
 */
export class StyleGuard {
  level = 0;
  /** a window passed at this level, or the guard gave up looking */
  settled = false;
  private frames = -WARMUP;
  private time = 0;
  private before = 60;
  private first = 0;

  start(fps: number) {
    this.level = 0;
    this.first = 0;
    // a rate read while things were still loading says little
    this.before = Math.max(50, fps);
    this.again();
  }

  private again() {
    this.settled = false;
    this.frames = -WARMUP;
    this.time = 0;
  }

  /** one styled frame of `dt` seconds; true when the level changed */
  frame(dt: number): boolean {
    if (++this.frames <= 0 || this.level >= LEVELS.length - 1) return false;
    this.time += dt;
    if (this.frames < WINDOW) return false;
    const fps = this.frames / this.time;
    const slow = fps < 45 && fps < this.before * 0.85;
    this.frames = 0;
    this.time = 0;
    if (!slow) {
      this.settled = true;
      return false;
    }
    if (this.level === 2 && fps <= this.first * 1.15) {
      this.level = 0;
      this.before = fps;
      this.again();
      return true;
    }
    this.first ||= fps;
    this.level++;
    this.again();
    return true;
  }
}

const ease = (k: number) => k * k * (3 - 2 * k);

export class StyleControl {
  private wanted: string | null = null;
  private opts: StyleOptions = { strength: 1, guard: true };
  private pass: StylePass | null = null;
  private shown: string | null = null;
  private loading: string | null = null;
  /** 0: the plain picture, 1: the style */
  private k = 0;
  private time = 0;
  /** the styles this device gave up on, until asked for again */
  private slow = new Set<string>();
  readonly guard = new StyleGuard();

  constructor(
    private host: StyleHost,
    private gaveUp: () => void,
    private load = () => import('./styles'),
  ) {
    host.onDrawn((dt) => this.frame(dt));
    host.holdTier(() => !!this.pass && this.opts.guard && !this.guard.settled);
  }

  /** the style to be on the picture (null: none); it fades there */
  show(id: string | null, opts: StyleOptions) {
    this.wanted = id;
    this.opts = opts;
  }

  /** forget what was too slow here */
  retry() {
    this.slow.clear();
    if (this.guard.level) this.guard.start(this.host.fps());
  }

  /** for checks and the debug overlay */
  state() {
    return { wanted: this.wanted, shown: this.shown, k: this.k, level: LEVELS[this.guard.level]! };
  }

  /** draws the style once more over what was just drawn (scripts/check-style.ts times this) */
  draw() {
    this.pass?.render({
      mix: ease(this.k) * this.opts.strength,
      level: LEVELS[this.guard.level]!,
      tier: this.host.tier(),
      mask: this.host.mask(),
      brush: this.opts.brush,
      time: this.time,
      still: this.host.reducedMotion(),
    });
  }

  private frame(dt: number) {
    const want = this.wanted && !this.slow.has(this.wanted) ? this.wanted : null;
    if (!this.pass && !want) return;
    this.time += dt;
    const seconds = (ms: number) => (this.host.reducedMotion() ? FADE.reduced : ms) / 1000;
    if (this.pass && this.shown !== want) {
      this.k = Math.max(0, this.k - dt / seconds(FADE.out));
      if (!this.k) this.drop();
    } else if (this.pass) {
      this.k = Math.min(1, this.k + dt / seconds(FADE.in));
      if (this.k === 1 && this.opts.guard && !document.hidden && this.guard.frame(Math.min(dt, this.host.slowed?.() ?? dt)) && LEVELS[this.guard.level] === 'off') {
        console.info(`style ${this.shown}: too slow here, off`);
        this.slow.add(this.shown!);
        this.gaveUp();
      }
    } else if (want && this.loading !== want) void this.fetch(want);
    if (this.pass && this.k > 0) this.draw();
  }

  private drop() {
    this.pass?.dispose();
    this.pass = this.shown = null;
  }

  private async fetch(id: string) {
    this.loading = id;
    try {
      const pass = await (await this.load()).createStyle(id, this.host.renderer, this.host.tier());
      if (this.wanted !== id || this.pass) return pass.dispose();
      this.pass = pass;
      this.shown = id;
      this.k = 0;
      this.guard.start(this.host.fps());
    } catch (err) {
      console.info(`style ${id}:`, (err as Error)?.message ?? err);
      this.slow.add(id);
    } finally {
      if (this.loading === id) this.loading = null;
    }
  }
}
