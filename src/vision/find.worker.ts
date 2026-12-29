// Does part of the searches for cover.worker.ts, which starts it, so a picture takes less time on a device with several
// cores. The same rules: no network after loading, the picture is dropped with the last search, any error is 'failed'.
import { guardNetwork } from '../camera/worker-net';
import type { Found } from './boxes';
import { loadDetectors, type Detectors } from './detectors';
import { SCORES, searcher, type Job } from './find';
import { selfTest } from './selftest';

export type FindIn =
  | { type: 'init'; base: string }
  /** the whole picture, as pixels: an exact copy */
  | { type: 'picture'; pixels: ImageData }
  | { type: 'job'; id: number; job: Job }
  | { type: 'drop' };
export type FindOut = { type: 'ready' } | { type: 'found'; id: number; found: Found[] } | { type: 'failed'; message: string };

const scope = self as unknown as { postMessage(m: FindOut): void; onmessage: ((e: MessageEvent<FindIn>) => void) | null };
const shutNetwork = guardNetwork('find worker');
let detectors: Detectors | null = null;
let search: ReturnType<typeof searcher> | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function handle(m: FindIn) {
  if (m.type === 'init') {
    const d = await loadDetectors(m.base, SCORES);
    await selfTest(d, m.base);
    shutNetwork();
    detectors = d;
    return scope.postMessage({ type: 'ready' });
  }
  if (m.type === 'drop') {
    search = null;
    return;
  }
  if (m.type === 'picture') {
    if (!detectors) throw new Error('not ready');
    const c = new OffscreenCanvas(m.pixels.width, m.pixels.height);
    c.getContext('2d', { willReadFrequently: true })!.putImageData(m.pixels, 0, 0);
    search = searcher(c, detectors);
    return;
  }
  if (!search) throw new Error('no picture');
  scope.postMessage({ type: 'found', id: m.id, found: await search(m.job) });
}

scope.onmessage = (e) => {
  queue = queue.then(() => handle(e.data)).catch((err) => {
    search = null;
    scope.postMessage({ type: 'failed', message: String((err as Error)?.message ?? err) });
  });
};
