// Fits the built-in face-pull presets (src/pullpresets.json) for a head, offline, geometry only:
//   npx tsx tools/lipsync/pullfit.ts <head-owyn-b10.glb> <head-owyn-b9.glb> [--write]
// "Video match": the pulls on the smile and upper lip that bring the mouth corners, at the peak of each smile recipe
// (src/expressions.json), where they are in Owyn's video; "b9 default" (on b10): the pulls that bring b10's changed keys
// back to b9's. The corner's movement is read off the head's own geometry and turned into what MediaPipe reads on a clay
// render (the numbers in docs/architecture/lipsync-spec.md 1.5) by a straight-line fit through the two heads there.
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { EXPRESSIONS_LIBRARY } from '../../src/expressions.ts';
import { HeadPulls, LIMITS, NO_PULL, remap, type Pull, type Pulls } from '../../src/facepulls.ts';
import { faceRig, smileOf } from '../../src/facerig.ts';
import { loadMeshes } from './geom.ts';

export const TARGET = 'src/pullpresets.json';
/** mouth corner out / up (mm) as smile.py reads Owyn's video, and b9 and b10's clay renders (lipsync-spec 1.5) */
export const SMILES = ['warm', 'polite', 'amused', 'grin', 'proud'] as const;
type Smile = (typeof SMILES)[number];
export const READ: Record<'video' | 'b9' | 'b10', Record<Smile, [number, number]>> = {
  video: { warm: [5.7, 10.2], polite: [3.4, 6.9], amused: [8.5, 11.3], grin: [8.1, 8.8], proud: [8.7, 10.8] },
  b9: { warm: [5.6, 7.1], polite: [2.5, 4.2], amused: [6.2, 8.5], grin: [5.7, 8.2], proud: [6.6, 8] },
  b10: { warm: [4.7, 3.7], polite: [2.7, 2.8], amused: [3.5, 2.4], grin: [1.5, 1.4], proud: [3.8, 2.6] },
};
/** the keys video match moves (Left and Right alike) and the values it may change (the upper lip keeps its direction, or open smiles shut) */
const FIT: Record<string, Array<keyof Pull>> = { mouthSmile: ['up', 'out', 'turn', 'strength', 'reach'], mouthUpperUp: ['out', 'strength', 'reach'] };
/** to go back to another head's keys: every value of the keys his pulls touched */
const BACK: Record<string, Array<keyof Pull>> = { mouthSmile: FIT.mouthSmile!, mouthUpperUp: ['up', 'out', 'turn', 'strength', 'reach'], mouthPress: ['turn'] };
const STEPS: Record<keyof Pull, number> = { up: 3, out: 4, turn: 16, strength: 0.3, reach: 0.3 };
const SIDES = ['Left', 'Right'] as const;

/** Coordinate descent with halving steps over `params` of `groups`, from `start`. */
export function descend(groups: Record<string, Array<keyof Pull>>, start: Pulls, cost: (p: Pulls) => number, halvings = 6): Pulls {
  let best = structuredClone(start);
  let at = cost(best);
  const steps = { ...STEPS };
  for (let h = 0; h < halvings; h++) {
    for (let again = true; again; ) {
      again = false;
      for (const [g, fields] of Object.entries(groups)) {
        for (const f of fields) {
          for (const dir of [1, -1]) {
            const e = { ...NO_PULL, ...best[`${g}Left`] };
            const v = Math.min(LIMITS[f][1], Math.max(LIMITS[f][0], +(e[f] + dir * steps[f]).toFixed(2)));
            if (v === e[f]) continue;
            const next = { ...best };
            for (const s of SIDES) next[g + s] = { ...best[g + s], [f]: v };
            const c = cost(next);
            if (c < at - 1e-6) [best, at, again] = [next, c, true];
          }
        }
      }
    }
    for (const k of Object.keys(steps) as Array<keyof Pull>) steps[k] /= 2;
  }
  // values still at their default are left out
  for (const [k, e] of Object.entries(best)) {
    for (const f of Object.keys(e) as Array<keyof Pull>) if (e[f] === NO_PULL[f]) delete e[f];
    if (!Object.keys(e).length) delete best[k];
  }
  return best;
}

/** y = a x + b through the points (least squares) */
export function line(x: number[], y: number[]): [number, number] {
  const mx = x.reduce((a, b) => a + b, 0) / x.length, my = y.reduce((a, b) => a + b, 0) / y.length;
  const xx = x.reduce((a, v) => a + (v - mx) ** 2, 0);
  const a = xx ? x.reduce((s, v, i) => s + (v - mx) * (y[i]! - my), 0) / xx : 1;
  return [a, my - a * mx];
}

export async function load(file: string) {
  const meshes = await loadMeshes(file);
  let root: THREE.Object3D = meshes.get('head')!;
  while (root.parent) root = root.parent;
  return HeadPulls.of(root)!;
}

/** the key's deltas under a pull, on the welded head */
const changed = (h: HeadPulls, key: string, pulls: Pulls) => {
  const e = { ...NO_PULL, ...pulls[key] }, d = h.delta(key)!;
  return Object.keys(pulls[key] ?? {}).length ? remap(key, h.face, d, h.handle(key)!, e).d : d;
};

/** per smile: mouth corners out and up (mm), mean of both sides, from the head's geometry */
export function cornersOf(h: HeadPulls) {
  const { p } = h.face;
  const lip = h.delta('lipClosed') ?? h.delta('mouthPucker')!;
  const moves = Array.from({ length: p.length / 3 }, (_, i) => i).filter((i) => Math.hypot(lip[3 * i]!, lip[3 * i + 1]!, lip[3 * i + 2]!) > 0.2);
  const corner = [1, -1].map((s) => {
    const far = Math.max(...moves.map((i) => s * p[3 * i]!));
    return moves.filter((i) => far - s * p[3 * i]! <= 2);
  });
  const keys = [...new Set(EXPRESSIONS_LIBRARY.flatMap((e) => Object.keys(e.weights)).concat('cheekSquintLeft', 'cheekSquintRight'))];
  const recipes = SMILES.map((id) => {
    const w = { ...EXPRESSIONS_LIBRARY.find((e) => e.id === id)!.weights };
    faceRig(w, smileOf(w), true);
    return Object.entries(w).filter(([k]) => keys.includes(k) && h.delta(k));
  });
  const cache = new Map<string, Float32Array>();
  return (pulls: Pulls) => SMILES.map((_, n) => {
    let out = 0, up = 0;
    for (const [key, w] of recipes[n]!) {
      const id = `${key}${JSON.stringify(pulls[key] ?? {})}`;
      const d = cache.get(id) ?? changed(h, key, pulls);
      cache.set(id, d);
      corner.forEach((c, side) => {
        const s = side ? -1 : 1;
        for (const i of c) {
          out += (w * s * d[3 * i]!) / c.length / 2;
          up += (w * d[3 * i + 1]!) / c.length / 2;
        }
      });
    }
    return [out, up] as [number, number];
  });
}

/** geometry -> what MediaPipe reads, per axis, from b9 and b10 */
export function calibrate(geom: Record<'b9' | 'b10', Array<[number, number]>>) {
  return [0, 1].map((axis) => line(
    [...geom.b9, ...geom.b10].map((c) => c[axis]!),
    [...SMILES.map((k) => READ.b9[k][axis]!), ...SMILES.map((k) => READ.b10[k][axis]!)],
  )) as [[number, number], [number, number]];
}
export const readAs = (cal: [[number, number], [number, number]], c: Array<[number, number]>) => c.map(([o, u]) => [cal[0][0] * o + cal[0][1], cal[1][0] * u + cal[1][1]] as [number, number]);

/** pulls on `h` that read as his video; small ones preferred */
export function matchVideo(h: HeadPulls, cal: [[number, number], [number, number]], start: Pulls = {}): Pulls {
  const corners = cornersOf(h);
  return descend(FIT, start, (p) => {
    const got = readAs(cal, corners(p));
    const miss = SMILES.reduce((s, k, i) => s + (got[i]![0] - READ.video[k][0]) ** 2 + (got[i]![1] - READ.video[k][1]) ** 2, 0);
    // a pull that barely helps isn't taken
    const size = Object.values(p).reduce((s, e) => s + ((e.up ?? 0) / 10) ** 2 + ((e.out ?? 0) / 14) ** 2 + ((e.turn ?? 0) / 90) ** 2 + ((e.strength ?? 1) - 1) ** 2 + ((e.reach ?? 1) - 1) ** 2, 0);
    return miss + size;
  });
}

/** pulls on `from` that bring the changed keys back to `to`'s (matched by place), and what is left over (mm rms) */
export function matchHead(from: HeadPulls, to: HeadPulls): { pulls: Pulls; rms: Record<string, number> } {
  const a = from.face.p, b = to.face.p;
  const index = new Map<string, number>();
  const at = (p: Float32Array, i: number) => `${p[3 * i]!.toFixed(1)},${p[3 * i + 1]!.toFixed(1)},${p[3 * i + 2]!.toFixed(1)}`;
  for (let i = 0; i < b.length / 3; i++) index.set(at(b, i), i);
  const match = Array.from({ length: a.length / 3 }, (_, i) => index.get(at(a, i)) ?? -1);
  const miss = (key: string, d: Float32Array) => {
    const want = to.delta(key)!;
    let s = 0, n = 0;
    match.forEach((j, i) => {
      if (j < 0) return;
      const e = (d[3 * i]! - want[3 * j]!) ** 2 + (d[3 * i + 1]! - want[3 * j + 1]!) ** 2 + (d[3 * i + 2]! - want[3 * j + 2]!) ** 2;
      const moved = Math.hypot(want[3 * j]!, want[3 * j + 1]!, want[3 * j + 2]!);
      if (moved > 0.2 || e > 0.04) (s += e), n++;
    });
    return n ? s / n : 0;
  };
  let pulls: Pulls = {};
  const rms: Record<string, number> = {};
  for (const [g, fields] of Object.entries(BACK)) {
    if (!from.handle(`${g}Left`) || !to.delta(`${g}Left`)) continue;
    pulls = descend({ [g]: fields }, pulls, (p) => miss(`${g}Left`, changed(from, `${g}Left`, p)) + miss(`${g}Right`, changed(from, `${g}Right`, p)), 6);
    rms[g] = +Math.sqrt((miss(`${g}Left`, changed(from, `${g}Left`, pulls)) + miss(`${g}Right`, changed(from, `${g}Right`, pulls))) / 2).toFixed(2);
  }
  return { pulls, rms };
}

if (process.argv[1]?.endsWith('pullfit.ts')) {
  const [f10, f9] = process.argv.slice(2, 4) as [string, string];
  const b10 = await load(f10), b9 = await load(f9);
  const geom = { b9: cornersOf(b9)({}), b10: cornersOf(b10)({}) };
  const cal = calibrate(geom);
  console.log(`MediaPipe reads out = ${cal[0][0].toFixed(2)} x + ${cal[0][1].toFixed(2)}, up = ${cal[1][0].toFixed(2)} x + ${cal[1][1].toFixed(2)}`);
  const table = (name: string, c: Array<[number, number]>) => console.log(`${name}: ${SMILES.map((k, i) => `${k} ${c[i]![0].toFixed(1)}/${c[i]![1].toFixed(1)}`).join(', ')}`);
  const back = matchHead(b10, b9);
  const video = matchVideo(b10, cal);
  const video9 = matchVideo(b9, cal);
  table('video', SMILES.map((k) => READ.video[k]));
  table('b10 now', readAs(cal, geom.b10));
  table('b10 video match', readAs(cal, cornersOf(b10)(video)));
  table('b9 video match', readAs(cal, cornersOf(b9)(video9)));
  console.log(`b10 -> b9, rms mm left over: ${JSON.stringify(back.rms)}`);
  console.log(JSON.stringify({ video, video9, back: back.pulls }));
  if (process.argv.includes('--write')) {
    const old = JSON.parse(readFileSync(TARGET, 'utf8')) as Record<string, Record<string, Pulls>>;
    old['head-owyn-b10'] = { ...old['head-owyn-b10'], video, b9: back.pulls };
    old['head-owyn-b9'] = { ...old['head-owyn-b9'], video: video9 };
    writeFileSync(TARGET, JSON.stringify(old, null, 1) + '\n');
  }
}
