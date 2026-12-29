// The things he touches or stands at (docs/art/scene-poses.md): drawn sharp with him, in front of the blurred room, lit by the
// scene's lights. Built from code, so there is nothing to download. Sizes are scene metres (0.9 of life, as he is), y up from
// the floor, +z toward the viewer.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Fire } from './scenedebug/fire';
import type { Shape } from './arms';

export type Prop = {
  group: THREE.Group;
  /** how far it reaches from where it stands, for the shadows */
  radius: number;
  /** drawn in the close-up too: it is part of what is behind him */
  always?: boolean;
  /** how the hand holding it stays curled, gesture or not */
  grip?: Shape;
  /** where it goes in a hand, from the hand's joints */
  hold?(hand: HandJoints): void;
  /** per frame, where something on it moves; `height`: of the picture drawn, pixels */
  update?(t: number, height: number, still: boolean): void;
};

/**
 * A named place on a prop for a hand, elbow, seat or foot: an empty called `contact.<name>` whose +y is the way out of the
 * surface. L and R are his.
 */
function contact(group: THREE.Group, name: string, at: [number, number, number], normal: [number, number, number] = [0, 1, 0]) {
  const o = new THREE.Object3D();
  o.name = `contact.${name}`;
  o.position.set(...at);
  o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...normal).normalize());
  group.add(o);
}

/** A hand's joints in the floor's frame: the wrist, then thumb to little finger, each its three joints and its tip. */
export type HandJoints = { wrist: THREE.Vector3; fingers: THREE.Vector3[][] };

export type Contact = { at: [number, number, number]; normal: [number, number, number] };

/** The contacts of these things by name, in the frame of `floor` (metres, y up from the floor, under his eyes). */
export function contactsOf(things: Prop[], floor: THREE.Object3D): Record<string, Contact> {
  const found: Record<string, Contact> = {};
  floor.updateWorldMatrix(true, true);
  const turn = floor.getWorldQuaternion(new THREE.Quaternion()).invert();
  for (const { group } of things)
    group.traverse((o) => {
      if (!o.name.startsWith('contact.')) return;
      const at = floor.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
      const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion()).premultiply(turn));
      found[o.name.slice('contact.'.length)] = { at: at.toArray(), normal: normal.toArray() };
    });
  return found;
}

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
  // where the hands are held to it: in the air short of the rim, on his side, clear of the flames
  contact(group, 'warmL', [-0.15, 1.07, -0.37], [-0.38, 0, -0.92]);
  contact(group, 'warmR', [-0.32, 1.07, -0.28], [-0.75, 0, -0.66]);
  shadow(group, 0.8, 0.8);
  const fire = new Fire([0, DRUM_TOP - 0.02, 0]);
  group.add(fire.group);
  return { group, radius: 0.3, update: (t, h, still) => fire.update(still ? performance.now() / 4000 : t, h, still) };
}

/** where a standing man's hand rests on the throne: the top of the gilt knob at the front of the arm on his side */
export const KNOB = { x: 0.24, y: 0.995, z: 0.12 };

/** A throne: a tall carved and gilded back with tufted crimson velvet and a crown crest, scrolled arms, clawed feet. */
function throne(): Prop {
  const group = new THREE.Group();
  const gilt = std('#c09236', 0.3, 0.8);
  const deep = std('#8a641e', 0.42, 0.75);
  const velvet = std('#760912', 0.85);
  const ball = (r: number, at: [number, number, number], material = gilt) => mesh(group, new THREE.SphereGeometry(r, 10, 8), material, at);
  const scroll = (r: number, tube: number, at: [number, number, number], arc = Math.PI * 1.6, turn: [number, number, number] = [0, 0, 0]) => mesh(group, new THREE.TorusGeometry(r, tube, 6, 18, arc), gilt, at, turn);
  const arch = (w: number, lo: number, shoulder: number, top: number) => {
    const s = new THREE.Shape();
    s.moveTo(-w, lo);
    s.lineTo(w, lo);
    s.lineTo(w, shoulder);
    s.bezierCurveTo(w * 0.55, shoulder, w * 0.7, top, 0, top);
    s.bezierCurveTo(-w * 0.7, top, -w * 0.55, shoulder, -w, shoulder);
    s.closePath();
    return s;
  };
  const board = (shape: THREE.Shape, depth: number, bevel: number) => new THREE.ExtrudeGeometry(shape, { depth, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 16 }).translate(0, 0, -depth / 2);
  // the back: a gilt frame, a beaded inner rim, velvet
  const back = -0.22;
  mesh(group, board(arch(0.225, 0.5, 1.5, 1.72), 0.04, 0.022), gilt, [0, 0, back]);
  mesh(group, board(arch(0.175, 0.57, 1.46, 1.64), 0.055, 0.014), deep, [0, 0, back + 0.004]);
  mesh(group, board(arch(0.155, 0.6, 1.44, 1.6), 0.07, 0.02), velvet, [0, 0, back + 0.008]);
  const face = back + 0.064;
  for (let i = 0; i < 17; i++) for (const x of [-0.176, 0.176]) ball(0.011, [x, 0.6 + 0.052 * i, face - 0.012]);
  for (let row = 0; row < 6; row++) for (let i = 0; i < (row % 2 ? 2 : 3); i++) ball(0.011, [(i - (row % 2 ? 0.5 : 1)) * 0.1, 0.72 + 0.13 * row, face]);
  // the crest: a crown between two scrolls, a sunburst under it
  const crest = 1.74;
  mesh(group, lathe([[0.001, 0], [0.07, 0], [0.078, 0.025], [0.062, 0.035], [0.001, 0.04]], 16), gilt, [0, crest - 0.01, back]);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    scroll(0.045, 0.008, [0.022 * Math.cos(a), crest + 0.04, back + 0.022 * Math.sin(a)], Math.PI, [0, -a, 0]);
    ball(0.012, [0.067 * Math.cos(a), crest + 0.05, back + 0.067 * Math.sin(a)]);
  }
  ball(0.025, [0, crest + 0.1, back]);
  ball(0.009, [0, crest + 0.135, back]);
  for (const x of [-1, 1]) {
    scroll(0.055, 0.016, [x * 0.11, 1.68, back], Math.PI * 1.5, [0, 0, x > 0 ? -0.6 : Math.PI + 0.6]);
    scroll(0.03, 0.012, [x * 0.165, 1.6, back + 0.01], Math.PI * 1.6, [0, 0, x > 0 ? 0 : Math.PI]);
  }
  mesh(group, new THREE.SphereGeometry(0.035, 16, 10), velvet, [0, 1.535, face - 0.005]).scale.z = 0.45;
  scroll(0.045, 0.01, [0, 1.535, face - 0.002], 2 * Math.PI);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    mesh(group, new THREE.ConeGeometry(0.008, 0.04, 6), gilt, [0.072 * Math.cos(a), 1.535 + 0.072 * Math.sin(a), face - 0.004], [0, 0, a - Math.PI / 2]);
  }
  // posts: turned and twisted, with tall finials
  for (const x of [-0.245, 0.245]) {
    mesh(group, lathe([[0.001, 0.4], [0.036, 0.4], [0.042, 0.55], [0.026, 0.6], [0.032, 1.0], [0.028, 1.48], [0.048, 1.52], [0.03, 1.56], [0.044, 1.62], [0.02, 1.66], [0.038, 1.71], [0.014, 1.76], [0.022, 1.8], [0.001, 1.88]], 16), gilt, [x, 0, back]);
    for (let i = 0; i < 14; i++) mesh(group, new THREE.TorusGeometry(0.031, 0.007, 5, 16), deep, [x, 0.72 + 0.054 * i, back], [Math.PI / 2 + 0.35, 0, 0]);
  }
  // seat, apron with a fringe, cushion
  mesh(group, new RoundedBoxGeometry(0.52, 0.1, 0.48, 2, 0.02), gilt, [0, 0.42, 0]);
  mesh(group, new RoundedBoxGeometry(0.44, 0.1, 0.4, 3, 0.045), velvet, [0, 0.5, 0.01]);
  for (let i = 0; i < 25; i++) mesh(group, new THREE.CylinderGeometry(0.004, 0.008, 0.05, 5), deep, [-0.22 + 0.0183 * i, 0.345, 0.245]);
  for (let i = 0; i < 9; i++) ball(0.012, [-0.2 + 0.05 * i, 0.42, 0.245]);
  scroll(0.06, 0.012, [0, 0.33, 0.235], Math.PI, [0, 0, Math.PI]);
  // legs on ball-and-claw feet
  for (const x of [-0.22, 0.22])
    for (const z of [-0.2, 0.2]) {
      mesh(group, lathe([[0.001, 0.04], [0.02, 0.05], [0.018, 0.09], [0.045, 0.27], [0.038, 0.33], [0.05, 0.4]], 14), gilt, [x, 0, z]);
      ball(0.036, [x, 0.036, z], deep);
      for (let i = 0; i < 4; i++) ball(0.014, [x + 0.027 * Math.cos((i * Math.PI) / 2 + 0.8), 0.04, z + 0.027 * Math.sin((i * Math.PI) / 2 + 0.8)]);
    }
  // arms: velvet pads on gilt rails ending in scrolls, and the tall knobbed post a standing hand rests on
  for (const x of [-KNOB.x, KNOB.x]) {
    mesh(group, new RoundedBoxGeometry(0.06, 0.035, 0.42, 2, 0.015), gilt, [x, 0.7, -0.01]);
    mesh(group, new THREE.CapsuleGeometry(0.028, 0.24, 4, 10), velvet, [x, 0.725, -0.06], [Math.PI / 2, 0, 0]);
    scroll(0.035, 0.018, [x, 0.675, 0.2], Math.PI * 1.7, [0, Math.PI / 2, 0]);
    mesh(group, lathe([[0.03, 0.44], [0.038, 0.52], [0.02, 0.6], [0.03, 0.7], [0.018, 0.75], [0.028, 0.86], [0.016, 0.92], [0.024, 0.945], [0.046, 0.965], [0.046, 0.985], [0.032, KNOB.y], [0.001, KNOB.y]], 16), gilt, [x, 0, KNOB.z]);
  }
  contact(group, 'handR', [KNOB.x, KNOB.y, KNOB.z]);
  contact(group, 'armL', [-KNOB.x, 0.753, -0.05]);
  contact(group, 'armR', [KNOB.x, 0.753, -0.05]);
  contact(group, 'seat', [0, 0.55, 0.01]);
  shadow(group, 0.95, 0.85);
  return { group, radius: 0.4 };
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
  for (const [side, x] of [['L', 0.31], ['R', -0.31]] as const) {
    contact(group, `elbow${side}`, [x, SEAT + 0.233, -0.21]);
    contact(group, `hand${side}`, [x, SEAT + 0.233, 0.14]);
  }
  contact(group, 'seat', [0, SEAT, 0.01]);
  shadow(group, 1.15, 1.0);
  return { group, radius: 0.45 };
}

/** how high the stool's seat is, under a man perched with his eyes at 1.4 m, and the mixing desk's top */
export const STOOL = 0.62, DESK = 0.7;

/** A plain wooden stool with a rung for one foot. */
function stool(): Prop {
  const group = new THREE.Group();
  const wood = std('#6a4020', 0.5);
  mesh(group, lathe([[0.001, 0], [0.165, 0], [0.18, 0.02], [0.17, 0.045], [0.001, 0.05]]), std('#241c18', 0.8), [0, STOOL - 0.05, 0]);
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const foot = new THREE.Vector3(0.19 * Math.cos(a), 0, 0.19 * Math.sin(a)), top = new THREE.Vector3(0.11 * Math.cos(a), STOOL - 0.05, 0.11 * Math.sin(a));
    const leg = mesh(group, new THREE.CylinderGeometry(0.018, 0.022, foot.distanceTo(top), 10), wood);
    leg.position.copy(foot).add(top).multiplyScalar(0.5);
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.sub(foot).normalize());
  }
  mesh(group, new THREE.TorusGeometry(0.16, 0.012, 8, 32), wood, [0, 0.22, 0], [Math.PI / 2, 0, 0]);
  contact(group, 'seat', [0, STOOL, 0]);
  shadow(group, 0.65, 0.65);
  return { group, radius: 0.2 };
}

/** The corner of a mixing desk at his side: faders, knobs and lit meters. */
function desk(): Prop {
  const group = new THREE.Group();
  const shell = std('#17181c', 0.5, 0.3), panel = std('#2a2c33', 0.45, 0.4), cap = std('#d8d4cc', 0.4), wood = std('#4a2c16', 0.45);
  const top = DESK;
  mesh(group, new THREE.BoxGeometry(0.4, 0.1, 0.72), shell, [0, top - 0.06, 0]);
  mesh(group, new THREE.BoxGeometry(0.36, 0.012, 0.68), panel, [0, top - 0.006, 0]);
  for (const z of [-0.375, 0.375]) mesh(group, new RoundedBoxGeometry(0.42, 0.13, 0.035, 3, 0.012), wood, [0, top - 0.055, z]);
  for (const x of [-0.16, 0.16]) for (const z of [-0.31, 0.31]) mesh(group, new THREE.CylinderGeometry(0.016, 0.016, top - 0.11, 10), shell, [x, (top - 0.11) / 2, z]);
  for (let i = 0; i < 8; i++) {
    const z = -0.28 + 0.08 * i;
    mesh(group, new THREE.BoxGeometry(0.15, 0.002, 0.008), shell, [0.04, top + 0.001, z]);
    mesh(group, new THREE.BoxGeometry(0.02, 0.022, 0.034), cap, [0.01 + 0.05 * Math.sin(i * 2.3), top + 0.011, z]);
    for (const x of [-0.065, -0.11]) mesh(group, new THREE.CylinderGeometry(0.012, 0.014, 0.022, 12), x < -0.1 ? std('#9a3020', 0.4) : cap, [x, top + 0.011, z]);
  }
  // the padded rest along his side of it: where the hand and elbow go, clear of the knobs
  mesh(group, new RoundedBoxGeometry(0.09, 0.035, 0.7, 3, 0.016), std('#1c1210', 0.7), [-0.19, top, 0]);
  contact(group, 'handL', [-0.19, top + 0.018, 0.04]);
  contact(group, 'elbowL', [-0.19, top + 0.018, -0.24]);
  contact(group, 'fader', [0.01, top + 0.022, 0.04]);
  // the meter bridge along the far side, its lamps moving
  mesh(group, new THREE.BoxGeometry(0.05, 0.09, 0.7), shell, [0.19, top + 0.03, 0]);
  const lamps: THREE.MeshStandardMaterial[] = [];
  for (let i = 0; i < 16; i++) {
    const lamp = std('#101010', 0.4, 0, { emissive: i % 8 > 5 ? '#ff5020' : '#40ff70', emissiveIntensity: 0.2 });
    lamps.push(lamp);
    mesh(group, new THREE.BoxGeometry(0.006, 0.02, 0.028), lamp, [0.163, top + 0.045, -0.3 + 0.04 * i]);
  }
  shadow(group, 0.8, 1.1);
  return {
    group,
    radius: 0.42,
    update: (t, _h, still) => lamps.forEach((m, i) => (m.emissiveIntensity = !still && Math.sin(t * 3.1 + i * 1.7) + Math.sin(t * 7.3 + i) > 0.2 ? 1.4 : 0.2)),
  };
}

/** A painter's easel with the canvas's painted side toward -z. */
function easel(): Prop {
  const group = new THREE.Group();
  const oak = std('#5a3818', 0.55), linen = std('#b8a47c', 0.9), pine = std('#8a6a40', 0.7);
  const rod = (a: [number, number, number], b: [number, number, number], r: number) => {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b);
    const m = mesh(group, new THREE.CylinderGeometry(r, r, from.distanceTo(to), 8), oak);
    m.position.copy(from).add(to).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
  };
  for (const x of [-0.27, 0.27]) rod([x, 0, 0.03], [x * 0.25, 1.62, 0.03], 0.017);
  rod([0, 0, 0.55], [0, 1.55, 0.05], 0.015);
  mesh(group, new THREE.BoxGeometry(0.62, 0.035, 0.07), oak, [0, 0.78, 0]);
  mesh(group, new THREE.BoxGeometry(0.5, 0.64, 0.012), linen, [0, 1.12, -0.012]);
  // the stretcher he sees from behind
  for (const y of [0.815, 1.12, 1.425]) mesh(group, new THREE.BoxGeometry(0.5, 0.04, 0.018), pine, [0, y, 0.004]);
  for (const x of [-0.23, 0.23]) mesh(group, new THREE.BoxGeometry(0.04, 0.64, 0.018), pine, [x, 1.12, 0.004]);
  // what is on it so far
  for (const [x, y, w, h, c] of [[0, 1.08, 0.3, 0.42, '#3a2010'], [0.02, 1.2, 0.13, 0.17, '#a87850'], [-0.02, 0.98, 0.2, 0.2, '#1c1410']] as const)
    mesh(group, new THREE.CircleGeometry(0.5, 24), std(c, 0.6), [x, y, -0.019 - h * 0.002], [0, Math.PI, 0]).scale.set(w, h, 1);
  shadow(group, 0.8, 0.8, 0.6);
  return { group, radius: 0.4 };
}

/** the board's thickness, and half the flesh of a finger (metres) */
const BOARD = 0.008, FLESH = 0.009;

/**
 * Where the palette goes in a hand held palm up: flat on the palm side just clear of the fingers, which grip it from
 * underneath, with its hole where the thumb comes up through that plane. x: from the hole toward the board's far end, away
 * from him; z: up out of the paints.
 */
export function paletteFit({ wrist, fingers }: HandJoints, away = new THREE.Vector3(1, 0, 0.25)) {
  const [thumb, index, , , little] = fingers as [THREE.Vector3[], THREE.Vector3[], THREE.Vector3[], THREE.Vector3[], THREE.Vector3[]];
  const n = index[0]!.clone().sub(wrist).cross(little[0]!.clone().sub(wrist)).normalize();
  if (n.y < 0) n.negate();
  const up = (p: THREE.Vector3) => p.clone().sub(wrist).dot(n);
  const h = Math.max(...fingers.slice(1).flat().map(up)) + FLESH;
  // the first stretch of the thumb that comes up through the board; a thumb that doesn't reach it: under its tip
  let at = thumb.at(-1)!.clone().addScaledVector(n, h - up(thumb.at(-1)!));
  for (let i = 1; i < thumb.length; i++) {
    const a = up(thumb[i - 1]!), b = up(thumb[i]!);
    if (a < h && b >= h) {
      at = thumb[i - 1]!.clone().lerp(thumb[i]!, (h - a) / (b - a));
      break;
    }
  }
  const x = away.clone().addScaledVector(n, -away.dot(n)).normalize();
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, n.clone().cross(x), n));
  return { position: at, quaternion };
}

/** The painter's palette, flat in x y, its paints toward +z; the middle of the thumb hole at the origin. */
function palette(): Prop {
  const group = new THREE.Group();
  const s = new THREE.Shape();
  s.absellipse(0.085, 0, 0.14, 0.105, 0, 2 * Math.PI);
  const hole = new THREE.Path();
  hole.absellipse(0, 0, 0.019, 0.022, 0, 2 * Math.PI, true);
  s.holes.push(hole);
  mesh(group, new THREE.ExtrudeGeometry(s, { depth: BOARD, bevelEnabled: false, curveSegments: 32 }), std('#8a5a28', 0.45));
  for (const [i, c] of ['#e8e0d0', '#d8a020', '#a82818', '#5a2410', '#24502c', '#1c2c60', '#100c0a'].entries()) {
    const a = 2 - i * 0.55;
    mesh(group, new THREE.SphereGeometry(0.016, 10, 8), std(c, 0.3), [0.09 + 0.105 * Math.cos(a), 0.078 * Math.sin(a), BOARD]).scale.z = 0.4;
  }
  contact(group, 'thumbHole', [0, 0, 0], [0, 0, 1]);
  // the thumb bent up through the board, the fingers flat under it
  const grip: Shape = { curl: [[0.9, 0.55, 0.3], [0.06, 0.12, 0.1], [0.08, 0.14, 0.12], [0.1, 0.18, 0.14], [0.14, 0.22, 0.16]], spread: 0.04 };
  return {
    group,
    radius: 0.2,
    grip,
    hold: (hand) => {
      const fit = paletteFit(hand);
      group.position.copy(fit.position);
      group.quaternion.copy(fit.quaternion);
    },
  };
}

/**
 * The brush, between the tips of his thumb and forefinger, in the frame of a right hand (x: little finger to forefinger,
 * y: along the fingers, z: out of the palm).
 */
function brush(): Prop {
  const group = new THREE.Group();
  const shaft = new THREE.Group();
  mesh(shaft, new THREE.CylinderGeometry(0.0055, 0.0035, 0.27, 8), std('#6a2410', 0.3), [0, 0.035, 0]);
  mesh(shaft, new THREE.CylinderGeometry(0.0065, 0.0065, 0.03, 8), std('#c8c8c8', 0.3, 0.9), [0, 0.185, 0]);
  mesh(shaft, new THREE.ConeGeometry(0.008, 0.035, 8), std('#a82818', 0.5), [0, 0.217, 0]);
  shaft.rotation.z = -0.85;
  group.add(shaft);
  // thumb and forefinger closed on it, the others curled out of its way
  const grip: Shape = { curl: [[0.2, 0.2, 0.4], [1.1, 0.5, 0.35], [0.9, 1.1, 0.7], [1, 1.2, 0.8], [1.05, 1.25, 0.8]], spread: -0.15 };
  return {
    group,
    radius: 0.2,
    grip,
    hold: ({ wrist, fingers }) => {
      const y = fingers[2]![0]!.clone().sub(wrist).normalize();
      const x = fingers[1]![0]!.clone().sub(fingers[4]![0]!);
      x.addScaledVector(y, -x.dot(y)).normalize();
      group.position.copy(fingers[0]![3]!).lerp(fingers[1]![3]!, 0.5);
      group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
    },
  };
}

/** where on the model he leans: metres out along its right wing, and its leading edge (tools/blender/plane_pa32.py) */
const LEAN = { x: -3.2, z: 0.77, scale: 1.06, lift: 0 };

/** the wing's upper skin just behind where he leans, metres in the prop (measured on plane.glb) */
export const WING: [number, number, number] = [0, 1.14, -0.18];

/** His Cherokee Six (the hangar): the origin is the point of the wing's leading edge he leans on. */
function plane(): Prop {
  const group = new THREE.Group();
  // (no plane on a failed load; he still stands there)
  if (typeof document !== 'undefined')
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load('/scenes/props/plane.glb', ({ scene }) => {
      scene.scale.setScalar(LEAN.scale);
      scene.position.set(-LEAN.x, 0, -LEAN.z).multiplyScalar(LEAN.scale).setY(LEAN.lift);
      scene.traverse((o) => {
        const m = o as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
        // many of its faces are wound either way
        if (m.isMesh) m.material.side = THREE.DoubleSide;
      });
      group.add(scene);
    });
  const under = new THREE.Group();
  under.position.set(-LEAN.x, 0, -LEAN.z).multiplyScalar(LEAN.scale);
  shadow(under, 5, 7, 0.45);
  group.add(under);
  contact(group, 'elbowL', WING);
  return { group, radius: 0.5, always: true };
}

export const PROPS: Record<string, () => Prop> = { plane,  drum, throne, armchair, stool, desk, easel, palette, brush };
