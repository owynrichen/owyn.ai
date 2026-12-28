// The things he touches or stands at (docs/art/scene-poses.md): drawn sharp with him, in front of the blurred room, lit by the
// scene's lights. Built from code, so there is nothing to download. Sizes are scene metres (0.9 of life, as he is), y up from
// the floor, +z toward the viewer.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Fire } from './scenedebug/fire';

export type Prop = {
  group: THREE.Group;
  /** how far it reaches from where it stands, for the shadows */
  radius: number;
  /** per frame, where something on it moves; `height`: of the picture drawn, pixels */
  update?(t: number, height: number, still: boolean): void;
};

const std = (color: string, roughness: number, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

function mesh(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, at: [number, number, number] = [0, 0, 0], turn: [number, number, number] = [0, 0, 0]) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(...at);
  m.rotation.set(...turn);
  m.castShadow = m.receiveShadow = true;
  group.add(m);
  return m;
}

const lathe = (profile: Array<[number, number]>, sides = 32) => new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), sides);

/** a soft dark patch where something stands on the floor */
function shadow(group: THREE.Group, wide: number, deep: number, dark = 0.75) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(wide, deep).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { dark: { value: dark } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float dark; varying vec2 vUv; void main() { float d = length(vUv - 0.5) * 2.0; gl_FragColor = vec4(0.0, 0.0, 0.0, dark * pow(max(1.0 - d, 0.0), 1.4)); }',
    }),
  );
  m.position.y = 0.003;
  m.renderOrder = -1;
  group.add(m);
}

/** rust and soot by vertex, the same every time */
function patina(geometry: THREE.BufferGeometry, a: string, b: string) {
  const p = geometry.getAttribute('position'), colours = new Float32Array(3 * p.count), from = new THREE.Color(a), to = new THREE.Color(b), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), angle = Math.atan2(z, x);
    const n = Math.sin(angle * 3 + y * 11) * 0.5 + Math.sin(angle * 7 - y * 29) * 0.3 + Math.sin(angle * 13 + y * 61) * 0.2;
    c.copy(from).lerp(to, THREE.MathUtils.smoothstep(n, -0.4, 0.5)).toArray(colours, 3 * i);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  return geometry;
}

/** how high the drum is: its mouth, where the fire sits */
export const DRUM_TOP = 0.93;

/** The oil drum with its fire (the bridge). */
function drum(): Prop {
  const group = new THREE.Group();
  const profile: Array<[number, number]> = [[0.195, 0]];
  for (const y of [0.04, 0.31, 0.62, 0.9]) profile.push([0.2, y - 0.02], [0.213, y], [0.2, y + 0.02]);
  profile.push([0.205, DRUM_TOP], [0.19, DRUM_TOP], [0.185, DRUM_TOP - 0.1]);
  // (finely divided upright, for the patina)
  const fine = profile.flatMap(([r, y], i) => (i ? Array.from({ length: 4 }, (_, k): [number, number] => [profile[i - 1]![0] + ((r - profile[i - 1]![0]) * (k + 1)) / 4, profile[i - 1]![1] + ((y - profile[i - 1]![1]) * (k + 1)) / 4]) : [[r, y] as [number, number]]));
  mesh(group, patina(lathe(fine, 48), '#2a1a12', '#7a3c1c'), std('#ffffff', 0.65, 0.45, { vertexColors: true, side: THREE.DoubleSide }));
  const coals = std('#200a04', 1, 0, { emissive: '#ff4a0a', emissiveIntensity: 1.6 });
  mesh(group, new THREE.CircleGeometry(0.186, 24), coals, [0, DRUM_TOP - 0.07, 0], [-Math.PI / 2, 0, 0]);
  const glow = std('#1a0602', 1, 0, { emissive: '#ff3a06', emissiveIntensity: 0.55 });
  for (const [i, a] of [0.7, 1.15, 1.6, 2.1].entries())
    mesh(group, new THREE.BoxGeometry(0.035, 0.055, 0.008), glow, [0.202 * Math.cos(a), 0.45 + 0.05 * (i % 2), 0.202 * Math.sin(a)], [0, Math.PI / 2 - a, 0]);
  const char = std('#0c0806', 0.95);
  for (let i = 0; i < 4; i++) mesh(group, new THREE.CylinderGeometry(0.012, 0.014, 0.2, 6), char, [(i - 1.5) * 0.05, DRUM_TOP - 0.01, (i % 2) * 0.05 - 0.02], [0.3 * (i % 2 ? 1 : -1), 0, (i - 1.5) * 0.55]);
  shadow(group, 0.8, 0.8);
  const fire = new Fire([0, DRUM_TOP - 0.02, 0]);
  group.add(fire.group);
  return { group, radius: 0.3, update: (t, h, still) => fire.update(still ? performance.now() / 4000 : t, h, still) };
}

/** A gilded chair of state: crimson velvet, the top of its back where a standing man's hand rests. */
function stateChair(): Prop {
  const group = new THREE.Group();
  const gilt = std('#b88a30', 0.34, 0.75);
  const velvet = std('#6e0a12', 0.82);
  const arch = (w: number, lo: number, hi: number) => {
    const s = new THREE.Shape();
    s.moveTo(-w, lo);
    s.lineTo(w, lo);
    s.lineTo(w, hi - 0.09);
    s.quadraticCurveTo(w, hi, 0, hi);
    s.quadraticCurveTo(-w, hi, -w, hi - 0.09);
    s.closePath();
    return s;
  };
  const board = (shape: THREE.Shape, depth: number, bevel: number) => new THREE.ExtrudeGeometry(shape, { depth, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3 }).translate(0, 0, -depth / 2);
  mesh(group, board(arch(0.21, 0.52, 1.0), 0.035, 0.018), gilt, [0, 0, -0.19]);
  mesh(group, board(arch(0.155, 0.58, 0.94), 0.05, 0.02), velvet, [0, 0, -0.18]);
  // posts with finials
  for (const x of [-0.24, 0.24]) {
    mesh(group, lathe([[0.001, 0], [0.028, 0], [0.04, 0.04], [0.022, 0.12], [0.036, 0.42], [0.03, 0.5], [0.033, 0.55], [0.024, 0.6], [0.03, 0.9], [0.045, 0.93], [0.02, 0.96], [0.038, 1.0], [0.028, 1.03], [0.001, 1.07]], 16), gilt, [x, 0, -0.19]);
    mesh(group, lathe([[0.001, 0], [0.026, 0], [0.04, 0.04], [0.022, 0.12], [0.04, 0.38], [0.03, 0.42]], 14), gilt, [x * 0.95, 0, 0.19]);
    // arm and its support
    mesh(group, new THREE.CapsuleGeometry(0.022, 0.34, 4, 10), gilt, [x, 0.66, 0], [Math.PI / 2, 0, 0]);
    mesh(group, lathe([[0.02, 0], [0.028, 0.08], [0.016, 0.2]], 12), gilt, [x * 0.97, 0.45, 0.15]);
  }
  mesh(group, new THREE.BoxGeometry(0.5, 0.06, 0.42), gilt, [0, 0.42, 0]);
  mesh(group, new THREE.CapsuleGeometry(0.05, 0.34, 6, 14), velvet, [0, 0.47, 0.13], [0, 0, Math.PI / 2]);
  mesh(group, new THREE.BoxGeometry(0.44, 0.08, 0.33), velvet, [0, 0.47, -0.03]);
  // crest and studs
  mesh(group, new THREE.TorusGeometry(0.035, 0.012, 8, 20), gilt, [0, 1.04, -0.19]);
  mesh(group, new THREE.SphereGeometry(0.02, 12, 8), gilt, [0, 1.09, -0.19]);
  for (let i = 0; i < 11; i++) mesh(group, new THREE.SphereGeometry(0.008, 8, 6), gilt, [-0.2 + 0.04 * i, 0.42, 0.213]);
  shadow(group, 0.85, 0.75);
  return { group, radius: 0.35 };
}

/** how high the armchair's seat is, under a man sitting with his eyes at 1.2 m */
export const SEAT = 0.415;

/** A buttoned-down leather armchair (the study): rolled arms, a high back, dark wooden feet. */
function armchair(): Prop {
  const group = new THREE.Group();
  const leather = std('#2e1208', 0.68, 0, { envMapIntensity: 0.5 });
  const worn = std('#38160a', 0.6, 0, { envMapIntensity: 0.5 });
  const wood = std('#1e0f08', 0.4);
  const cushion = (w: number, h: number, d: number, at: [number, number, number], material = leather, turn: [number, number, number] = [0, 0, 0]) => mesh(group, new RoundedBoxGeometry(w, h, d, 4, Math.min(w, h, d) * 0.4), material, at, turn);
  cushion(0.72, 0.22, 0.6, [0, SEAT - 0.18, -0.02]);
  // the apron under the seat, down to near the floor: nothing shows underneath
  cushion(0.68, 0.19, 0.56, [0, 0.15, -0.03]);
  cushion(0.5, 0.11, 0.52, [0, SEAT - 0.055, 0.01], worn);
  cushion(0.62, 0.78, 0.17, [0, SEAT + 0.34, -0.33], leather, [-0.08, 0, 0]);
  cushion(0.44, 0.5, 0.07, [0, SEAT + 0.32, -0.245], worn, [-0.08, 0, 0]);
  for (const x of [-0.31, 0.31]) {
    cushion(0.11, 0.3, 0.56, [x, SEAT + 0.04, -0.03]);
    mesh(group, new THREE.CapsuleGeometry(0.068, 0.46, 6, 16), worn, [x, SEAT + 0.165, -0.03], [Math.PI / 2, 0, 0]);
    for (const z of [-0.27, 0.23]) mesh(group, lathe([[0.001, 0], [0.022, 0], [0.034, 0.05], [0.028, 0.14]], 12), wood, [x * 1.05, 0, z]);
  }
  // brass nails down the front of the arms
  const brass = std('#a8823c', 0.3, 0.8);
  for (const x of [-0.31, 0.31]) for (let i = 0; i < 6; i++) mesh(group, new THREE.SphereGeometry(0.007, 8, 6), brass, [x, SEAT - 0.06 + 0.038 * i, 0.252]);
  shadow(group, 1.15, 1.0);
  return { group, radius: 0.45 };
}

export const PROPS: Record<string, () => Prop> = { drum, 'state-chair': stateChair, armchair };
