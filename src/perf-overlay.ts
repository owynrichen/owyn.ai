// ?perf=1: what the page costs on the device it runs on, for checking on a phone (docs/architecture/performance.md):
// frame times of the last ten seconds, draws, the renderer, the tier and why it is that one, a button that copies it all as text and one that puts
// the numbers in the "Report a problem" form, for the visitor to read and post.
import type { AvatarStats } from './avatar';

const WINDOW_MS = 10_000;

export type PerfHost = {
  stats(): AvatarStats;
  device(): string;
  /** the report form, where reports are offered */
  report?: { ready(): boolean; open(text: string): void };
};

/** a frame this long is a stutter; the last few are listed with when they were */
const LONG_MS = 100, LONG_SHOWN = 6;
/** characters of a report the history of the tier may take (shared/reports.ts limits it, and the visitor writes too) */
const HISTORY = 800;

/** the first line, then as many of the latest as fit */
function recent(lines: string[], most: number): string[] {
  const [first, ...rest] = lines;
  if (first === undefined) return [];
  let left = most - first.length;
  const kept: string[] = [];
  for (const l of rest.reverse()) {
    if ((left -= l.length + 1) < 0) break;
    kept.unshift(l);
  }
  return [first, ...(kept.length < rest.length ? ['...'] : []), ...kept];
}

/** `device` empty: the numbers alone (a report is public, and says browser, system and screen its own way) */
export function perfText(gaps: number[], s: AvatarStats, device: string, startedMs: number, long: Array<[number, number]> = []): string {
  const sorted = [...gaps].sort((a, b) => a - b), n = sorted.length;
  const mean = n ? sorted.reduce((a, b) => a + b, 0) / n : 0;
  const p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))] ?? 0;
  return [
    `fps ${mean ? Math.round(1000 / mean) : 0}  frame ${mean.toFixed(1)} ms  p95 ${p95.toFixed(1)}  worst ${Math.round(sorted[n - 1] ?? 0)}  over 50 ms: ${sorted.filter((g) => g > 50).length}`,
    `${s.renderer}  ${s.shading}  dpr ${s.pixelRatio}  cloth ${s.cloth}`,
    `calls ${s.drawCalls}  tris ${s.triangles}  head drawn at ${(startedMs / 1000).toFixed(1)} s`,
    ...(long.length ? [`long frames: ${long.map(([at, ms]) => `${Math.round(ms)} ms at ${(at / 1000).toFixed(1)} s`).join(', ')}`] : []),
    'tier:',
    ...recent(s.tiers, HISTORY),
    ...(device ? [device] : []),
  ].join('\n');
}

export function showPerf(host: PerfHost, parent: HTMLElement = document.body) {
  const box = document.createElement('div');
  box.className = 'perf';
  const text = document.createElement('pre');
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy';
  const send = document.createElement('button');
  send.type = 'button';
  send.textContent = 'Send';
  send.hidden = true;
  box.append(text, copy, send);
  parent.append(box);
  const frames: Array<[number, number]> = [];
  const long: Array<[number, number]> = [];
  let last = performance.now(), written = 0, started = 0, away = document.hidden;
  const onHide = () => void (away = true);
  document.addEventListener('visibilitychange', onHide);
  copy.addEventListener('click', () => {
    navigator.clipboard?.writeText(text.textContent ?? '').then(
      () => (copy.textContent = 'Copied'),
      () => (copy.textContent = 'Select the text'),
    );
  });
  const numbers = (device: string) => perfText(frames.map((f) => f[1]), host.stats(), device, started, long);
  send.addEventListener('click', () => host.report?.open(`Performance readout (?perf=1):\n${numbers('')}`));
  let id = 0;
  const tick = (now: number) => {
    // a hidden tab draws nothing: its gap is no frame
    if (!away) {
      frames.push([now, now - last]);
      if (started && now - last > LONG_MS) long.push([now, now - last]);
      if (long.length > LONG_SHOWN) long.shift();
    }
    away = document.hidden;
    last = now;
    while (frames.length && frames[0]![0] < now - WINDOW_MS) frames.shift();
    const s = host.stats();
    if (!started && s.drawCalls > 8) started = now;
    if (now - written > 500) {
      written = now;
      text.textContent = numbers(host.device());
      send.hidden = !host.report?.ready();
    }
    id = requestAnimationFrame(tick);
  };
  id = requestAnimationFrame(tick);
  return {
    remove() {
      cancelAnimationFrame(id);
      document.removeEventListener('visibilitychange', onHide);
      box.remove();
    },
  };
}
