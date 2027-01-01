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
