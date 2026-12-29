// The circus room's light show (owyn-wkk.43): running bulbs on the arch, the ring curb and two strings, coloured
// spotlights that sweep the tent and a follow-spot, and the colours that fall on him. Drawn into the room's picture before
// the blur; no three.js lights. Nothing flashes more than CHASE_HZ times a second (WCAG 2.3.1 allows 3), and with reduced
// motion all of it holds still. See docs/architecture/client.md "Rooms".
import * as THREE from 'three';
import type { RoomPatch } from './roomview';

/** how often a bulb comes round to full, per second */
export const CHASE_HZ = 1.2;

/** how bright bulb `i` of a chasing string is at `t` seconds (0.3-1); every third is lit and the lit ones travel */
export const bulbLevel = (i: number, t: number, hz = CHASE_HZ) => 0.3 + 0.7 * (0.5 + 0.5 * Math.cos(2 * Math.PI * (i / 3 - t * hz))) ** 3;

// y up, the origin between his eyes, -z away from him; ARCH and RING as in tools/blender/rooms.py
const ARCH = { z: -2.2, y: -0.35, r: 0.98 };
const RING = { z: -3, r: 2.9, top: -0.98 };
const FLOOR = -1.3;

type Bulb = { at: [number, number, number]; colour: number; size: number; index: number; hz: number };

export function bulbs(): Bulb[] {
  const all: Bulb[] = [];
  const add = (points: [number, number, number][], colours: number[], size: number, hz: number) => points.forEach((at, index) => all.push({ at, colour: colours[index % colours.length]!, size, index, hz }));
  const arch: [number, number, number][] = [];
  const z = ARCH.z + 0.07;
  for (let y = FLOOR + 0.1; y < ARCH.y; y += 0.11) arch.push([-ARCH.r, y, z]);
  for (let i = 0; i <= 28; i++) arch.push([-ARCH.r * Math.cos((Math.PI * i) / 28), ARCH.y + ARCH.r * Math.sin((Math.PI * i) / 28), z]);
  for (let y = ARCH.y - 0.11; y > FLOOR + 0.1; y -= 0.11) arch.push([ARCH.r, y, z]);
  add(arch, [0xffc46a], 0.05, CHASE_HZ);
  const ring: [number, number, number][] = [];
  for (let i = 0; i <= 72; i++) {
    const a = ((-10 + (200 * i) / 72) * Math.PI) / 180;
    ring.push([(RING.r - 0.03) * Math.cos(a), RING.top + 0.03, RING.z - (RING.r - 0.03) * Math.sin(a)]);
  }
  add(ring, [0xffe2a0, 0xff6a50, 0xffe2a0], 0.07, CHASE_HZ);
  // strings slung across the tent, above him
  for (const [depth, height, sag] of [[5.4, 1.28, 0.34], [8.2, 1.75, 0.5]] as const) {
    const string: [number, number, number][] = [];
    for (let i = 0; i <= 40; i++) {
      const u = i / 40;
      string.push([-4.2 + 8.4 * u, height - sag * Math.abs(Math.sin(2 * Math.PI * u)), -depth]);
    }
    add(string, [0xff5048, 0xffd040, 0x50e070, 0x50a0ff, 0xe060ff], 0.085, 0.6);
  }
  return all;
}

export type Spot = { colour: number; from: [number, number, number]; aim: [number, number, number]; swing: [number, number]; period: number; phase: number };

export const SPOTS: Spot[] = [
  { colour: 0xff2a20, from: [-3, 2.1, -5.5], aim: [0.2, -1, -6], swing: [2.2, 1.2], period: 9, phase: 0 },
  { colour: 0x2a58ff, from: [3, 2.1, -5.5], aim: [-0.2, -0.8, -6.5], swing: [2.4, 1.4], period: 11, phase: 2 },
  { colour: 0x20d860, from: [-1.6, 2.7, -8], aim: [-1.6, -0.5, -9.5], swing: [2, 1.6], period: 13, phase: 4 },
  { colour: 0xd040ff, from: [1.8, 2.7, -8], aim: [1.6, -0.2, -9.5], swing: [2, 1.4], period: 8, phase: 1 },
];
// the follow-spot: down from high on the left to where he stands
const FOLLOW: Spot = { colour: 0xfff0d0, from: [-1.5, 2, -1.6], aim: [0, -0.5, -0.4], swing: [0.04, 0], period: 7, phase: 0 };

/** where a spot points at `t` seconds */
export const spotAim = (s: Spot, t: number, out = new THREE.Vector3()) => {
  const w = (2 * Math.PI * t) / s.period + s.phase;
  return out.set(s.aim[0] + s.swing[0] * Math.sin(w), s.aim[1] + s.swing[1] * 0.5 * Math.sin(w * 2), s.aim[2] + s.swing[1] * Math.cos(w));
};

// what falls on him: each light drifts through its colours, one step every few seconds
const ON_HIM: Record<'fill' | 'rim' | 'rim2', { colours: THREE.Color[]; mix: number; step: number }> = {
  fill: { colours: [0xffc0a0, 0xc0c8ff, 0xffd8a0, 0xe8c0ff].map((c) => new THREE.Color(c)), mix: 0.5, step: 4.5 },
  rim: { colours: [0xff4030, 0xffb020, 0xd040ff, 0xff3080].map((c) => new THREE.Color(c)), mix: 1, step: 3.5 },
  rim2: { colours: [0x3060ff, 0x20d870, 0x30c0ff, 0x8040ff].map((c) => new THREE.Color(c)), mix: 1, step: 4 },
};

/** the colour of one of his lights at `t` seconds, mixed into `into` */
export function showLight(id: keyof typeof ON_HIM, t: number, into: THREE.Color) {
  const { colours, mix, step } = ON_HIM[id];
  const at = t / step, i = Math.floor(at), f = THREE.MathUtils.smoothstep(at - i, 0.4, 1);
  return into.lerp(colours[i % colours.length]!.clone().lerp(colours[(i + 1) % colours.length]!, f), mix);
}

const BULB_VERTEX = `
attribute vec3 colour;
attribute vec3 bulb; // size, place in its string, turns a second
uniform float time;
uniform float steady;
uniform float height;
varying vec3 vColour;
varying float vLevel;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  // as bulbLevel()
  float wave = 0.5 + 0.5 * cos(6.2831853 * (bulb.y / 3.0 - time * bulb.z));
  vLevel = mix(0.3 + 0.7 * wave * wave * wave, 0.75, steady);
  vColour = colour;
  gl_PointSize = bulb.x * height * projectionMatrix[1][1] * 0.5 / -mv.z;
}`;

const BULB = `
uniform float level;
varying vec3 vColour;
varying float vLevel;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float core = smoothstep(0.5, 0.3, d);
  float halo = max(0.0, 1.0 - d);
  vec3 lit = vColour * (core * 1.2 + halo * halo * 0.6) * vLevel + vec3(core * max(0.0, vLevel - 0.6));
  gl_FragColor = vec4(lit * level, 1.0);
}`;

const BEAM_VERTEX = `
varying float vAlong;
varying float vEdge;
void main() {
  vAlong = -position.z;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vEdge = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`;

const BEAM = `
uniform vec3 colour;
uniform float strength;
varying float vAlong;
varying float vEdge;
void main() {
  gl_FragColor = vec4(colour * strength * vEdge * vEdge * (1.0 - 0.75 * vAlong), 1.0);
}`;

export class Show {
  readonly group = new THREE.Group();
  private time = { value: 0 };
  private steady = { value: 0 };
  private height = { value: 1 };
  private level = { value: 1 };
  private beams: THREE.Mesh<THREE.ConeGeometry, THREE.ShaderMaterial>[] = [];
  // for the pools of colour on the set: each spot's place and direction (world) and colour
  private from = SPOTS.map(() => new THREE.Vector3());
  private along = SPOTS.map(() => new THREE.Vector3());
  private aim = new THREE.Vector3();

  constructor() {
    const all = bulbs();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(all.flatMap((b) => b.at), 3));
    geometry.setAttribute('colour', new THREE.Float32BufferAttribute(all.flatMap((b) => new THREE.Color(b.colour).convertLinearToSRGB().toArray()), 3));
    geometry.setAttribute('bulb', new THREE.Float32BufferAttribute(all.flatMap((b) => [b.size, b.index, b.hz]), 3));
    const points = new THREE.Points(geometry, new THREE.ShaderMaterial({ uniforms: { time: this.time, steady: this.steady, height: this.height, level: this.level }, vertexShader: BULB_VERTEX, fragmentShader: BULB, userData: { points: 'bulb' }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    points.frustumCulled = false;
    this.group.add(points);
    // a cone from its tip, pointing down -z so lookAt aims it
    const cone = new THREE.ConeGeometry(0.16, 1, 20, 1, true);
    cone.translate(0, -0.5, 0).rotateX(Math.PI / 2);
    for (const s of [...SPOTS, FOLLOW]) {
      const material = new THREE.ShaderMaterial({ uniforms: { colour: { value: new THREE.Color(s.colour).convertLinearToSRGB() }, strength: { value: s === FOLLOW ? 0.09 : 0.2 } }, vertexShader: BEAM_VERTEX, fragmentShader: BEAM, userData: { fire: 'beam' }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
      const beam = new THREE.Mesh(cone, material);
      beam.position.set(...s.from);
      beam.frustumCulled = false;
      this.beams.push(beam);
      this.group.add(beam);
    }
  }

  /** the spots' pools of colour on the set's own material (the baked picture, brightened where they point) */
  tint(material: THREE.MeshBasicMaterial) {
    const n = SPOTS.length;
    const spotColour = SPOTS.map((s) => new THREE.Color(s.colour));
    // replaces the firelight's patch, as the line below does
    material.userData.roomPatch = { spotFrom: this.from, spotAlong: this.along, spotColour } satisfies RoomPatch;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.spotFrom = { value: this.from };
      shader.uniforms.spotAlong = { value: this.along };
      shader.uniforms.spotColour = { value: spotColour };
      shader.vertexShader = `varying vec3 vAt;\n${shader.vertexShader}`.replace('#include <project_vertex>', '#include <project_vertex>\nvAt = (modelMatrix * vec4(position, 1.0)).xyz;');
      shader.fragmentShader = `uniform vec3 spotFrom[${n}];\nuniform vec3 spotAlong[${n}];\nuniform vec3 spotColour[${n}];\nvarying vec3 vAt;\n${shader.fragmentShader}`.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
for (int i = 0; i < ${n}; i++) {
  float inBeam = smoothstep(0.975, 0.993, dot(normalize(vAt - spotFrom[i]), spotAlong[i]));
  diffuseColor.rgb += spotColour[i] * inBeam * (diffuseColor.rgb * 1.6 + 0.035);
}`,
      );
    };
  }

  dim(level: number) {
    this.level.value = level;
  }

  /** `height`: of the picture being drawn, in pixels; `eye`: where the room's origin is in the world */
  update(t: number, height: number, eye: THREE.Vector3, still: boolean) {
    this.time.value = t;
    this.steady.value = still ? 1 : 0;
    this.height.value = height;
    [...SPOTS, FOLLOW].forEach((s, i) => {
      const beam = this.beams[i]!;
      spotAim(s, t, this.aim);
      const length = this.aim.distanceTo(beam.position) * 1.1;
      // lookAt takes a world point
      beam.lookAt(this.aim.add(eye));
      beam.scale.set(length, length, -length);
      if (i < SPOTS.length) {
        this.from[i]!.copy(beam.position).add(eye);
        this.along[i]!.copy(this.aim).sub(this.from[i]!).normalize();
      }
    });
  }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    });
  }
}
