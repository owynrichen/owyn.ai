// Coverage and shimmer of a hair frame sequence, with the measures of tools/likeness/hairqa.ts (docs/art/likeness-tests.md).
import { PNG } from 'pngjs';
import { coverageUniformity, hairMask, sparkle, temporalFlicker } from '../likeness/hairqa.ts';
import { lightness, type Img } from '../likeness/metrics.ts';

export type Frame = { image: string; without?: string };

const decode = (data: string): Img => {
  const p = PNG.sync.read(Buffer.from(data.split(',')[1]!, 'base64'));
  return { w: p.width, h: p.height, data: p.data };
};

/** `dist`: m from the camera of page.ts (28° tall, 640 px) to the head */
export function shimmer(frames: Frame[], dist: number) {
  const MM_PX = (1000 * dist * 2 * Math.tan((14 * Math.PI) / 180)) / 640; // mm per px at the head
  const Ls: Float32Array[] = [], Ms: Uint8Array[] = [];
  let ref: Img | null = null, w = 0, h = 0, covered = 0;
  let first: { uni: ReturnType<typeof coverageUniformity>; sparkle: number | null } | null = null;
  for (const f of frames) {
    const img = decode(f.image);
    if (f.without) ref = decode(f.without);
    ({ w, h } = img);
    const L = lightness(img), mask = hairMask(img, ref!);
    covered += mask.reduce((a, b) => a + b, 0);
    first ??= { uni: coverageUniformity(mask, new Uint8Array(w * h).fill(1), w, h, MM_PX), sparkle: sparkle(L, mask, w, h, MM_PX) };
    Ls.push(L);
    Ms.push(mask);
  }
  const fl = temporalFlicker(Ls, Ms, w, h, MM_PX)!;
  return { ...fl, coverage: (100 * covered) / (frames.length * w * h), cv2: first!.uni?.cv['2'] ?? NaN, cv5: first!.uni?.cv['5'] ?? NaN, sparkle: first!.sparkle ?? NaN };
}
