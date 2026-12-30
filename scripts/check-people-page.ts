// Runs in the page for scripts/check-people.ts: covers a picture with the client's own code (src/vision), or only its
// faces, or only shrinks and encodes it the same way.
import { MAX_PICTURE_SIDE } from '../shared/protocol';
import type { Cover } from '../shared/protocol';
import { coversOf } from '../src/vision/covers';
import { CoverError, FaceCover } from '../src/vision/cover';
import { cover as paint, reach } from '../src/vision/fill';
import { loadDetectors, type Detectors } from '../src/vision/detectors';
import { lightOf, lookFor, SCORES, shrink } from '../src/vision/find';
import { bareJpeg } from '../src/vision/jpeg';
import { tooDark } from '../src/vision/light';
import { packed } from './check-cover-page';

// far more than the client's 2 s: this machine may be busy, and speed isn't measured here
const faces = new FaceCover({ enabled: true, base: '/', timeoutMs: 30_000, loadTimeoutMs: 120_000 });
export const start = () => faces.load();

const base64 = (b: Uint8Array) => btoa(Array.from(b, (v) => String.fromCharCode(v)).join(''));

const jpeg = async (c: OffscreenCanvas) => {
  const blob = await shrink(c, MAX_PICTURE_SIDE).convertToBlob({ type: 'image/jpeg', quality: 0.7 });
  return base64(bareJpeg(new Uint8Array(await blob.arrayBuffer())));
};

let d: Detectors;
export const startDetectors = async () => void (d = await loadDetectors('/', SCORES));

async function picture(url: string): Promise<OffscreenCanvas> {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const c = new OffscreenCanvas(bitmap.width, bitmap.height);
  c.getContext('2d', { willReadFrequently: true })!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return c;
}

export async function finds(url: string) {
  const c = await picture(url);
  return { refused: tooDark(lightOf(c)), finds: packed(await lookFor(c, d)) };
}

export type Versions = { shown: string; covered: string | null; faceOnly: string | null; refused?: string; /** what the page tells the server about the covered one */ covers: Cover[]; /** share of the picture hidden, 0..1 */ hidden: { covered: number; faceOnly: number; /** each kind of area alone */ faint: number; person: number; shade: number } };

/**
 * `covered`: what would be sent. `shown`: nothing covered. `faceOnly`: only the faces found, none of the other areas, to
 * tell what hiding faces costs from what hiding everything else costs. Not safe to send, only to compare.
 */
export async function versions(url: string): Promise<Versions> {
  const c = await picture(url);
  const g = c.getContext('2d')!;
  const shown = await jpeg(c);
  try {
    const pic = await faces.take(c);
    const all = pic.areas.map((a) => ({ by: a.by, x: a.x * c.width, y: a.y * c.height, w: a.w * c.width, h: a.h * c.height }));
    const covers = coversOf(pic.areas);
    const covered = base64(pic.approve(pic.url));
    const some = all.filter((a) => a.by === 'face');
    const share = (list: typeof all) => {
      let n = 0;
      for (let i = 0; i < 10_000; i++) if (list.some((a) => reach(a, ((i % 100) + 0.5) * c.width / 100, (Math.floor(i / 100) + 0.5) * c.height / 100) <= 1)) n++;
      return n / 10_000;
    };
    const only = (by: string) => share(all.filter((a) => a.by === by));
    const p = g.getImageData(0, 0, c.width, c.height);
    for (const a of some) paint(p, a);
    g.putImageData(p, 0, 0);
    return { shown, covered, covers, faceOnly: await jpeg(c), hidden: { covered: share(all), faceOnly: share(some), faint: only('faint'), person: only('person'), shade: only('shade') } };
  } catch (err) {
    if (err instanceof CoverError && err.reason === 'too-dark') return { shown, covered: null, faceOnly: null, refused: err.reason, covers: [], hidden: { covered: 0, faceOnly: 0, faint: 0, person: 0, shade: 0 } };
    throw err;
  }
}
