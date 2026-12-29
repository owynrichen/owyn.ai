// What hangs over his hips (docs/art/scene-poses.md). From the belt down it goes with the hips, as the trousers under it do: left
// to the spine it would sink into them with every bend. When he sits, the hems of shirts, jackets and coats are weighted to the
// thigh bones for as long as he is seated, so they lie over the lap and go with the legs instead of standing through them and
// the seat. Pure but for three's buffer attributes. Places are face mm from the eyes, in the body's rest space.
import * as THREE from 'three';

/** face mm: the hip joints' height, how far above it the hem starts to follow and below it follows altogether */
export const HIP = -700, ABOVE = 60, BELOW = -100;
/** across this much at the middle the two thighs share; past this much of an arm's weight a point is sleeve or hand */
const SHARE = 70, ARM = 0.3;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** face mm: the spine lets go of a garment over this stretch, down to the belt's top (tools/wardrobe/legs.ts, WAIST) */
const WAIST = [-470, -560] as const;

/** The weights of a point at height `y` of what is worn over the trousers: at the belt and below, the hips' instead of the `spine`'s. */
export function hemWeights(y: number, own: Array<[number, number]>, hips: number, spine: readonly number[]): Array<[number, number]> {
  const k = smooth(WAIST[0], WAIST[1], y);
  const moved = k * own.reduce((s, [b, w]) => s + (spine.includes(b) ? w : 0), 0);
  if (!moved) return own;
  const all = new Map(own.map(([b, w]) => [b, spine.includes(b) ? w * (1 - k) : w]));
  all.set(hips, (all.get(hips) ?? 0) + moved);
  return most(all);
}

/** the four that count most, making one together */
function most(all: Map<number, number>): Array<[number, number]> {
  const top = [...all].filter(([, w]) => w > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = top.reduce((s, [, w]) => s + w, 0);
  return top.map(([b, w]) => [b, w / sum]);
}

/**
 * The weights of a point at (x, y) sitting down: up to four [bone, weight], `own` being standing ones; `thighs`: the bones
 * of his left and right thigh; `arm`: bones whose points are left alone.
 */
export function seatWeights(x: number, y: number, own: Array<[number, number]>, thighs: [number, number], arm: (bone: number) => boolean): Array<[number, number]> {
  const onArm = own.reduce((s, [b, w]) => s + (arm(b) ? w : 0), 0);
  // (fading out, not cut off: a sleeve's seam must not come apart from the trunk)
  const k = smooth(HIP + ABOVE, HIP + BELOW, y) * (1 - smooth(0, ARM, onArm));
  if (!k) return own;
  const left = smooth(-SHARE, SHARE, x);
  const all = new Map(own.map(([b, w]) => [b, w * (1 - k)]));
  for (const [b, w] of [[thighs[0], k * left], [thighs[1], k * (1 - left)]] as const) all.set(b, (all.get(b) ?? 0) + w);
  return most(all);
}

type Weights = Array<[number, number]>;
/** What is worn under a hem near a point: its weights, and how much the hem goes with it (0..1). */
export type Under = (p: THREE.Vector3) => { own: Weights; k: number } | null;
/** a hem this near the trousers (face mm, at rest) goes just as they do, and from there on ever less */
const LIES = 30, FREE = 60;

/** The trousers for `hangHems`: where their points are (face mm, at rest) and what each goes with. */
export function clothUnder(cloth: Array<{ at: THREE.Vector3; own: Weights }>): Under {
  const cells = new Map<string, typeof cloth>(), cell = (v: number) => Math.floor(v / FREE);
  for (const c of cloth) {
    const k = [c.at.x, c.at.y, c.at.z].map(cell).join();
    (cells.get(k) ?? cells.set(k, []).get(k)!).push(c);
  }
  return (p) => {
    let best: (typeof cloth)[number] | null = null, d = FREE;
    for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1])
      for (const c of cells.get([cell(p.x) + x, cell(p.y) + y, cell(p.z) + z].join()) ?? []) {
        const e = c.at.distanceTo(p);
        if (e < d) [best, d] = [c, e];
      }
    return best && { own: best.own, k: 1 - smooth(LIES, FREE, d) };
  };
}

/** a mesh's weights at one of its points */
export function weightsAt(g: THREE.BufferGeometry, i: number): Weights {
  const index = g.getAttribute('skinIndex'), weight = g.getAttribute('skinWeight');
  return [0, 1, 2, 3].flatMap((k): Weights => (weight.getComponent(i, k) ? [[index.getComponent(i, k), weight.getComponent(i, k)]] : []));
}

/** the bones a hem can go with, as places in the skeleton */
export type HemBones = { hips: number; spine: number[]; thighs: [number, number]; /** whose points are left alone */ arm(bone: number): boolean };

/** Sitting: as the trousers go where it lies on them, else over the thighs. */
function lapWeights(p: THREE.Vector3, hung: Weights, thighs: [number, number], arm: (bone: number) => boolean, under?: Under): Weights {
  const lap = seatWeights(p.x, p.y, hung, thighs, arm), on = under?.(p);
  // (from the belt down, as everything here; what is on an arm is no hem)
  const k = on ? on.k * smooth(WAIST[0], WAIST[1], p.y) * (1 - smooth(0, ARM, hung.reduce((s, [b, w]) => s + (arm(b) ? w : 0), 0))) : 0;
  if (!k) return lap;
  const all = new Map(lap.map(([b, w]) => [b, w * (1 - k)]));
  for (const [b, w] of on!.own) all.set(b, (all.get(b) ?? 0) + w * k);
  return most(all);
}

/** Weights a skinned mesh to hang over his hips, or his lap when he sits. `mm`: where a vertex is, face mm from the eyes, at rest; `under`: the trousers. */
export function hangHems(mesh: THREE.SkinnedMesh, seated: boolean, mm: (i: number) => THREE.Vector3, { hips, spine, thighs, arm }: HemBones, under?: Under) {
  const g = mesh.geometry;
  const built = g.userData.built as { index: THREE.BufferAttribute; weight: THREE.BufferAttribute } | undefined;
  if (built) {
    g.setAttribute('skinIndex', built.index);
    g.setAttribute('skinWeight', built.weight);
    delete g.userData.built;
  }
  const index = g.getAttribute('skinIndex') as THREE.BufferAttribute, weight = g.getAttribute('skinWeight') as THREE.BufferAttribute;
  const n = g.getAttribute('position').count, idx = new Uint16Array(4 * n), wt = new Float32Array(4 * n);
  for (let i = 0; i < n; i++) {
    const p = mm(i), hung = hemWeights(p.y, weightsAt(g, i), hips, spine);
    const out = seated ? lapWeights(p, hung, thighs, arm, under) : hung;
    out.forEach(([b, w], k) => {
      idx[4 * i + k] = b;
      wt[4 * i + k] = w;
    });
  }
  g.userData.built = { index, weight };
  g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(wt, 4));
}
