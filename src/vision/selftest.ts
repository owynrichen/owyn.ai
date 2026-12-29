// Each detector must find the person in a known picture, so one that loads but sees nothing can't pass for "nobody there".
// Every worker that searches runs it before its first picture.
import { asset } from '../assets';
import { iou, type Box } from './boxes';
import type { Detectors } from './detectors';
import { findFaces, pool, searcher, shrink } from './find';

/** Where the face is in the self-test picture, 0..1. */
export const TEST_FACE: Box = { x: 0.383, y: 0.228, w: 0.27, h: 0.493 };

export const canvasOf = (bitmap: ImageBitmap): OffscreenCanvas => {
  const c = new OffscreenCanvas(bitmap.width, bitmap.height);
  c.getContext('2d', { willReadFrequently: true })!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return c;
};

export async function selfTest(d: Detectors, base: string): Promise<void> {
  const res = await fetch(asset(`${base}vision/selftest.jpg`));
  if (!res.ok) throw new Error(`self-test ${res.status}`);
  const c = canvasOf(await createImageBitmap(await res.blob()));
  const face = { x: TEST_FACE.x * c.width, y: TEST_FACE.y * c.height, w: TEST_FACE.w * c.width, h: TEST_FACE.h * c.height };
  const sees = async (only: Partial<Detectors>) => (await findFaces(pool([searcher(c, { ...d, ...only })]))).some((f) => iou(f, face) > 0.3);
  if (!(await sees({ yunet: async () => [] }))) throw new Error('self-test: blaze');
  if (!(await sees({ blaze: () => [] }))) throw new Error('self-test: yunet');
  const small = shrink(c, 256);
  const k = c.width / small.width;
  const faint = await d.faint(small);
  for (const list of [faint.blaze, faint.yunet]) if (!list.some((f) => iou({ x: f.x * k, y: f.y * k, w: f.w * k, h: f.h * k }, face) > 0.3)) throw new Error('self-test: faint');
  const mask = d.people(small);
  const x = Math.floor((TEST_FACE.x + TEST_FACE.w / 2) * mask.w);
  const y = Math.floor((TEST_FACE.y + TEST_FACE.h / 2) * mask.h);
  if (!(mask.data[y * mask.w + x]! > 0.5) || !(mask.data[0]! < 0.5)) throw new Error('self-test: people');
}
