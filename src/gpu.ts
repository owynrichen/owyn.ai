// Which renderer draws him: WebGPU where this browser has it, else (or with `renderer=webgl`) WebGL (docs/architecture/client.md
// "WebGPU port"). The WebGPU code is a chunk of its own, fetched only where it can be used. Whatever goes wrong, before or after he is on
// screen, ends in WebGL.
import { noteError } from './report/diagnostics';
import type { Gpu } from './tsl/renderer';

/** ms for all of it, and for the browser to say whether it has a graphics chip for this: nothing shows until then */
const PATIENCE = 8000, ANSWER = 3000;
/** a broken pipeline complains every frame; one complaint may be nothing */
const MOST_ERRORS = 30;

/** null: use WebGL */
export async function openGpu(load = () => import('./tsl/renderer'), patience = PATIENCE, answer = ANSWER): Promise<Gpu | null> {
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  const slow = (ms: number) => new Promise<never>((_, reject) => timers.push(setTimeout(() => reject(new Error('no answer')), ms)));
  const open = async () => {
    if (!navigator.gpu) throw new Error('not in this browser');
    const code = load(); // most browsers that have it can use it
    code.catch(() => {});
    // a core adapter, not one for "compatibility" (old phones: no multisampling there) or drawn by the CPU
    const adapter = await Promise.race([navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }), slow(answer)]);
    if (!adapter) throw new Error('no adapter');
    if (adapter.info?.isFallbackAdapter) throw new Error('software only');
    return (await code).createGpu();
  };
  try {
    const gpu = await Promise.race([open(), slow(patience)]);
    let errors = 0;
    gpu.onFailure((why, fatal) => {
      if (fatal || ++errors >= MOST_ERRORS) leave(why);
    });
    return gpu;
  } catch (err) {
    console.info('WebGPU:', (err as Error)?.message ?? err, '- using WebGL');
    return null;
  } finally {
    timers.forEach(clearTimeout);
  }
}

let leaving = false;
/** A canvas keeps the kind of its first context, so the page starts again; in the address, so it can't go round in circles. */
function leave(why: string) {
  if (leaving) return;
  leaving = true;
  noteError('graphics', `WebGPU ${why}`);
  const url = new URL(location.href);
  url.searchParams.set('renderer', 'webgl');
  location.replace(url);
}
