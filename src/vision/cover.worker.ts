// Covers the faces in one frozen picture, off the main thread (docs/architecture/vision-spec.md, "Covering faces on the
// device"). The uncovered picture is dropped here as soon as it is covered; only the finished JPEG goes back. After
// loading, this worker has no network at all. Any error is 'failed': the page then has no picture.
import { asset } from '../assets';
import { MAX_PICTURE_BYTES, MAX_PICTURE_SIDE } from '../../shared/protocol';
import { guardNetwork } from '../camera/worker-net';
import type { Box } from './boxes';
import { iou } from './boxes';
import { loadDetectors, type Detectors } from './detectors';
import { cover, coverOutside } from './fill';
import { findCover, findFaces, SCORES, shrink, type Area } from './find';
import { bareJpeg } from './jpeg';

/** `id` comes back on the answer. */
export type CoverIn =
  | { type: 'init'; id: number; base: string }
  /** `recent`: faces the camera tracked in the last second, 0..1 */
  | { type: 'take'; id: number; bitmap: ImageBitmap; recent: Box[] }
  /** covers a spot too, 0..1 */
  | { type: 'tap'; id: number; x: number; y: number }
  | { type: 'drop' };
export type CoverOut =
  | { type: 'ready'; id: number; ms: number }
  | { type: 'picture'; id: number; jpeg: ArrayBuffer; width: number; height: number; /** 0..1 */ areas: Area[]; /** too dark for more: all but the clothes of people found is covered */ partly: boolean; ms: number }
  /** no picture this time, but the next one may work */
  | { type: 'refused'; id: number; reason: 'too-dark' }
  | { type: 'failed'; message: string };

/** Size to aim for; the server's limits are MAX_PICTURE_SIDE and MAX_PICTURE_BYTES (vision-spec.md, section 4). */
export const TARGET_BYTES = 100_000;
/** A tap covers a circle this wide, as a share of the long side. */
export const TAP = 0.16;
/** Where the face is in the self-test picture, 0..1. */
export const TEST_FACE: Box = { x: 0.383, y: 0.228, w: 0.27, h: 0.493 };

const scope = self as unknown as { postMessage(m: CoverOut, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<CoverIn>) => void) | null };
const shutNetwork = guardNetwork('cover worker');
let detectors: Detectors | null = null;
/** the current picture at full size, covered */
let covered: OffscreenCanvas | null = null;
let areas: Area[] = [];
let partly = false;
let queue: Promise<unknown> = Promise.resolve();

const canvasOf = (bitmap: ImageBitmap) => {
  const c = new OffscreenCanvas(bitmap.width, bitmap.height);
  c.getContext('2d', { willReadFrequently: true })!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return c;
};

function coverAll(c: OffscreenCanvas, list: Area[], keep: Box[] | null = null) {
  const g = c.getContext('2d')!;
  const p = g.getImageData(0, 0, c.width, c.height);
  for (const a of list) cover(p, a);
  if (keep) coverOutside(p, keep);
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
  const at = areas.map((a) => ({ by: a.by, x: a.x / c.width, y: a.y / c.height, w: a.w / c.width, h: a.h / c.height }));
  scope.postMessage({ type: 'picture', id, jpeg: jpeg.buffer, width: Math.round(c.width * k), height: Math.round(c.height * k), areas: at, partly, ms: performance.now() - t0 }, [jpeg.buffer]);
}

/** Each detector must find the person in a known picture, so one that loads but sees nothing can't pass for "nobody there". */
async function selfTest(d: Detectors, base: string) {
  const res = await fetch(asset(`${base}vision/selftest.jpg`));
  if (!res.ok) throw new Error(`self-test ${res.status}`);
  const c = canvasOf(await createImageBitmap(await res.blob()));
  const face = { x: TEST_FACE.x * c.width, y: TEST_FACE.y * c.height, w: TEST_FACE.w * c.width, h: TEST_FACE.h * c.height };
  const sees = async (only: Partial<Detectors>) => (await findFaces(c, { ...d, ...only })).some((f) => iou(f, face) > 0.3);
  if (!(await sees({ yunet: async () => [] }))) throw new Error('self-test: blaze');
  if (!(await sees({ blaze: () => [] }))) throw new Error('self-test: yunet');
  const small = shrink(c, 256);
  const k = c.width / small.width;
  if (!d.faint(small).some((f) => iou({ x: f.x * k, y: f.y * k, w: f.w * k, h: f.h * k }, face) > 0.3)) throw new Error('self-test: faint');
  const mask = d.people(small);
  const x = Math.floor((TEST_FACE.x + TEST_FACE.w / 2) * mask.w);
  const y = Math.floor((TEST_FACE.y + TEST_FACE.h / 2) * mask.h);
  if (!(mask.data[y * mask.w + x]! > 0.5) || !(mask.data[0]! < 0.5)) throw new Error('self-test: people');
}

async function handle(m: CoverIn) {
  const t0 = performance.now();
  if (m.type === 'init') {
    const d = await loadDetectors(m.base, SCORES);
    await selfTest(d, m.base);
    shutNetwork();
    detectors = d;
    return scope.postMessage({ type: 'ready', id: m.id, ms: performance.now() - t0 });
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
    const found = await findCover(c, detectors, m.recent.map((b) => ({ x: b.x * c.width, y: b.y * c.height, w: b.w * c.width, h: b.h * c.height })));
    if (!found) return scope.postMessage({ type: 'refused', id: m.id, reason: 'too-dark' });
    ({ areas } = found);
    partly = !!found.keep;
    coverAll(c, areas, found.keep);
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
