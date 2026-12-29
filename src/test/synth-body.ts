// A tube of a head and a body to hang under it, with the 54-point edge between them (src/body.ts tests).
import * as THREE from 'three';
import { RING } from '../body';
import { bone } from '../rig';

/** a tube of rings with RING points: a stand-in for the neck, from `top` down to `bottom` (m), radius by height */
function tube(top: number, bottom: number, rows: number, radius: (y: number) => number, turned = 0) {
  const pos: number[] = [], idx: number[] = [];
  for (let r = 0; r < rows; r++) {
    const y = top + ((bottom - top) * r) / (rows - 1);
    for (let i = 0; i < RING; i++) {
      const a = ((i + turned) / RING) * 2 * Math.PI;
      pos.push(radius(y) * Math.sin(a), y, radius(y) * Math.cos(a) * 0.9);
      if (r) {
        const [p, q] = [(r - 1) * RING + i, (r - 1) * RING + ((i + 1) % RING)];
        idx.push(p, p + RING, q, q, p + RING, q + RING);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((2 * pos.length) / 3), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const R = 0.06;

export function makeHead() {
  // eyes at 0; the neck's edge 140 mm below
  const g = tube(0.1, -0.14, 25, () => R);
  const p = g.getAttribute('position');
  const jaw = new Float32Array(3 * p.count);
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) jaw[3 * i] = 0.007;
  g.morphAttributes.position = [new THREE.BufferAttribute(jaw, 3)];
  g.morphTargetsRelative = true;
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
  mesh.name = 'head';
  mesh.updateMorphTargets();
  mesh.morphTargetDictionary = { jawLeft: 0 };
  const root = new THREE.Group();
  root.add(mesh);
  for (const [name, x] of [['eye-L', 0.03], ['eye-R', -0.03]] as const) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshStandardMaterial());
    eye.name = name;
    eye.position.set(x, 0, 0.05);
    root.add(eye);
  }
  return root;
}

/** the rest of the skeleton under the chest: trunk, legs and arms with their fingers, places in metres from the chest */
function limbs(chest: THREE.Bone): THREE.Bone[] {
  const all: THREE.Bone[] = [];
  const add = (name: string, parent: THREE.Bone, at: [number, number, number]) => {
    const b = Object.assign(new THREE.Bone(), { name: bone(name) });
    b.position.set(...at);
    parent.add(b);
    all.push(b);
    return b;
  };
  for (const [s, x] of [['L', 1], ['R', -1]] as const) {
    const clavicle = add(`clavicle${s}`, chest, [0.02 * x, 0.08, 0]);
    const upper = add(`upperarm${s}`, clavicle, [0.16 * x, -0.02, 0]);
    const fore = add(`forearm${s}`, upper, [0.05 * x, -0.27, 0]);
    add(`twist${s}`, fore, [0.03 * x, -0.11, 0.045]);
    const hand = add(`hand${s}`, fore, [0.055 * x, -0.21, 0.09]);
    ['thumb', 'index', 'middle', 'ring', 'pinky'].forEach((f, k) => {
      const one = add(`${f}1${s}`, hand, [0, k ? -0.07 : -0.025, 0.04 - 0.02 * k]);
      add(`${f}3${s}`, add(`${f}2${s}`, one, [-0.002 * x, -0.03, 0.004]), [-0.008 * x, -0.022, 0.004]);
    });
  }
  return all;
}
/** hips to feet, under a spine that ends at the chest */
function trunk(chest: THREE.Bone, at: THREE.Vector3): { hips: THREE.Bone; all: THREE.Bone[] } {
  const make = (name: string, x: number, y: number, z = 0) => {
    const b = Object.assign(new THREE.Bone(), { name: bone(name) });
    b.position.set(x, y, z);
    return b;
  };
  const hips = make('hips', at.x, at.y - 0.39, at.z), root = make('root', 0, 0.13), spine = make('spine', 0, 0.13);
  hips.add(root);
  root.add(spine);
  spine.add(chest);
  chest.position.set(0, 0.13, 0);
  const legs = (['L', 'R'] as const).flatMap((s) => {
    const thigh = make(`thigh${s}`, s === 'L' ? 0.09 : -0.09, -0.03), shin = make(`shin${s}`, 0, -0.42, 0.01), foot = make(`foot${s}`, 0, -0.4, -0.01), toe = make(`toe${s}`, 0, -0.06, 0.13);
    hips.add(thigh);
    thigh.add(shin);
    shin.add(foot);
    foot.add(toe);
    return [thigh, shin, foot, toe];
  });
  return { hips, all: [hips, root, spine, ...legs] };
}

/** `full`: with the whole skeleton, for poses */
export function makeBody(shift = new THREE.Vector3(), full = false) {
  const g = tube(-0.14, -0.26, 13, (y) => R + Math.max(0, -0.2 - y), 5);
  g.translate(shift.x, shift.y, shift.z);
  const n = g.getAttribute('position').count;
  g.setAttribute('_ring', new THREE.BufferAttribute(Float32Array.from({ length: n }, (_, i) => (i < RING ? i + 1 : 0)), 1));
  g.setAttribute('_still', new THREE.BufferAttribute(Float32Array.from({ length: n }, (_, i) => (i >= 8 * RING ? 1 : 0)), 1));
  const skinned = (geo: THREE.BufferGeometry, name: string) => {
    const c = geo.getAttribute('position').count;
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(4 * c), 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: 4 * c }, (_, i) => (i % 4 ? 0 : 1)), 4));
    const m = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
    m.name = name;
    return m;
  };
  const [chest, neck, head] = ['chest', 'neck', 'head'].map((name) => Object.assign(new THREE.Bone(), { name: bone(name) })) as [THREE.Bone, THREE.Bone, THREE.Bone];
  chest.position.set(0, -0.3, 0).add(shift);
  neck.position.y = 0.12;
  head.position.y = 0.05;
  chest.add(neck);
  neck.add(head);
  const root = new THREE.Group(), skin = skinned(g, 'body'), shirt = skinned(tube(-0.23, full ? -0.75 : -0.4, full ? 8 : 4, () => 0.15), 'shirt');
  const more = full ? trunk(chest, new THREE.Vector3(0, -0.3, 0).add(shift)) : null;
  const bones = [chest, neck, head, ...(more ? [...more.all, ...limbs(chest)] : [])];
  root.add(more?.hips ?? chest, skin, shirt);
  root.updateMatrixWorld(true);
  const sk = new THREE.Skeleton(bones);
  skin.bind(sk, new THREE.Matrix4());
  shirt.bind(sk, new THREE.Matrix4());
  return root;
}
