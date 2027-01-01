// ?perf=1: what the page costs on the device it runs on, for checking on a phone (docs/architecture/performance.md):
// frame times of the last ten seconds, draws, the tier and renderer, and a button that copies it all as text.
import type { AvatarStats } from './avatar';

const WINDOW_MS = 10_000;

export type PerfHost = { stats(): AvatarStats; device(): string };

export function perfText(gaps: number[], s: AvatarStats, device: string, startedMs: number): string {
  const sorted = [...gaps].sort((a, b) => a - b), n = sorted.length;
  const mean = n ? sorted.reduce((a, b) => a + b, 0) / n : 0;
  const p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))] ?? 0;
  return [
    `fps ${mean ? Math.round(1000 / mean) : 0}  frame ${mean.toFixed(1)} ms  p95 ${p95.toFixed(1)}  worst ${Math.round(sorted[n - 1] ?? 0)}  over 50 ms: ${sorted.filter((g) => g > 50).length}`,
    `${s.renderer}  ${s.shading}  dpr ${s.pixelRatio}  cloth ${s.cloth}`,
    `calls ${s.drawCalls}  tris ${s.triangles}  head drawn at ${(startedMs / 1000).toFixed(1)} s`,
    device,
  ].join('\n');
}

export function showPerf(host: PerfHost, parent: HTMLElement = document.body) {
  const box = document.createElement('div');
  box.className = 'perf';
  const text = document.createElement('pre');
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy';
  box.append(text, copy);
  parent.append(box);
  const frames: Array<[number, number]> = [];
  let last = performance.now(), written = 0, started = 0;
  copy.addEventListener('click', () => {
    navigator.clipboard?.writeText(text.textContent ?? '').then(
      () => (copy.textContent = 'Copied'),
      () => (copy.textContent = 'Select the text'),
    );
  });
  let id = 0;
  const tick = (now: number) => {
    // a hidden tab draws nothing: its gap is no frame
    if (now - last < 1000) frames.push([now, now - last]);
    last = now;
    while (frames.length && frames[0]![0] < now - WINDOW_MS) frames.shift();
    const s = host.stats();
    if (!started && s.drawCalls > 8) started = now;
    if (now - written > 500) {
      written = now;
      text.textContent = perfText(frames.map((f) => f[1]), s, host.device(), started);
    }
    id = requestAnimationFrame(tick);
  };
  id = requestAnimationFrame(tick);
  return {
    remove() {
      cancelAnimationFrame(id);
      box.remove();
    },
  };
}
