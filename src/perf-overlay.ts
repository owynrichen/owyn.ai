// ?perf=1: what the page costs on the device it runs on, for checking on a phone (docs/architecture/performance.md):
// frame times of the last ten seconds, draws, the renderer, the tier and why it is that one, a button that copies it all as text and one that puts
// the numbers in the "Report a problem" form, for the visitor to read and post.
import type { AvatarStats, Picture } from './avatar';
import type { Spans } from './spans';

const WINDOW_MS = 10_000;

export type PerfHost = {
  stats(): AvatarStats;
  /** each picture, its parts timed; null: no more */
  onPicture(fn: ((p: Picture) => void) | null): void;
  device(): string;
  /** the report form, where reports are offered */
  report?: { ready(): boolean; open(text: string): void };
};

/** a picture on screen this long is a stutter; the last few are listed with when they were and what took the time */
const LONG_MS = 100, LONG_SHOWN = 6;
/** characters of a report the history of the tier may take (shared/reports.ts limits it, and the visitor writes too) */
const HISTORY = 550;

/** a picture drawn: when, ms since the one before, ms of work on the processor and its parts */
export type Shown = { at: number; gap: number; ms: number; spans: Spans };
export type Long = { at: number; gap: number; why: string };

const quantile = (a: number[], q: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))] ?? 0;
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

/** How even the pictures were, and what took the processor's time. */
export function pacingText(shown: Shown[], pace: AvatarStats['pace']): string[] {
  if (!shown.length) return [];
  const up = shown.map((f) => Math.max(1, Math.round(f.gap / pace.refresh))), share = (n: number) => `${Math.round((100 * n) / up.length)}%`;
  const counts = [1, 2, 3, 4].map((n) => share(up.filter((u) => (n === 4 ? u >= 4 : u === n)).length));
  const uneven = share(up.filter((u, i) => i > 0 && u !== up[i - 1]).length);
  const jitter = mean(shown.slice(1).map((f, i) => Math.abs(f.gap - shown[i]!.gap)));
  const ms = shown.map((f) => f.ms), parts = [...new Set(shown.flatMap((f) => Object.keys(f.spans)))];
  const cost = parts.map((k) => ({ k, mean: mean(shown.map((f) => f.spans[k] ?? 0)), most: Math.max(...shown.map((f) => f.spans[k] ?? 0)) })).sort((a, b) => b.most - a.most);
  return [
    `pace: display ${Math.round(1000 / pace.refresh)} Hz, 1 in ${pace.every}${pace.free ? ` (alone ${pace.free.toFixed(1)} ms)` : ''}  gpu done ${pace.work.toFixed(0)} ms  held ${pace.held}`,
    `up for 1/2/3/4+ refreshes: ${counts.join(' ')}  uneven ${uneven}  jitter ${jitter.toFixed(1)} ms`,
    `cpu ${mean(ms).toFixed(1)} ms  p95 ${quantile(ms, 0.95).toFixed(0)}  worst ${Math.max(...ms).toFixed(0)}; mean/worst: ${cost.map((c) => `${c.k} ${c.mean.toFixed(1)}/${c.most.toFixed(0)}`).join(', ')}`,
  ];
}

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
export function perfText(shown: Shown[], s: AvatarStats, device: string, startedMs: number, long: Long[] = []): string {
  const gaps = shown.map((f) => f.gap), each = mean(gaps);
  return [
    `fps ${each ? Math.round(1000 / each) : 0}  frame ${each.toFixed(1)} ms  p95 ${quantile(gaps, 0.95).toFixed(1)}  worst ${Math.round(Math.max(0, ...gaps))}  over 50 ms: ${gaps.filter((g) => g > 50).length}`,
    ...pacingText(shown, s.pace),
    `${s.renderer}  ${s.shading}  dpr ${s.pixelRatio}  cloth ${s.cloth}`,
    `calls ${s.drawCalls}  tris ${s.triangles}  head drawn at ${(startedMs / 1000).toFixed(1)} s`,
    ...(long.length ? [`long frames: ${long.map((l) => `${Math.round(l.gap)} ms at ${(l.at / 1000).toFixed(1)} s (${l.why})`).join(', ')}`] : []),
    'tier:',
    ...recent(s.tiers, HISTORY),
    ...(device ? [device] : []),
  ].join('\n');
}

/** what held the picture: the parts of the frames since the last one drawn, or what the page did outside them */
function blame(parts: Spans, gap: number, refresh: number): string {
  const inside = Object.values(parts).reduce((a, b) => a + b, 0), outside = gap - inside - refresh;
  const [k, ms] = Object.entries(parts).reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0]);
  return ms > outside ? `${k} ${Math.round(ms)}` : `between frames ${Math.round(outside)}`;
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
  const shown: Shown[] = [], long: Long[] = [];
  let last = performance.now(), written = 0, started = 0, away = document.hidden;
  let since: Spans = {}; // the parts of the frames since the last picture
  const onHide = () => void (away = true);
  document.addEventListener('visibilitychange', onHide);
  copy.addEventListener('click', () => {
    navigator.clipboard?.writeText(text.textContent ?? '').then(
      () => (copy.textContent = 'Copied'),
      () => (copy.textContent = 'Select the text'),
    );
  });
  const numbers = (device: string) => perfText(shown, host.stats(), device, started, long);
  send.addEventListener('click', () => host.report?.open(`Performance readout (?perf=1):\n${numbers('')}`));
  host.onPicture((p) => {
    const now = p.at;
    if (p.drawn) {
      const gap = now - last;
      // a hidden tab draws nothing: its gap is no frame
      if (!away) {
        shown.push({ at: now, gap, ms: p.ms, spans: p.spans });
        if (started && gap > LONG_MS) long.push({ at: now, gap, why: blame(since, gap, host.stats().pace.refresh) });
        if (long.length > LONG_SHOWN) long.shift();
      }
      away = document.hidden;
      last = now;
      since = {};
    }
    for (const [k, ms] of Object.entries(p.spans)) since[k] = (since[k] ?? 0) + ms;
    while (shown.length && shown[0]!.at < now - WINDOW_MS) shown.shift();
    if (!started && host.stats().drawCalls > 8) started = now;
    if (now - written > 500) {
      written = now;
      text.textContent = numbers(host.device());
      send.hidden = !host.report?.ready();
    }
  });
  return {
    remove() {
      host.onPicture(null);
      document.removeEventListener('visibilitychange', onHide);
      box.remove();
    },
  };
}
