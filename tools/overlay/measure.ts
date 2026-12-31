// The gap between a face on video and our head, in mm on the head (docs/architecture/lipsync-spec.md 5.3). Both faces are
// MediaPipe landmarks seen by the same camera at the same pose; each is laid back onto the head, so the head's own turning
// drops out, and measured as movement from its own resting face. Pure.

export type Pt = [number, number];
export type Pose = { R: number[][]; t: number[] };
/** pinhole camera of the whole video frame, px */
export type Camera = { fy: number; w: number; h: number };
export type Face = Pt[] | null;

/** where the line of sight through pixel `p` meets the head's plane z (m, head frame): x to his left, y up, in mm */
export function lift(p: Pt, pose: Pose, cam: Camera, z: number): Pt {
  const d = [(p[0] - cam.w / 2) / cam.fy, (p[1] - cam.h / 2) / cam.fy, 1];
  const turn = (v: number[], k: number) => pose.R[0]![k]! * v[0]! + pose.R[1]![k]! * v[1]! + pose.R[2]![k]! * v[2]!;
  const c = [0, 1, 2].map((k) => -turn(pose.t, k));
  const s = (z - c[2]!) / turn(d, 2);
  return [1000 * (c[0]! + s * turn(d, 0)), 1000 * (c[1]! + s * turn(d, 1))];
}

/** a head point (m) in the video frame, px */
export function project(q: number[], pose: Pose, cam: Camera): Pt {
  const v = pose.R.map((r, i) => r[0]! * q[0]! + r[1]! * q[1]! + r[2]! * q[2]! + pose.t[i]!);
  return [(cam.fy * v[0]!) / v[2]! + cam.w / 2, (cam.fy * v[1]!) / v[2]! + cam.h / 2];
}

/** [his left, his right] */
const PAIR = { corner: [291, 61], browIn: [336, 107], browOut: [334, 105], cheek: [280, 50], fold: [423, 203], lidUp: [386, 159], lidLow: [374, 145] } as const;
export const MEASURES = ['cornerOut', 'cornerUp', 'width', 'lipGap', 'upperLip', 'lowerLip', 'chin', 'cheekOut', 'cheekUp', 'foldUp', 'browIn', 'browOut', 'lids', 'cornerSkew'] as const;
export type Measure = (typeof MEASURES)[number];
export type Measures = Record<Measure, number>;
export const MEASURE_NAMES: Record<Measure, string> = {
  cornerOut: 'mouth corners outward', cornerUp: 'mouth corners up', width: 'mouth width', lipGap: 'lip opening', upperLip: 'upper lip up', lowerLip: 'lower lip up', chin: 'chin up',
  cheekOut: 'cheeks outward', cheekUp: 'cheeks up', foldUp: 'smile fold up', browIn: 'inner brows up', browOut: 'outer brows up', lids: 'eye opening', cornerSkew: 'left corner higher than right',
};
/** what speech is judged by; the whole list for expressions */
export const MOUTH: Measure[] = ['cornerOut', 'cornerUp', 'width', 'lipGap', 'upperLip', 'lowerLip', 'chin'];

/** the measured quantities of a lifted face, absolute (mm) */
export function measure(f: Pt[]): Measures {
  const up = ([l, r]: readonly [number, number]) => (f[l]![1] + f[r]![1]) / 2;
  const out = ([l, r]: readonly [number, number]) => (f[l]![0] - f[r]![0]) / 2;
  return {
    cornerOut: out(PAIR.corner), cornerUp: up(PAIR.corner), width: Math.hypot(f[61]![0] - f[291]![0], f[61]![1] - f[291]![1]), lipGap: f[13]![1] - f[14]![1],
    upperLip: f[0]![1], lowerLip: f[17]![1], chin: f[152]![1], cheekOut: out(PAIR.cheek), cheekUp: up(PAIR.cheek), foldUp: up(PAIR.fold),
    browIn: up(PAIR.browIn), browOut: up(PAIR.browOut), lids: up(PAIR.lidUp) - up(PAIR.lidLow), cornerSkew: f[291]![1] - f[61]![1],
  };
}

export const liftAll = (f: Pt[], pose: Pose, cam: Camera, z: number[]): Pt[] => f.map((p, i) => lift(p, pose, cam, z[i] ?? 0));

export const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
export const quantile = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] ?? NaN;
export const median = (a: number[]) => quantile(a, 0.5);

/** movement from rest per frame, null where a face wasn't found */
export const movement = (faces: Array<Measures | null>, rest: Measures): Array<Measures | null> =>
  faces.map((f) => f && (Object.fromEntries(MEASURES.map((k) => [k, f[k] - rest[k]])) as Measures));
export const medianFace = (faces: Measures[]): Measures => Object.fromEntries(MEASURES.map((k) => [k, median(faces.map((f) => f[k]))])) as Measures;

type Shapes = Record<string, number>;
/** what the face does when it does nothing: each blendshape's 20th percentile */
export function restShapes(bs: Array<Shapes | null>): Shapes {
  const seen = bs.filter((b) => b !== null);
  return Object.fromEntries(Object.keys(seen[0] ?? {}).map((k) => [k, quantile(seen.map((b) => b[k]!), 0.2)]));
}
/** the quietest `share` of the frames (gaze and blinks don't count) */
export function restFrames(bs: Array<Shapes | null>, share = 0.12): number[] {
  const rest = restShapes(bs);
  const act = bs.flatMap((b, i) => (b ? [[i, Object.entries(b).reduce((s, [k, v]) => s + (/^eye(Look|Blink)/.test(k) ? 0 : Math.abs(v - rest[k]!)), 0)] as const] : []));
  return act.sort((a, b) => a[1] - b[1]).slice(0, Math.max(1, Math.round(act.length * share))).map(([i]) => i).sort((a, b) => a - b);
}

const r2 = (x: number, d = 2) => (Number.isFinite(x) ? +x.toFixed(d) : null);

/** how alike two curves are: rmse, bias (ours - his), r, how much of his range ours has, and ours' delay (frames) */
export function compare(his: number[], ours: number[], fps = 30) {
  const stat = (a: number[], b: number[]) => {
    const [ma, mb] = [mean(a), mean(b)];
    let ab = 0, aa = 0, bb = 0;
    a.forEach((x, i) => { ab += (x - ma) * (b[i]! - mb); aa += (x - ma) ** 2; bb += (b[i]! - mb) ** 2; });
    return { r: aa && bb ? ab / Math.sqrt(aa * bb) : NaN, aa, bb };
  };
  const s = stat(his, ours);
  let lag = [0, s.r];
  for (let d = -6; d <= 6; d++) {
    const [a, b] = d >= 0 ? [his.slice(0, his.length - d), ours.slice(d)] : [his.slice(-d), ours.slice(0, ours.length + d)];
    const r = stat(a, b).r;
    if (r > lag[1]! + 1e-9) lag = [d, r];
  }
  return {
    rmse: r2(Math.sqrt(mean(his.map((x, i) => (ours[i]! - x) ** 2)))), bias: r2(mean(ours) - mean(his)), r: r2(s.r), 'range, % of his': r2(100 * Math.sqrt(s.bb / (s.aa || NaN)), 0),
    'lag ms': r2((1000 * lag[0]!) / fps, 0),
  };
}

export type Span = { t0: number; t1: number; label: string; phones?: string };
export type Gap = Span & { score: number; top: Array<{ measure: Measure; his: number; ours: number; gap: number }> };

/** each span's mean gap, worst first: every measure counts by his own range of it, so 1 = as far off as he ever moves */
export function rank(his: Array<Measures | null>, ours: Array<Measures | null>, spans: Span[], use: readonly Measure[], fps: number): Gap[] {
  const range = Object.fromEntries(use.map((k) => {
    const v = his.flatMap((m) => (m ? [m[k]] : []));
    return [k, Math.max(1.5, quantile(v, 0.95) - quantile(v, 0.05))];
  }));
  return spans.flatMap((s) => {
    const idx: number[] = [];
    for (let i = Math.max(0, Math.ceil(s.t0 * fps - 1e-6)); i < his.length && i / fps <= s.t1; i++) if (his[i] && ours[i]) idx.push(i);
    if (!idx.length) return [];
    const all = use.map((k) => {
      const [h, o] = [mean(idx.map((i) => his[i]![k])), mean(idx.map((i) => ours[i]![k]))];
      return { measure: k, his: r2(h, 1)!, ours: r2(o, 1)!, gap: r2(o - h, 1)!, part: Math.abs(o - h) / range[k]! };
    }).sort((a, b) => b.part - a.part);
    return [{ ...s, score: r2(Math.sqrt(mean(all.map((x) => x.part ** 2))))!, top: all.slice(0, 3).map(({ part: _, ...x }) => x) }];
  }).sort((a, b) => b.score - a.score);
}

/** mean gap (ours - his) while each phoneme sounds */
export function byPhone(his: Array<Measures | null>, ours: Array<Measures | null>, phones: Array<[string, number, number]>, fps: number) {
  const rows: Record<string, Array<Partial<Measures>>> = {};
  for (const [p, a, b] of phones) {
    if (!/^[A-Z]+\d?$/.test(p)) continue;
    const mid = Math.round(((a + b) / 2) * fps);
    const idx = Array.from({ length: his.length }, (_, i) => i).slice(Math.max(0, Math.min(mid, Math.ceil(a * fps))), Math.max(mid, Math.floor(b * fps)) + 1).filter((i) => his[i] && ours[i]);
    if (idx.length) (rows[p.replace(/\d$/, '')] ??= []).push(Object.fromEntries(MOUTH.map((k) => [k, mean(idx.map((i) => ours[i]![k] - his[i]![k]))])));
  }
  return Object.fromEntries(Object.entries(rows).sort(([a], [b]) => a.localeCompare(b)).map(([p, v]) => [p, { n: v.length, ...Object.fromEntries(MOUTH.map((k) => [k, r2(mean(v.map((x) => x[k]!)), 1)])) }]));
}

/** each expression at its strongest: the fifth of its take where his face is most active */
export function byTake(his: Array<Measures | null>, ours: Array<Measures | null>, bs: Array<Shapes | null>, takes: Array<[string, number, number, string?]>, fps: number) {
  const rest = restShapes(bs);
  return Object.fromEntries(takes.map(([name, a, b]) => {
    const idx = his.flatMap((m, i) => (m && ours[i] && bs[i] && i / fps >= a && i / fps <= b ? [i] : []));
    const act = idx.map((i) => Object.entries(bs[i]!).reduce((s, [k, v]) => s + (/^eye(Look|Blink)/.test(k) ? 0 : (v - rest[k]!) ** 2), 0));
    const top = idx.filter((_, j) => act[j]! >= quantile(act, 0.8));
    const at = (f: Array<Measures | null>) => Object.fromEntries(MEASURES.map((k) => [k, r2(mean(top.map((i) => f[i]![k])), 1)]));
    return [name, { his: at(his), ours: at(ours) }];
  }));
}

/** frames where MediaPipe lost the face for a moment (its nose or eye corners far from where they are the rest of the time) become null */
export function dropMisreads(lifted: Array<Pt[] | null>, limit = 10): Array<Pt[] | null> {
  const still = [168, 6, 1, 33, 263];
  const seen = lifted.filter((f) => f !== null);
  const at = still.map((i) => [0, 1].map((a) => median(seen.map((f) => f[i]![a]!))));
  return lifted.map((f) => (f && still.every((i, k) => Math.hypot(f[i]![0] - at[k]![0]!, f[i]![1] - at[k]![1]!) < limit) ? f : null));
}

/** which frame of a video each of `n` steps shows: phones drop a frame here and there, so it is the one nearest in time */
export function frameMap(t: number[], n: number, fps: number): number[] {
  const src: number[] = [];
  for (let k = 0, i = 0; k < n; k++) {
    while (i < t.length - 1 && Math.abs(t[i + 1]! - k / fps) <= Math.abs(t[i]! - k / fps)) i++;
    src.push(i);
  }
  return src;
}
