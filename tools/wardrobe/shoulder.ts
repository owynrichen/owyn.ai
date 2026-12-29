// Measures of the shoulder and neck line under the gesture sweep (docs/art/body-spec.md, section 18). Face mm.
import type { fit, V } from './fit.ts';
import { poser, sweep } from './pose.ts';

type Fit = Awaited<ReturnType<typeof fit>>;

/** the outline against the sky seen from the front: the highest point over each 6 mm, from the neck out past the shoulder */
function outline(P: V[], cx: number, side: number) {
  const top: number[] = [];
  for (const p of P) {
    const x = (p[0] - cx) * side, i = Math.floor((x - 60) / 8);
    if (i >= 0 && i < 20 && p[2] < 0) top[i] = Math.max(top[i] ?? -1e9, p[1]);
  }
  return Array.from({ length: 20 }, (_, i) => top[i] ?? top[i - 1] ?? 0);
}

export function measure(f: Fit) {
  const at = poser(f), cx = f.boneAt.chest![0];
  const shirt = { name: 'shirt', mesh: { P: f.shirt.P, F: f.shirt.F }, W: f.shirt.W } as never;
  const P0 = f.shirt.P;
  const out: Record<string, { kink: number; dip: number; dent: number; stretch: number; squeeze: number }> = {};
  for (const [name, pose] of Object.entries(sweep())) {
    const P = at(pose)(shirt).P;
    let kink = 0, dip = 0, dent = 0, stretch = 0, squeeze = 0;
    for (const s of [1, -1]) {
      const rest = outline(P0, cx, s), now = outline(P, cx, s);
      for (let i = 1; i + 1 < now.length; i++) {
        // the sharpest bend of the line beyond what it has at rest, mm over 8 mm steps
        kink = Math.max(kink, Math.abs(now[i - 1]! - 2 * now[i]! + now[i + 1]!) - Math.abs(rest[i - 1]! - 2 * rest[i]! + rest[i + 1]!));
      }
      // the deepest hollow between the neck and the shoulder's round: how far the line is under a string pulled over it
      for (let i = 4; i < 14; i++)
        for (let a = 3; a < i; a++) for (let b = i + 1; b < 16; b++) dent = Math.max(dent, now[a]! + ((now[b]! - now[a]!) * (i - a)) / (b - a) - now[i]!);
      // how far the line over the shoulder (to the arm's joint) falls below where it was
      for (let i = 0; i < 12; i++) dip = Math.max(dip, rest[i]! - now[i]!);
    }
    for (const t of f.shirt.F)
      for (let k = 0; k < 3; k++) {
        const a = t[k]!, b = t[(k + 1) % 3]!;
        if (P0[a]![1] < -420) continue;
        const d0 = Math.hypot(P0[a]![0] - P0[b]![0], P0[a]![1] - P0[b]![1], P0[a]![2] - P0[b]![2]);
        if (d0 < 4) continue;
        const d = Math.hypot(P[a]![0] - P[b]![0], P[a]![1] - P[b]![1], P[a]![2] - P[b]![2]);
        stretch = Math.max(stretch, d / d0);
        squeeze = Math.max(squeeze, d0 / Math.max(d, 0.5));
      }
    out[name] = { kink: Math.round(kink), dip: Math.round(dip), dent: Math.round(dent), stretch: +stretch.toFixed(2), squeeze: +squeeze.toFixed(2) };
  }
  return out;
}
