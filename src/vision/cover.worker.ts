// Covers the faces in one frozen picture, off the main thread (docs/architecture/vision-spec.md, "Covering faces on the
// device"). The uncovered picture is dropped here as soon as it is covered; only the finished JPEG goes back. After
// loading, this worker has no network at all. Any error is 'failed': the page then has no picture.
import { MAX_PICTURE_BYTES, MAX_PICTURE_SIDE } from '../../shared/protocol';
import { guardNetwork } from '../camera/worker-net';
import type { Box } from './boxes';
import { clampBox } from './boxes';
import { loadDetectors, type Detectors } from './detectors';
import { cover } from './fill';
import { findAreas, lightOf, SCORES, searcher, shrink, type Area } from './find';
import { Helper, sharedWith } from './helpers';
import { bareJpeg } from './jpeg';
import { tooDark } from './light';
import { canvasOf, selfTest } from './selftest';

/** `id` comes back on the answer. */
export type CoverIn =
  | { type: 'init'; id: number; base: string; helpers: number }
  /** `recent`: faces the camera tracked in the last second, 0..1 */
  | { type: 'take'; id: number; bitmap: ImageBitmap; recent: Box[] }
  /** covers a spot too, 0..1 */
  | { type: 'tap'; id: number; x: number; y: number }
  | { type: 'drop' };
export type CoverOut =
  | { type: 'ready'; id: number; ms: number; /** how many search, this one included */ workers: number }
  | { type: 'picture'; id: number; jpeg: ArrayBuffer; width: number; height: number; /** 0..1 */ areas: Area[]; ms: number }
  /** no picture this time, but the next one may work */
  | { type: 'refused'; id: number; reason: 'too-dark' }
  | { type: 'failed'; message: string };

/** Size to aim for; the server's limits are MAX_PICTURE_SIDE and MAX_PICTURE_BYTES (vision-spec.md, section 4). */
export const TARGET_BYTES = 100_000;
/** A tap covers a circle this wide, as a share of the long side. */
export const TAP = 0.16;

const scope = self as unknown as { postMessage(m: CoverOut, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<CoverIn>) => void) | null };
const shutNetwork = guardNetwork('cover worker');
let detectors: Detectors | null = null;
/** they search the same picture, so it takes less time */
let helpers: Helper[] = [];
/** the current picture at full size, covered */
let covered: OffscreenCanvas | null = null;
let areas: Area[] = [];
let queue: Promise<unknown> = Promise.resolve();

function coverAll(c: OffscreenCanvas, list: Area[]) {
  const g = c.getContext('2d')!;
  const p = g.getImageData(0, 0, c.width, c.height);
  for (const a of list) cover(p, a);
  g.putImageData(p, 0, 0);
}

async function encode(c: OffscreenCanvas): Promise<Uint8Array<ArrayBuffer>> {
  const small = shrink(c, MAX_PICTURE_SIDE);
  let best: Uint8Array<ArrayBuffer> | null = null;
  for (const quality of [0.7, 0.55, 0.4, 0.25]) {
    const blob = await small.convertToBlob({ type: 'image/jpeg', quality });
    best = bareJpeg(new Uint8Array(await blob.arrayBuffer()));
    if (best.length <= TARGET_BYTES) return best;
  }
  if (!best || best.length > MAX_PICTURE_BYTES) throw new Error('picture too large');
  return best;
}

async function post(id: number, t0: number) {
  const c = covered!;
  const jpeg = await encode(c);
  const k = Math.min(1, MAX_PICTURE_SIDE / Math.max(c.width, c.height));
  const at = areas.map((a) => ({ by: a.by, ...clampBox({ x: a.x / c.width, y: a.y / c.height, w: a.w / c.width, h: a.h / c.height }, 1, 1) }));
  scope.postMessage({ type: 'picture', id, jpeg: jpeg.buffer, width: Math.round(c.width * k), height: Math.round(c.height * k), areas: at, ms: performance.now() - t0 }, [jpeg.buffer]);
}

async function handle(m: CoverIn) {
  const t0 = performance.now();
  if (m.type === 'init') {
    const own = async () => {
      const d = await loadDetectors(m.base, SCORES);
      await selfTest(d, m.base);
      return d;
    };
    const make = () => new Worker(new URL('./find.worker.ts', import.meta.url), { type: 'module' });
    const [d, others] = await Promise.all([own(), Helper.start(m.helpers, m.base, make)]);
    helpers = others;
    shutNetwork();
    detectors = d;
    return scope.postMessage({ type: 'ready', id: m.id, ms: performance.now() - t0, workers: 1 + helpers.length });
  }
  if (m.type === 'drop') {
    covered = null;
    areas = [];
    return;
  }
  if (m.type === 'take') {
    covered = null;
    const c = canvasOf(m.bitmap);
    if (!detectors) throw new Error('not ready');
    if (!c.width || !c.height) throw new Error('empty picture');
    const light = lightOf(c);
    if (tooDark(light)) return scope.postMessage({ type: 'refused', id: m.id, reason: 'too-dark' });
    const recent = m.recent.map((b) => ({ x: b.x * c.width, y: b.y * c.height, w: b.w * c.width, h: b.h * c.height }));
    for (const h of helpers) h.show(c.getContext('2d')!.getImageData(0, 0, c.width, c.height));
    try {
      areas = await findAreas(c, detectors, recent, sharedWith(helpers, searcher(c, detectors)), light);
    } finally {
      for (const h of helpers) h.drop();
    }
    coverAll(c, areas);
    covered = c;
    return post(m.id, t0);
  }
  if (!covered) throw new Error('no picture');
  const d = TAP * Math.max(covered.width, covered.height);
  const spot: Area = { by: 'tap', x: m.x * covered.width - d / 2, y: m.y * covered.height - d / 2, w: d, h: d };
  coverAll(covered, [spot]);
  areas.push(spot);
  return post(m.id, t0);
}

scope.onmessage = (e) => {
  queue = queue.then(() => handle(e.data)).catch((err) => {
    covered = null;
    scope.postMessage({ type: 'failed', message: String((err as Error)?.message ?? err) });
  });
};
