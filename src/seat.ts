// What hangs below his hips when he sits (docs/art/scene-poses.md): the hems of shirts, jackets and coats are weighted to the
// thigh bones for as long as he is seated, so they lie over the lap and go with the legs instead of standing through them and
// the seat. Pure but for three's buffer attributes. Places are face mm from the eyes, in the body's rest space.
import * as THREE from 'three';

/** face mm: the hip joints' height, how far above it the hem starts to follow and below it follows altogether */
export const HIP = -700, ABOVE = 120, BELOW = -40;
/** across this much at the middle the two thighs share; past this much of an arm's weight a point is sleeve or hand */
const SHARE = 70, ARM = 0.3;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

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
  const top = [...all].filter(([, w]) => w > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = top.reduce((s, [, w]) => s + w, 0);
  return top.map(([b, w]) => [b, w / sum]);
}

/**
 * Weights a skinned mesh for sitting (`on`) or puts back what it had. `mm`: where a vertex is, face mm from the eyes, at rest;
 * `arm`: bones whose points are left alone.
 */
export function seatMesh(mesh: THREE.SkinnedMesh, on: boolean, mm: (i: number) => THREE.Vector3, thighs: [number, number], arm: (bone: number) => boolean) {
  const g = mesh.geometry;
  const held = g.userData.standing as { index: THREE.BufferAttribute; weight: THREE.BufferAttribute } | undefined;
  if (held) {
    g.setAttribute('skinIndex', held.index);
    g.setAttribute('skinWeight', held.weight);
    delete g.userData.standing;
  }
  if (!on) return;
  const index = g.getAttribute('skinIndex') as THREE.BufferAttribute, weight = g.getAttribute('skinWeight') as THREE.BufferAttribute;
  const n = g.getAttribute('position').count, idx = new Uint16Array(4 * n), wt = new Float32Array(4 * n);
  for (let i = 0; i < n; i++) {
    const own: Array<[number, number]> = [];
    for (let k = 0; k < 4; k++) {
      const w = weight.getComponent(i, k), b = index.getComponent(i, k);
      if (!w) continue;
      own.push([b, w]);
    }
    const p = mm(i);
    const out = seatWeights(p.x, p.y, own, thighs, arm);
    out.forEach(([b, w], k) => {
      idx[4 * i + k] = b;
      wt[4 * i + k] = w;
    });
  }
  g.userData.standing = { index, weight };
  g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(wt, 4));
}
