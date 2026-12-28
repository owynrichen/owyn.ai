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

export function makeBody(shift = new THREE.Vector3()) {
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
  const root = new THREE.Group(), skin = skinned(g, 'body'), shirt = skinned(tube(-0.23, -0.4, 4, () => 0.15), 'shirt');
  root.add(chest, skin, shirt);
  root.updateMatrixWorld(true);
  const sk = new THREE.Skeleton([chest, neck, head]);
  skin.bind(sk, new THREE.Matrix4());
  shirt.bind(sk, new THREE.Matrix4());
  return root;
}
