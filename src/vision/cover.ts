// One picture with every face covered, for "what do you see?" (docs/architecture/vision-spec.md, sections 2 and 4). This
// is the only way to get camera pixels meant for sending. It sends nothing itself.
//
//   const cover = new FaceCover({ enabled: settings.bool('vision') });
//   await cover.load();                              // models and self-test
//   const pic = await cover.take(video, recent);     // throws CoverError: then there is no picture ('too-dark': say TOO_DARK)
//   img.src = pic.url;                               // exactly the bytes approve() returns
//   await pic.cover(x, y);                           // a missed spot, 0..1; pic.url changes
//   const jpeg = pic.approve(img.src);               // only for the version on screen; ends the picture
//   pic.discard();
//
// Fails closed: no detector, a failed self-test, an error or more than `timeoutMs` means no picture. There is no way to
// get the picture uncovered.
import type { Box } from './boxes';
import type { Area } from './find';
import type { CoverIn, CoverOut } from './cover.worker';

/** What to tell the visitor when a picture is refused as 'too-dark': dim, or washed out by a light behind them. */
export const TOO_DARK = "It's too dark to see people clearly, so I didn't take the picture. Try with more light on you, and none behind you.";

/** After 'too-dark' the next picture may work; after 'failed' or 'timeout', `load()` again. */
export type CoverReason = 'too-dark' | 'off' | 'not-ready' | 'busy' | 'no-frame' | 'failed' | 'timeout' | 'gone' | 'not-shown';
export class CoverError extends Error {
  constructor(readonly reason: CoverReason, detail = '') {
    super(`no picture: ${reason}${detail && ` (${detail})`}`);
  }
}

export type CoverState = 'off' | 'idle' | 'loading' | 'ready' | 'failed';
type Result = Extract<CoverOut, { type: 'picture' }>;

export class CoveredPicture {
  private jpeg!: Uint8Array<ArrayBuffer>;
  /** object URL of the bytes, for the preview */
  url = '';
  width = 0;
  height = 0;
  /** what was covered, 0..1; says nothing about who */
  areas: Area[] = [];
  /** time to find, cover and encode, ms */
  ms = 0;
  gone = false;
  private busy = false;

  constructor(first: Result, private tap: (x: number, y: number) => Promise<Result>, private ended: () => void) {
    this.set(first);
  }

  private set(r: Result) {
    if (this.url) URL.revokeObjectURL(this.url);
    this.jpeg = new Uint8Array(r.jpeg);
    this.url = URL.createObjectURL(new Blob([this.jpeg], { type: 'image/jpeg' }));
    [this.width, this.height, this.areas, this.ms] = [r.width, r.height, r.areas, r.ms];
  }

  /** Covers a spot the detectors missed, 0..1 in the picture. If that fails, the picture is gone. */
  async cover(x: number, y: number): Promise<void> {
    if (this.gone) throw new CoverError('gone');
    if (this.busy) throw new CoverError('busy');
    this.busy = true;
    try {
      const r = await this.tap(Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y)));
      if (this.gone) throw new CoverError('gone');
      this.set(r);
    } catch (err) {
      this.discard();
      throw err;
    } finally {
      this.busy = false;
    }
  }

  /** The bytes behind `shown`, the URL the visitor is looking at. Refuses an older version, or one still being covered. */
  approve(shown: string): Uint8Array<ArrayBuffer> {
    if (this.gone) throw new CoverError('gone');
    if (this.busy) throw new CoverError('busy');
    if (shown !== this.url) throw new CoverError('not-shown');
    const jpeg = this.jpeg;
    this.discard();
    return jpeg;
  }

  discard() {
    if (this.gone) return;
    this.gone = true;
    URL.revokeObjectURL(this.url);
    this.jpeg = new Uint8Array(0);
    this.areas = [];
    this.ended();
  }
}

export type Device = Pick<Navigator, 'userAgent' | 'hardwareConcurrency' | 'maxTouchPoints'> & { /** GB, not in Safari */ deviceMemory?: number };

/** iPhones and iPads, whatever the browser: they all use Safari's engine. An iPad may say it is a Mac, but no Mac has touch. */
const isIos = (d: Device) => /iPhone|iPad|iPod/.test(d.userAgent) || (/Macintosh/.test(d.userAgent) && d.maxTouchPoints > 1);

/**
 * How many: one core is for cover.worker.ts, one for the page itself. None where memory is short: iOS closes a page that uses
 * too much without telling it, and one of its cores is fast enough alone.
 */
export const helpersFor = (d: Device): number => (isIos(d) || (d.deviceMemory ?? 8) <= 2 ? 0 : Math.max(0, Math.min(2, (d.hardwareConcurrency || 1) - 2)));

export type FaceCoverOptions = { enabled: boolean; base?: string; /** for one picture, ms */ timeoutMs?: number; loadTimeoutMs?: number; /** workers besides the first; by default what the device can take */ helpers?: number; worker?: () => Worker };

export class FaceCover {
  state: CoverState;
  /** why it failed, for the debug overlay */
  error = '';
  /** how many search a picture, once ready */
  workers = 0;
  /** none after a failure with some: it may have been too much memory */
  private helpers: number;
  private worker: Worker | null = null;
  private loading: Promise<void> | null = null;
  private waiting = new Map<number, { resolve(m: CoverOut): void; reject(e: CoverError): void }>();
  private nextId = 1;
  private current: CoveredPicture | null = null;
  private taking = false;

  constructor(private o: FaceCoverOptions) {
    this.state = o.enabled ? 'idle' : 'off';
    this.helpers = o.helpers ?? helpersFor(navigator);
  }

  /** Loads the detectors and checks that each one works. Again after a failure: starts over. */
  load(): Promise<void> {
    if (this.state === 'off') return Promise.reject(new CoverError('off'));
    return (this.loading ??= this.begin());
  }

  private async begin() {
    const some = this.helpers > 0;
    try {
      await this.start();
    } catch (err) {
      if (!some || (err as CoverError).reason !== 'failed') throw err;
      await this.load(); // with this worker alone, now
    }
  }

  private async start() {
    this.state = 'loading';
    this.error = '';
    try {
      const w = (this.worker = this.o.worker ? this.o.worker() : new Worker(new URL('./cover.worker.ts', import.meta.url), { type: 'module' }));
      w.onmessage = (e: MessageEvent<CoverOut>) => this.message(e.data);
      w.onerror = (e) => this.fail('failed', e.message || 'worker error');
      const r = await this.ask({ type: 'init', id: 0, base: this.o.base ?? import.meta.env.BASE_URL, helpers: this.helpers }, this.o.loadTimeoutMs ?? 30_000);
      this.workers = (r as Extract<CoverOut, { type: 'ready' }>).workers;
      this.state = 'ready';
    } catch (err) {
      throw err instanceof CoverError ? err : this.fail('failed', String((err as Error)?.message ?? err));
    }
  }

  /**
   * Freezes `source` (the camera's video, at its full size) and covers it. `recent`: faces tracked in the last second,
   * 0..1. Any earlier picture is discarded.
   */
  async take(source: ImageBitmapSource, recent: readonly Box[] = []): Promise<CoveredPicture> {
    if (this.state === 'off') throw new CoverError('off');
    if (this.state !== 'ready') throw new CoverError('not-ready');
    if (this.taking) throw new CoverError('busy');
    this.taking = true;
    this.current?.discard();
    try {
      const bitmap = await createImageBitmap(source).catch((e) => {
        throw new CoverError('no-frame', String(e?.message ?? e));
      });
      const r = await this.ask({ type: 'take', id: 0, bitmap, recent: recent.map(({ x, y, w, h }) => ({ x, y, w, h })) }, this.o.timeoutMs ?? 2000, [bitmap]);
      const pic: CoveredPicture = new CoveredPicture(
        r as Result,
        (x, y) => this.ask({ type: 'tap', id: 0, x, y }, this.o.timeoutMs ?? 2000) as Promise<Result>,
        () => {
          if (this.current === pic) this.current = null;
          this.worker?.postMessage({ type: 'drop' } satisfies CoverIn);
        },
      );
      return (this.current = pic);
    } finally {
      this.taking = false;
    }
  }

  private ask(m: Exclude<CoverIn, { type: 'drop' }>, timeoutMs: number, transfer: ImageBitmap[] = []): Promise<CoverOut> {
    return new Promise((resolve, reject) => {
      if (!this.worker) {
        transfer.forEach((b) => b.close());
        return reject(new CoverError('not-ready'));
      }
      const id = this.nextId++;
      const timer = setTimeout(() => this.fail('timeout'), timeoutMs);
      this.waiting.set(id, { resolve: (r) => (clearTimeout(timer), resolve(r)), reject: (e) => (clearTimeout(timer), reject(e)) });
      this.worker.postMessage({ ...m, id }, transfer);
    });
  }

  private message(m: CoverOut) {
    if (m.type === 'failed') return void this.fail('failed', m.message);
    if (m.type === 'refused') this.waiting.get(m.id)?.reject(new CoverError(m.reason));
    else this.waiting.get(m.id)?.resolve(m);
    this.waiting.delete(m.id);
  }

  /** Stops everything: the worker (with whatever picture it holds), the request and the picture on screen. */
  private fail(reason: CoverReason, detail = ''): CoverError {
    const err = new CoverError(reason, detail);
    if (reason === 'failed') this.helpers = 0;
    this.stop();
    this.state = 'failed';
    this.error = err.message;
    for (const w of this.waiting.values()) w.reject(err);
    this.waiting.clear();
    return err;
  }

  private stop() {
    this.worker?.terminate();
    this.worker = null;
    this.loading = null;
    this.current?.discard();
  }

  /** Frees the models and any picture. */
  dispose() {
    if (this.state === 'off') return;
    this.fail('gone');
    this.state = 'idle';
  }
}
