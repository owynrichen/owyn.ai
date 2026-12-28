// How far to trust the detectors in this light (docs/architecture/vision-spec.md, "Too dark to check"). How bright a
// picture is says little: a dark coat or skin isn't bad light. What goes with missed faces is a picture without any fine
// contrast in which not even a person's outline is found. What happens then depends on the faces found (find.ts).
import type { Mask } from './detectors';
import { shrink } from './find';

/** Contrast below which "nobody there" isn't believed, 0..127. */
const LITTLE_DETAIL = 12;
/** Below this, one face found doesn't mean everyone was. With a certain face in it, all misses while tuning were below 7. */
const HARDLY_ANY = 9;
/** an outline smaller than this share of the picture is nobody */
const NOBODY = 0.01;
const SIDE = 128;
const TILE = 8;

/** Contrast (standard deviation of brightness) in the better lit tenth of a small picture's tiles. */
export function detail({ data, width, height }: { data: Uint8ClampedArray; width: number; height: number }): number {
  const spreads: number[] = [];
  for (let y = 0; y + TILE <= height; y += TILE) {
    for (let x = 0; x + TILE <= width; x += TILE) {
      let [sum, squares] = [0, 0];
      for (let j = 0; j < TILE * TILE; j++) {
        const i = ((y + Math.floor(j / TILE)) * width + x + (j % TILE)) * 4;
        const v = data[i]! * 0.3 + data[i + 1]! * 0.59 + data[i + 2]! * 0.11;
        sum += v;
        squares += v * v;
      }
      spreads.push(Math.sqrt(Math.max(0, squares / TILE ** 2 - (sum / TILE ** 2) ** 2)));
    }
  }
  return spreads.sort((a, b) => a - b)[Math.floor(spreads.length * 0.9)] ?? 0;
}

/** `dim`: believed only if a certain face is found. `dark`: even then, only the bodies under such faces are shown. */
export type Light = 'good' | 'dim' | 'dark';

export function lightIn(frame: OffscreenCanvas, people: Mask): Light {
  let n = 0;
  for (const v of people.data) if (v > 0.5) n++;
  if (n >= NOBODY * people.data.length) return 'good';
  const c = shrink(frame, SIDE);
  const contrast = detail(c.getContext('2d')!.getImageData(0, 0, c.width, c.height));
  return contrast < HARDLY_ANY ? 'dark' : contrast < LITTLE_DETAIL ? 'dim' : 'good';
}
