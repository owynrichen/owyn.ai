// What keeps two runs of the likeness suite comparable (owyn-9ah.97): one graphics card, one set of landmarks per shape,
// and a share that drops out now and then.

/** Chrome on the graphics card `OWYN_LIKENESS_GPU` names: `low` (default) = the built-in one, `high` = the fast one, `any`
 * = Chrome's choice. A Mac with two cards otherwise draws on either, and they don't give the same pixels. */
export function gpuArgs(which = process.env.OWYN_LIKENESS_GPU ?? 'low'): string[] {
  const pin: Record<string, string[]> = { low: ['--force_low_power_gpu'], high: ['--force_high_performance_gpu'], any: [] };
  if (!pin[which]) throw new Error('OWYN_LIKENESS_GPU is low, high or any');
  return ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal', ...pin[which]] : [])];
}

/** The number to raise when a change of the suite makes older runs incomparable. 2: landmarks from bald clay, robust photo
 * poses, rest-pose framing, photos read with their colour profile (owyn-3ue, owyn-9ah.97, owyn-9ah.99). */
export const SUITE = 2;

type Made = { suite?: number; gpu?: string; renderer?: string; shading?: string };
/** Why two runs can't be compared number by number; empty if they can. */
export function comparable(a: Made, b: Made): string[] {
  const out: string[] = [];
  if ((a.suite ?? 1) !== (b.suite ?? 1)) out.push(`made with different versions of the suite (${a.suite ?? 1} and ${b.suite ?? 1}): run the older one again`);
  if (a.shading !== b.shading) out.push(`different shading (${a.shading} and ${b.shading})`);
  if (a.renderer !== b.renderer || (a.gpu && b.gpu && a.gpu !== b.gpu)) out.push(`drawn by different renderers (${a.gpu ?? a.renderer} and ${b.gpu ?? b.renderer})`);
  return out;
}

const FACING = 0.35;
/** One point per landmark from skin hits [x, y, z, nx, ny, nz]: the first view (front first: turned faces are found less
 * exactly, off by 2 mm around the middle) that sees the skin there squarely enough. Along an outline the ray lands on whatever
 * lies behind it, so points on surfaces turned away are left to the next view, or dropped. */
export function facingPoints(views: Array<{ view: { R: number[][] }; hits: Array<number[] | null> }>): Array<number[] | null> {
  return Array.from({ length: 478 }, (_, k) => {
    for (const { view, hits } of views) {
      const h = hits[k], f = view.R[2]!;
      if (h && -(h[3]! * f[0]! + h[4]! * f[1]! + h[5]! * f[2]!) > FACING) return h.slice(0, 3);
    }
    return null;
  });
}

/** Runs f again after a pause when it fails: the share (SMB) loses single reads and writes. The last error is thrown. */
export function retry<T>(f: () => T, tries = 3, pauseMs = 2000): T {
  for (let i = 1; ; i++) {
    try {
      return f();
    } catch (e) {
      if (i >= tries) throw e;
      console.warn(`failed (${(e as Error).message.split('\n')[0]}), trying again`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pauseMs * i);
    }
  }
}

/** Every point moved by a repeatable random step of about `mm` each way; seed 0 = as it is. */
export function jitter(points: Array<number[] | null>, seed: number, mm = 0.3): Array<number[] | null> {
  if (!seed) return points;
  let s = seed >>> 0;
  const random = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  return points.map((p) => p && p.map((x) => x + (normal() * mm) / 1000));
}
