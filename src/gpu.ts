// Which renderer draws him: WebGL unless `renderer=webgpu` asks for WebGPU and this browser has it (docs/architecture/client.md
// "WebGPU port"). The WebGPU code is a chunk of its own, fetched only then. Whatever goes wrong, before or after he is on
// screen, ends in WebGL.
import { noteError } from './report/diagnostics';
import type { Gpu } from './tsl/renderer';

const PATIENCE = 8000;
/** a broken pipeline complains every frame; one complaint may be nothing */
const MOST_ERRORS = 30;

/** null: use WebGL */
export async function openGpu(load = () => import('./tsl/renderer'), patience = PATIENCE): Promise<Gpu | null> {
  const open = async () => {
    // a core adapter, not one for "compatibility" (old phones: no multisampling there) or drawn by the CPU
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('not in this browser');
    if (adapter.info?.isFallbackAdapter) throw new Error('software only');
    return (await load()).createGpu();
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('no answer')), patience)));
  try {
    const gpu = await Promise.race([open(), slow]);
    let errors = 0;
    gpu.onFailure((why, fatal) => {
      if (fatal || ++errors >= MOST_ERRORS) leave(why);
    });
    return gpu;
  } catch (err) {
    console.info('WebGPU:', (err as Error)?.message ?? err, '- using WebGL');
    return null;
  } finally {
    clearTimeout(timer);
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
