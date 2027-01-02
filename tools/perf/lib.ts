// The numbers of `npm run perf` (scripts/check-perf.ts): frame gaps into statistics, CPU samples into the part of the
// page they came from, and the budgets of docs/architecture/performance.md.
import budgets from './budgets.json' with { type: 'json' };

export type Frames = { frames: number; mean: number; p95: number; p99: number; over33: number; over50: number };

/** gaps between frames, ms */
export function frameStats(gaps: number[]): Frames {
  const sorted = [...gaps].sort((a, b) => a - b), n = sorted.length;
  const at = (q: number) => sorted[Math.min(n - 1, Math.floor(n * q))] ?? 0;
  return {
    frames: n,
    mean: n ? sorted.reduce((a, b) => a + b, 0) / n : 0,
    p95: at(0.95),
    p99: at(0.99),
    over33: sorted.filter((g) => g > 33.4).length,
    over50: sorted.filter((g) => g > 50).length,
  };
}

/** which part of the page a source file belongs to; null = not the page's own code */
const PARTS: Array<[RegExp, string]> = [
  [/\/src\/(strands|hair|longhair|brows|beard|hairclip|hairlook)\.ts|\/src\/wind\.ts/, 'hair and strands'],
  [/\/src\/(cloth|seat)\.ts/, 'cloth'],
  [/\/src\/(lipsync|mouth|player|prosody|facerig|lipline|lipprofile|phonemeshapes|owyn\w*)\.ts/, 'lip-sync and face'],
  [/\/src\/(arms|legs|torso|body|gesture|motion|pose|clips|life|gaze|expressions|sway|eyes|rig)\.ts/, 'animation'],
  [/\/src\/(styles\/|style-control)/, 'styles'],
  [/\/src\/(props|dog|honk|regalia|scenedebug\/)/, 'room'],
  [/\/src\/(tsl\/|avatar\.ts|skin\.ts|lighting\.ts|layers\.ts|lod\.ts|wear\.ts)/, 'rendering (ours)'],
  [/\/src\//, 'rest of the page'],
];
export const partOf = (url: string) => PARTS.find(([re]) => re.test(url))?.[1] ?? null;

export type Profile = { nodes: Array<{ id: number; callFrame: { url: string; functionName: string }; children?: number[] }>; samples?: number[]; timeDeltas?: number[] };

/**
 * Self time of each sample, given to the nearest caller (itself included) that is one of the page's own files, so that
 * what three.js does for the cloth counts as cloth; what has none is the renderer's (three) or the browser's.
 * ms per part, idle left out.
 */
export function cpuParts(profile: Profile): Record<string, number> {
  const parent = new Map<number, number>(), byId = new Map(profile.nodes.map((n) => [n.id, n]));
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const of = (id: number): string => {
    const own = byId.get(id)!;
    if (own.callFrame.functionName === '(idle)' || own.callFrame.functionName === '(program)') return '';
    if (own.callFrame.functionName === '(garbage collector)') return 'garbage collection';
    let three = false;
    for (let n: typeof own | undefined = own; n; n = byId.get(parent.get(n.id) ?? -1)) {
      const part = partOf(n.callFrame.url);
      // avatar.ts drives everything: what is only under it is the renderer's or its own
      if (part) return part === 'rendering (ours)' && three ? 'renderer (three.js)' : part;
      three ||= /three/.test(n.callFrame.url);
    }
    return three ? 'renderer (three.js)' : 'other';
  };
  const out: Record<string, number> = {};
  profile.samples?.forEach((id, i) => {
    const part = of(id);
    if (part) out[part] = (out[part] ?? 0) + (profile.timeDeltas?.[i] ?? 0) / 1000;
  });
  return out;
}

export type Tier = 'low' | 'mid' | 'high';
export type Measured = { tier: Tier; p95?: number; cpu?: number; drawCalls?: number; triangles?: number; gpuMB?: number; heapMB?: number; loadMB?: number; shownMs?: number };

/** the budgets of a tier that a measured case is over */
export function overBudget(m: Measured): string[] {
  const b: Record<string, number> = budgets[m.tier];
  return Object.entries(b).flatMap(([k, most]) => {
    const got = m[k as keyof Measured] as number | undefined;
    return got !== undefined && got > most ? [`${k} ${Math.round(got * 10) / 10} > ${most}`] : [];
  });
}

export const table = (head: string[], rows: Array<Array<string | number>>) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');

/** one picture drawn: when its work began and ended on the processor, when the graphics chip was done, and the time it shows him at; ms */
export type Drawn = { /** the browser's time for the frame, on a refresh */ at: number; start: number; end: number; done: number; clock: number };

/**
 * How evenly pictures come and he moves, on a 60 Hz and a 120 Hz screen. A picture is taken to show from the first refresh after the
 * graphics chip is done with it. `off`: how far his movement between two pictures is from the time the first was up, ms.
 */
export function paceStats(drawn: Drawn[], calls: number[] = []) {
  const gaps = (a: number[]) => a.slice(1).map((v, i) => v - a[i]!);
  const at = (a: number[], q: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))] ?? 0;
  const spread = (a: number[]) => [0.05, 0.5, 0.95].map((q) => +at(a, q).toFixed(1));
  const sd = (a: number[]) => {
    const m = a.reduce((x, y) => x + y, 0) / a.length;
    return +Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length).toFixed(2);
  };
  const moved = gaps(drawn.map((d) => d.clock));
  const on = (hz: number) => {
    // refreshes are where most of the browser's calls are
    const p = 1000 / hz, turn = drawn.map((d) => (2 * Math.PI * d.at) / p), sum = (f: (a: number) => number) => turn.reduce((a, t) => a + f(t), 0);
    const phase = (Math.atan2(sum(Math.sin), sum(Math.cos)) * p) / (2 * Math.PI), up = gaps(drawn.map((d) => Math.ceil((d.done - phase) / p))), counts: Record<number, number> = {};
    for (const n of up) counts[n] = (counts[n] ?? 0) + 1;
    return {
      refreshes: Object.fromEntries(Object.entries(counts).map(([n, c]) => [n, `${Math.round((100 * c) / up.length)}%`])),
      uneven: `${Math.round((100 * up.filter((n, i) => i > 0 && n !== up[i - 1]).length) / up.length)}%`,
      off: sd(moved.map((m, i) => m - up[i]! * p)),
    };
  };
  const g = gaps(drawn.map((d) => d.start));
  return { fps: +(1000 / (g.reduce((a, b) => a + b, 0) / g.length)).toFixed(1), calls: spread(gaps(calls)), gaps: spread(g), gapSd: sd(g), cpu: spread(drawn.map((d) => d.end - d.start)), work: spread(drawn.map((d) => d.done - d.start)), moved: spread(moved), movedSd: sd(moved), at60: on(60), at120: on(120) };
}
