// Whether there is enough light to trust the detectors (docs/architecture/vision-spec.md, "Too dark to check"). Finding one
// face, or a person's outline, says nothing about someone else in the picture, so it goes by the light alone: enough contrast
// above the camera's noise, not burnt out, and no glare over it. How bright a picture is isn't used: dark skin isn't bad light.
import { shrink } from './find';

/** How many times the noise the contrast must be. The missed faces of the tuning set were below this, glare and burnt-out pictures aside. */
const CLEAR = 14;
/** Brighter half against darker half: about 1 when most of the picture is burnt out. */
const RANGE = 1.12;
/** The darkest spots of a picture under glare are no darker than this, 0..255. */
const VEIL = 80;

type Grey = { v: Float32Array; w: number; h: number };

export function greyOf({ data, width, height }: { data: Uint8ClampedArray; width: number; height: number }): Grey {
  const v = new Float32Array(width * height);
  for (let i = 0; i < v.length; i++) v[i] = data[i * 4]! * 0.3 + data[i * 4 + 1]! * 0.59 + data[i * 4 + 2]! * 0.11;
  return { v, w: width, h: height };
}

const quantile = (list: number[] | Float32Array, share: number) => Float32Array.from(list).sort()[Math.min(list.length - 1, Math.floor(share * list.length))] ?? 0;

/** Contrast (standard deviation of brightness) in the better lit tenth of the picture's tiles, `tile` px each. */
export function detail({ v, w, h }: Grey, tile: number): number {
  const spreads: number[] = [];
  for (let y = 0; y + tile <= h; y += tile) {
    for (let x = 0; x + tile <= w; x += tile) {
      let [sum, squares] = [0, 0];
      for (let j = 0; j < tile * tile; j++) {
        const b = v[(y + Math.floor(j / tile)) * w + x + (j % tile)]!;
        sum += b;
        squares += b * b;
      }
      spreads.push(Math.sqrt(Math.max(0, squares / tile ** 2 - (sum / tile ** 2) ** 2)));
    }
  }
  return quantile(spreads, 0.9);
}

/** Grain: how much single pixels differ from what their neighbours suggest, in the smoothest fifth of the picture. */
export function noise({ v, w, h }: Grey): number {
  const grain: number[] = [];
  for (let i = w; i < w * (h - 1); i += w > 640 ? 37 : 5) {
    const x = i % w;
    if (!x || x === w - 1) continue;
    grain.push(Math.abs(4 * v[i]! - 2 * (v[i - 1]! + v[i + 1]! + v[i - w]! + v[i + w]!) + v[i - w - 1]! + v[i - w + 1]! + v[i + w - 1]! + v[i + w + 1]!));
  }
  return quantile(grain, 0.2);
}

/** Contrast against noise. Cameras smooth noise away, and what is left of it shows in smaller copies, so it takes the worst of three. */
export function clearness(at: (side: number) => Grey, full: Grey): number {
  const coarse = detail(at(48), 4);
  return Math.min(coarse / (noise(full) * 0.35 + 1), coarse / (noise(at(320)) + 1), detail(at(128), 8) / (noise(at(160)) + 1));
}

export function tooDark(frame: OffscreenCanvas): boolean {
  const read = (c: OffscreenCanvas) => greyOf(c.getContext('2d')!.getImageData(0, 0, c.width, c.height));
  const at = (side: number) => read(shrink(frame, side));
  const { v } = at(128);
  if (quantile(v, 0.01) > VEIL || (quantile(v, 0.75) + 10) / (quantile(v, 0.25) + 10) < RANGE) return true;
  return !(clearness(at, read(frame)) >= CLEAR);
}
