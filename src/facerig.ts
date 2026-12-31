// The upper face as a rig: what the muscles do together. Runs on the summed morph weights each frame, after the mouth
// (src/mouth.ts) and before they are applied. Correctives and their meaning: tools/blender/face_keys.py.
import * as THREE from 'three';

/** a real smile reaches the eyes: the cheeks lift with the corners by at least this much */
const SMILE_CHEEK = 0.6;
/** mm the lower lid rises at weight 1 of each key, and the upper lid travels in a blink (face_keys.py; heads are alike) */
const LOWER_LID = { eyeSquint: 2.6, cheekSquint: 1.5, mouthSmile: 0.7, corrSmileSquint: -1.6 };
const BLINK_MM = 10.3;
/** the jaw at which his open smile was measured (tools/blender/expr_keys.py): the corrective is whole from there on */
const SMILE_JAW = 0.17;
/** a smile this faint doesn't lift the mouth (src/life.ts smiles 0.1 while speaking) */
const SMILE_FAINT = 0.15;
/** the lip-sync's own lip keys (src/lipsync.ts) */
const SPEECH_LIPS = ['lipSpread', 'lipUpperUp', 'lipLowerDown', 'lipFlare', 'lipTuck', 'lipDrop'];

const at = (w: Record<string, number>, k: string) => Math.max(0, Math.min(1, w[k] ?? 0));

/** The smile the face is making, without the lips' share: speech takes the corners away for a moment, not the cheeks. */
export type Smile = { Left: number; Right: number };
export const smileOf = (...layers: Array<Record<string, number>>): Smile => {
  const sum = (k: string) => Math.min(1, layers.reduce((a, w) => a + (w[k] ?? 0), 0));
  return { Left: sum('mouthSmileLeft'), Right: sum('mouthSmileRight') };
};

/** Adds what goes together to `w`, in place. `rigged`: the head has the correctives (head-owyn-b7 and later). */
export function faceRig(w: Record<string, number>, smile: Smile, rigged: boolean) {
  for (const side of ['Left', 'Right'] as const) {
    const cheek = Math.max(at(w, `cheekSquint${side}`), SMILE_CHEEK * smile[side]);
    if (cheek > 0) w[`cheekSquint${side}`] = cheek;
    if (!rigged) continue;
    const corr = cheek * at(w, `eyeSquint${side}`);
    if (corr > 0) w[`corrSmileSquint${side}`] = corr;
    // an open smile keeps its corners up; closed and rounded sounds have the lips to themselves (heads before b16 lack the key)
    const lips = Math.max(at(w, 'lipClosed'), at(w, 'lipRound'), at(w, 'mouthPucker'));
    const open = at(w, `mouthSmile${side}`) * Math.min(1, at(w, 'jawOpen') / SMILE_JAW) * (1 - lips);
    if (open > 0) w[`corrSmileJaw${side}`] = open;
    // with the lips shut it lifts the whole mouth (b17). Not the faint smile of a talking face, and not while a sound shapes the lips
    const parted = Math.min(1, at(w, 'jawOpen') / SMILE_JAW + 2 * Math.max(at(w, `mouthUpperUp${side}`), at(w, `mouthLowerDown${side}`)));
    const sound = Math.max(lips, ...SPEECH_LIPS.map((k) => at(w, k)));
    const shut = Math.max(0, (at(w, `mouthSmile${side}`) - SMILE_FAINT) / (1 - SMILE_FAINT)) * (1 - parted) * (1 - sound);
    if (shut > 0) w[`corrSmileShut${side}`] = shut;
    // the upper lid stops where the raised lower lid is
    const blink = at(w, `eyeBlink${side}`);
    if (!blink) continue;
    let up = 0;
    for (const [k, mm] of Object.entries(LOWER_LID)) up += mm * at(w, k + side);
    w[`eyeBlink${side}`] = Math.min(blink, 1 - up / BLINK_MM);
  }
  const worry = rigged ? at(w, 'browInnerUp') * ((at(w, 'browDownLeft') + at(w, 'browDownRight')) / 2) : 0;
  if (worry > 0) w.corrWorry = worry;
}

/** keys of tools/blender/face_keys.py, expr_keys.py and grin_keys.py: the ones whose shape has to show in the shading */
export const FACE_KEYS = ['browInnerUp', 'corrWorry', 'cheekPuff', 'mouthShrugLower', 'lipBite', 'lipRollUpper', 'lipRollLower', 'lipCurlUpper', 'lipCurlLower',
  ...['browDown', 'browOuterUp', 'eyeSquint', 'eyeWide', 'cheekSquint', 'mouthSmile', 'noseSneer', 'corrSmileSquint', 'noseFlare', 'cheekSuck', 'mouthSmirk', 'corrSmileJaw', 'corrSmileShut'].flatMap((k) => [`${k}Left`, `${k}Right`])];

/**
 * Normals for the face keys. The GLB has none (morph targets carry positions only), so a raised cheek or a furrowed brow
 * moved but kept its resting light. Deltas from the mesh at weight 1, welded across UV seams; the other keys get zeros
 * (three.js wants one per target), so the mouth looks as before. Heads without the correctives are left alone.
 * `only`: do these keys again, after their shape changed (src/facepulls.ts).
 */
export function addFaceNormals(head: THREE.Mesh, only?: string[]): boolean {
  const g = head.geometry;
  const pos = g.getAttribute('position'), rest = g.getAttribute('normal'), idx = g.index;
  const targets = g.morphAttributes.position;
  const dict = head.morphTargetDictionary;
  if (!targets || !dict || !idx || !rest || !!g.morphAttributes.normal !== !!only || !('corrWorry' in dict)) return false;
  const n = pos.count;
  const seen = new Map<string, number>();
  const root = Int32Array.from({ length: n }, (_, i) => {
    const k = `${pos.getX(i)},${pos.getY(i)},${pos.getZ(i)}`;
    return seen.get(k) ?? (seen.set(k, i), i);
  });
  const tris = Int32Array.from({ length: idx.count }, (_, i) => root[idx.getX(i)]!);
  const base = Float32Array.from({ length: 3 * n }, (_, i) => pos.getComponent(Math.floor(i / 3), i % 3));
  /** the area normal of the triangles `on`, added to their corners in `out` */
  const add = (p: Float32Array, on: ArrayLike<number>, sign: number, out: Float32Array) => {
    for (let q = 0; q < on.length; q++) {
      const t = 3 * on[q]!;
      const a = 3 * tris[t]!, b = 3 * tris[t + 1]!, c = 3 * tris[t + 2]!;
      const [ux, uy, uz] = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!];
      const [vx, vy, vz] = [p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!];
      const [x, y, z] = [sign * (uy * vz - uz * vy), sign * (uz * vx - ux * vz), sign * (ux * vy - uy * vx)];
      for (const i of [a, b, c]) {
        out[i] = out[i]! + x;
        out[i + 1] = out[i + 1]! + y;
        out[i + 2] = out[i + 2]! + z;
      }
    }
  };
  const flat = new Float32Array(3 * n);
  add(base, Array.from({ length: tris.length / 3 }, (_, i) => i), 1, flat);
  const none = new THREE.BufferAttribute(new Float32Array(3 * n), 3);
  const normals = (g.morphAttributes.normal ??= targets.map(() => none));
  const a = new THREE.Vector3(), b = new THREE.Vector3(), r = new THREE.Vector3(), turn = new THREE.Quaternion();
  /** how the normals turn with all of `keys` at weight 1 */
  const turned = (keys: number[]) => {
    const p = base.slice();
    const moved = new Uint8Array(n);
    for (const k of keys) {
      const d = targets[k]!;
      for (let i = 0; i < n; i++) {
        const [x, y, z] = [d.getX(i), d.getY(i), d.getZ(i)];
        if (!x && !y && !z) continue;
        p[3 * i]! += x;
        p[3 * i + 1]! += y;
        p[3 * i + 2]! += z;
        moved[root[i]!] = 1;
      }
    }
    const on: number[] = [];
    for (let t = 0; t < tris.length; t += 3) if (moved[tris[t]!] || moved[tris[t + 1]!] || moved[tris[t + 2]!]) on.push(t / 3);
    const nrm = flat.slice();
    add(base, on, -1, nrm);
    add(p, on, 1, nrm);
    const out = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const q = 3 * root[i]!;
      if (nrm[q] === flat[q] && nrm[q + 1] === flat[q + 1] && nrm[q + 2] === flat[q + 2]) continue;
      a.fromArray(flat, q).normalize();
      b.fromArray(nrm, q).normalize();
      // the artist's normal turns as much as the surface does
      r.fromBufferAttribute(rest, i).normalize();
      turn.setFromUnitVectors(a, b);
      b.copy(r).applyQuaternion(turn).sub(r).toArray(out, 3 * i);
    }
    return out;
  };
  for (const key of FACE_KEYS) {
    if (key.endsWith('Right')) continue; // with its left
    if (only && !only.includes(key) && !only.includes(key.replace(/Left$/, 'Right'))) continue;
    const [k, k2] = [dict[key], dict[key.replace(/Left$/, 'Right')]];
    if (k === undefined || k2 === undefined) continue;
    const own = turned([k]);
    if (k2 !== k) {
      // each side alone has a step on the midline that the pair hasn't: together they must add up to the pair's normals
      const other = turned([k2]), both = turned([k, k2]);
      for (let i = 0; i < own.length; i++) {
        const rest2 = (both[i]! - own[i]! - other[i]!) / 2;
        own[i]! += rest2;
        other[i]! += rest2;
      }
      normals[k2] = new THREE.BufferAttribute(other, 3);
    }
    normals[k] = new THREE.BufferAttribute(own, 3);
  }
  return true;
}
