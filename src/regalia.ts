// What makes the throne room royal (owyn-wkk.71), built from code: the carpeted dais he and the throne stand on, velvet drapery,
// cushions, the crown, orb and sceptre, and the throne's jewels. Scene metres, y up from the floor he stands on, +z to the viewer.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { lathe, mesh, shadow, std, weld } from './propkit';
import type { Prop } from './props';

/** ruby, sapphire, emerald and diamond */
export const gems = () =>
  ['#b3001e', '#1038c8', '#0a8a48', '#dfe8ff'].map((c) => std(c, 0.08, 0.55, { emissive: c, emissiveIntensity: 0.22, flatShading: true, envMapIntensity: 2 }));

/** a cut stone in a gilt setting, facing +z turned by `turn` about the upright */
export function gem(group: THREE.Group, stone: THREE.Material, setting: THREE.Material, r: number, at: [number, number, number], turn = 0) {
  mesh(group, new THREE.OctahedronGeometry(r, 0), stone, at, [0, turn, 0]).scale.z = 0.6;
  mesh(group, new THREE.TorusGeometry(r * 0.95, r * 0.22, 5, 10), setting, at, [0, turn, 0]);
}

/** A cloth: `at` gives the point at (u, v) in 0..1. */
export function cloth(at: (u: number, v: number) => [number, number, number], nu = 40, nv = 30) {
  const g = new THREE.PlaneGeometry(1, 1, nu, nv);
  const p = g.getAttribute('position'), uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) p.setXYZ(i, ...at(uv.getX(i), uv.getY(i)));
  g.computeVertexNormals();
  return g;
}

/** how far he stands above the set's floor (the pose's `lift`), in two steps */
export const DAIS = { lift: 0.24, left: -1.15, right: 0.5, back: -0.42, front: 0.62, tread: 0.17 };

/** A two-step dais under him and the throne, carpeted in crimson velvet with gilt nosings and a gold fringe. */
export function dais(): Prop {
  const group = new THREE.Group();
  const stone = std('#5a3a24', 0.35, 0.05), carpet = std('#6a0712', 0.95), gilt = std('#c09236', 0.3, 0.8), deep = std('#8a641e', 0.45, 0.75);
  const { left, right, back, front, tread, lift } = DAIS;
  const rise = lift / 2;
  // the carpet runner, down the middle of the dais and its steps
  const runner = [-0.55, 0.3] as const;
  for (let i = 0; i < 3; i++) {
    const top = -rise * i, out = tread * i;
    const x0 = left - out, x1 = right + out, z1 = front + out;
    if (i < 2) mesh(group, new THREE.BoxGeometry(x1 - x0, rise, z1 - back), stone, [(x0 + x1) / 2, top - rise / 2, (z1 + back) / 2]);
    if (i < 2) {
      for (const [w, d, x, z] of [[x1 - x0, 0.022, (x0 + x1) / 2, z1], [0.022, z1 - back, x0, (z1 + back) / 2], [0.022, z1 - back, x1, (z1 + back) / 2]] as const)
        mesh(group, new THREE.BoxGeometry(w, 0.022, d), gilt, [x, top - 0.008, z]);
      // the runner over this tread and down its riser
      const from = i ? z1 - tread : back, depth = z1 - from + 0.016;
      mesh(group, new THREE.BoxGeometry(runner[1] - runner[0], 0.008, depth), carpet, [(runner[0] + runner[1]) / 2, top - 0.002, from + depth / 2]);
      mesh(group, new THREE.BoxGeometry(runner[1] - runner[0], rise, 0.008), carpet, [(runner[0] + runner[1]) / 2, top - rise / 2, z1 + 0.014]);
      for (const x of runner) mesh(group, new THREE.BoxGeometry(0.022, 0.012, depth), gilt, [x, top, from + depth / 2]);
      // brass carpet rod at the foot of the riser
      mesh(group, new THREE.CylinderGeometry(0.009, 0.009, runner[1] - runner[0] + 0.1, 8), gilt, [(runner[0] + runner[1]) / 2, top - rise + 0.012, z1 + 0.024], [0, 0, Math.PI / 2]);
      // gilt rosettes along the riser beside the runner
      for (let x = x0 + 0.1; x < x1 - 0.05; x += 0.16)
        if (x < runner[0] - 0.06 || x > runner[1] + 0.06) mesh(group, new THREE.TorusGeometry(0.026, 0.008, 6, 14), deep, [x, top - rise / 2 - 0.006, z1 + 0.004]);
    }
  }
  // the runner's end on the floor, fringed
  const z = front + tread + 0.018;
  mesh(group, new THREE.BoxGeometry(runner[1] - runner[0], 0.008, 0.26), carpet, [(runner[0] + runner[1]) / 2, -lift + 0.005, z + 0.13]);
  for (let x = runner[0] + 0.01; x < runner[1]; x += 0.022) mesh(group, new THREE.CylinderGeometry(0.003, 0.006, 0.07, 5), deep, [x, -lift + 0.006, z + 0.29], [Math.PI / 2, 0, 0]);
  const patch = new THREE.Group();
  patch.position.y = -lift;
  shadow(patch, right - left + 0.9, front - back + 1.1, 0.7);
  group.add(patch);
  weld(group);
  return { group, radius: 0.9 };
}

/** a plump velvet cushion with gilt tassels at its corners */
function cushion(group: THREE.Group, velvet: THREE.Material, gilt: THREE.Material, at: [number, number, number], size: number, turn: number) {
  const g = new THREE.SphereGeometry(1, 24, 14);
  const p = g.getAttribute('position');
  const pinch = (v: number) => Math.sign(v) * Math.abs(v) ** 0.45;
  for (let i = 0; i < p.count; i++) {
    const x = pinch(p.getX(i)), z = pinch(p.getZ(i));
    p.setXYZ(i, x * size, p.getY(i) * size * 0.34 * (1 - 0.35 * (x * x * z * z)), z * size);
  }
  g.computeVertexNormals();
  const c = new THREE.Group();
  c.position.set(...at);
  c.rotation.y = turn;
  group.add(c);
  mesh(c, g, velvet);
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      mesh(c, new THREE.SphereGeometry(size * 0.07, 8, 6), gilt, [x * size * 0.97, 0, z * size * 0.97]);
      mesh(c, new THREE.ConeGeometry(size * 0.08, size * 0.26, 7), gilt, [x * size * 1.03, -size * 0.12, z * size * 1.03], [z * 0.5, 0, -x * 0.5]);
    }
  return c;
}

/** The regalia about the throne: drapery over its far arm, folded velvet, cushions, the crown, the orb and the sceptre. */
export function regalia(): Prop {
  const group = new THREE.Group();
  const gilt = std('#c09236', 0.3, 0.8), deep = std('#8a641e', 0.45, 0.75);
  const blue = std('#0c1a52', 0.88, 0, { side: THREE.DoubleSide }), red = std('#760912', 0.85), plum = std('#3a0a2e', 0.9, 0, { side: THREE.DoubleSide });
  const ermine = std('#e8e2d4', 0.95), spot = std('#14100c', 0.9);
  const jewels = gems();
  // royal blue velvet thrown over the throne's far arm, falling in folds to the dais (throne at -0.7, turned 28 degrees)
  const throne = new THREE.Group();
  throne.position.set(-0.7, 0, 0.03);
  throne.rotation.y = (28 * Math.PI) / 180;
  group.add(throne);
  const hang = (u: number, v: number): [number, number, number] => {
    const fold = Math.sin(u * Math.PI * 7 + v * 2) * 0.022 * (0.3 + v);
    const z = -0.14 + 0.3 * u;
    if (v < 0.22) return [-0.15 - (v / 0.22) * 0.1, 0.765 - 0.012 * (v / 0.22) + fold * 0.3, z];
    const d = (v - 0.22) / 0.78;
    return [-0.285 - 0.09 * d ** 2 - fold, 0.745 - 0.735 * d, z + (u - 0.5) * 0.14 * d];
  };
  mesh(throne, cloth(hang), blue);
  mesh(throne, cloth((u, v) => { const [x, y, z] = hang(u, 0.94 + 0.04 * v); return [x - 0.006, y, z]; }, 40, 2), gilt);
  // folded plum velvet heaped at the dais's edge, and its ermine
  const heap = (x0: number, z0: number, wide: number, high: number) => (u: number, v: number): [number, number, number] => {
    const a = u * 2 * Math.PI, r = v;
    const crease = 0.55 + 0.45 * Math.sin(a * 6 + r * 7) * Math.sin(a * 3 - r * 4);
    return [x0 + Math.cos(a) * r * wide * (1 + 0.18 * Math.sin(a * 5)), 0.004 + high * (1 - r * r) * crease, z0 + Math.sin(a) * r * wide * 0.65 * (1 + 0.15 * Math.sin(a * 7))];
  };
  mesh(group, cloth(heap(-0.9, 0.42, 0.24, 0.13), 90, 18), plum);
  mesh(group, cloth(heap(0.36, -0.18, 0.15, 0.09), 70, 14), blue);
  // ermine edge lying on the heap
  for (let i = 0; i < 26; i++) {
    const a = 0.3 + i * 0.1, x = -0.9 + Math.cos(a) * 0.2, z = 0.42 + Math.sin(a) * 0.13;
    mesh(group, new THREE.SphereGeometry(0.03, 8, 6), ermine, [x, 0.035 + 0.008 * Math.sin(i * 2), z]).scale.y = 0.7;
    if (i % 3 === 1) mesh(group, new THREE.ConeGeometry(0.008, 0.03, 5), spot, [x, 0.062, z + 0.005]);
  }
  // cushions on the dais: one bearing the crown, one at its far corner
  const bearer = cushion(group, red, gilt, [0.33, 0.055, 0.3], 0.13, -0.35);
  cushion(group, plum, deep, [-1.0, 0.05, 0.14], 0.11, 0.5);
  const crown = new THREE.Group();
  crown.position.y = 0.038;
  bearer.add(crown);
  mesh(crown, lathe([[0.062, 0], [0.07, 0.006], [0.066, 0.034], [0.071, 0.04]], 24), gilt);
  mesh(crown, new THREE.SphereGeometry(0.058, 20, 10, 0, 2 * Math.PI, 0, Math.PI / 2), red, [0, 0.03, 0]).scale.y = 0.85;
  for (let i = 0; i < 4; i++) mesh(crown, new THREE.TorusGeometry(0.066, 0.006, 6, 20, Math.PI), gilt, [0, 0.038, 0], [0, (i * Math.PI) / 4, 0]);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    gem(crown, jewels[i % 3]!, gilt, 0.009, [0.07 * Math.sin(a), 0.02, 0.07 * Math.cos(a)], a);
    mesh(crown, new THREE.ConeGeometry(0.008, 0.028, 6), gilt, [0.068 * Math.sin(a + 0.39), 0.052, 0.068 * Math.cos(a + 0.39)]);
    mesh(crown, new THREE.SphereGeometry(0.006, 8, 6), jewels[3]!, [0.068 * Math.sin(a + 0.39), 0.069, 0.068 * Math.cos(a + 0.39)]);
  }
  mesh(crown, new THREE.SphereGeometry(0.016, 12, 10), gilt, [0, 0.112, 0]);
  mesh(crown, new THREE.BoxGeometry(0.007, 0.034, 0.007), gilt, [0, 0.14, 0]);
  mesh(crown, new THREE.BoxGeometry(0.024, 0.007, 0.007), gilt, [0, 0.142, 0]);
  // the orb on a low velvet stool
  mesh(group, new RoundedBoxGeometry(0.15, 0.05, 0.15, 3, 0.022), red, [-1.0, 0.11, 0.14]);
  mesh(group, new THREE.SphereGeometry(0.055, 24, 16), gilt, [-1.0, 0.185, 0.14]);
  mesh(group, new THREE.TorusGeometry(0.056, 0.006, 8, 32), deep, [-1.0, 0.185, 0.14], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 8; i++) gem(group, jewels[i % 3]!, deep, 0.007, [-1.0 + 0.06 * Math.sin((i * Math.PI) / 4), 0.185, 0.14 + 0.06 * Math.cos((i * Math.PI) / 4)], (i * Math.PI) / 4);
  mesh(group, new THREE.BoxGeometry(0.008, 0.05, 0.008), gilt, [-1.0, 0.262, 0.14]);
  mesh(group, new THREE.BoxGeometry(0.03, 0.008, 0.008), gilt, [-1.0, 0.268, 0.14]);
  // the sceptre upright in its stand, the far side of him
  const stand: [number, number, number] = [0.42, 0, -0.02];
  mesh(group, lathe([[0.001, 0], [0.08, 0], [0.085, 0.02], [0.05, 0.04], [0.018, 0.09], [0.014, 0.32], [0.028, 0.34], [0.02, 0.37]], 20), deep, stand);
  mesh(group, lathe([[0.008, 0.2], [0.011, 0.5], [0.009, 0.78], [0.018, 0.8], [0.01, 0.82], [0.026, 0.85], [0.001, 0.87]], 12), gilt, stand);
  gem(group, jewels[0]!, gilt, 0.032, [0.42, 0.9, -0.02]);
  for (let i = 0; i < 6; i++) mesh(group, new THREE.TorusGeometry(0.026, 0.004, 5, 12, Math.PI), gilt, [0.42, 0.865, -0.02], [0, (i * Math.PI) / 3, -Math.PI / 2]);
  weld(group);
  return { group, radius: 0.9 };
}
