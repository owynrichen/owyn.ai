// The fire in the bridge room's oil drum (owyn-wkk.26, owyn-wkk.41): tongues of flame from moving noise, a glow round
// them, rising embers and smoke lit from below, drawn into the room's picture before it is blurred; the heat shimmer the
// blur adds above the drum; and the flicker the room's surfaces and the lights on his face follow. With reduced motion
// the flames move slowly, there is no shimmer and the light is steady. See docs/architecture/client.md "Rooms".
import * as THREE from 'three';

// A fire's flicker is strongest slow and falls off with frequency: three slow swings carry it, and the quick ones are too
// small to count as flashes (WCAG 2.3.1: fewer than 3 a second of 10 % or more).
const WAVES: [hz: number, amplitude: number, phase: number][] = [
  [0.37, 0.06, 0.7], [0.93, 0.055, 2.1], [1.7, 0.035, 4.4], [3.9, 0.016, 1.3], [6.8, 0.01, 5.2], [11.3, 0.006, 3.3],
];

/** how bright the fire is at `t` seconds, around 1 (0.82 to 1.18) */
export const flicker = (t: number) => WAVES.reduce((sum, [hz, a, p]) => sum + a * Math.sin(2 * Math.PI * hz * t + p), 1);

const EMBERS = 48;
const SMOKE = 14;

const NOISE = `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) { return 0.55 * noise(p) + 0.3 * noise(p * 2.1 + 7.3) + 0.15 * noise(p * 4.3 + 19.1); }`;

const QUAD_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// noise that rises and is pushed about by more noise, cut to a teardrop: hot and yellow at the root, red where it frays
const FLAME = `
uniform float time;
uniform float seed;
varying vec2 vUv;
${NOISE}
void main() {
  float x = (vUv.x - 0.5) * 2.0;
  float y = vUv.y;
  vec2 q = vec2(x * 1.6 + seed, y * 2.2 - time * 2.6);
  float warp = fbm(q * 1.3 + vec2(0.0, -time * 0.9)) - 0.5;
  x += warp * (0.25 + 0.9 * y);
  float n = fbm(vec2(x * 2.8 + seed, y * 3.2 - time * 3.7) + warp * 1.5);
  float shape = 1.0 - abs(x) / max(0.08, 1.0 - y * 0.85);
  float heat = shape * 0.9 + (n - 0.5) * 1.7 - y * 0.85 + 0.2;
  heat *= smoothstep(0.0, 0.1, y) * smoothstep(1.0, 0.75, y);
  float a = smoothstep(0.05, 0.4, heat);
  vec3 colour = mix(vec3(0.55, 0.03, 0.0), vec3(1.0, 0.34, 0.02), smoothstep(0.1, 0.45, heat));
  colour = mix(colour, vec3(1.0, 0.78, 0.28), smoothstep(0.45, 0.75, heat));
  colour = mix(colour, vec3(1.0, 0.96, 0.75), smoothstep(0.8, 1.05, heat));
  gl_FragColor = vec4(colour * a * 0.68, 1.0);
}`;

const GLOW = `
uniform float power;
varying vec2 vUv;
void main() {
  float d = length((vUv - 0.5) * vec2(2.0, 2.0));
  float a = max(0.0, 1.0 - d);
  gl_FragColor = vec4(vec3(1.0, 0.36, 0.06) * a * a * a * 0.42 * power, 1.0);
}`;

/** points that rise from the drum and start again: embers, or (`smoke`) big soft puffs lit orange near the fire */
const puffs = (count: number, smoke: boolean, time: { value: number }, height: { value: number }) => {
  const seeds = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) seeds.set([(i * 0.618034) % 1, (i * 0.414214 + 0.3) % 1, (i * 0.732051 + 0.1) % 1], i * 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: { time, height },
    userData: { points: smoke ? 'smoke' : 'ember' }, // for the node material (src/tsl/fire.ts)
    transparent: true,
    depthWrite: false,
    blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending,
    vertexShader: `
uniform float time;
uniform float height;
varying float vFade;
varying float vLife;
varying vec2 vSeed;
void main() {
  float life = fract(time * ${smoke ? '0.09' : '0.42'} * (0.6 + 0.8 * position.y) + position.x);
  vec3 p = vec3((position.y - 0.5) * 0.24, life * ${smoke ? '1.15' : '1.0'} * (0.55 + 0.6 * position.z) + ${smoke ? '0.28' : '0.05'}, (position.z - 0.5) * 0.18);
  // embers swirl; smoke drifts off and spreads
  p.x += sin(time * ${smoke ? '0.7' : '3.1'} + position.z * 20.0 + life * 7.0) * ${smoke ? '0.09' : '0.08'} * life + ${smoke ? '0.22 * life * life' : '(position.z - 0.5) * 0.25 * life'};
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = ${smoke ? '(0.13 + 0.42 * life)' : '0.022 * (1.0 - 0.6 * life)'} * height * projectionMatrix[1][1] * 0.5 / -mv.z;
  vFade = ${smoke ? 'smoothstep(0.0, 0.2, life) * (1.0 - life)' : '(1.0 - life) * (0.75 + 0.25 * sin(time * 9.0 + position.x * 40.0))'};
  vLife = life;
  vSeed = position.xy * 17.0;
}`,
    fragmentShader: `
uniform float time;
varying float vFade;
varying float vLife;
varying vec2 vSeed;
${smoke ? NOISE : ''}
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  ${smoke
    ? `float a = smoothstep(1.0, 0.1, d) * smoothstep(0.25, 0.75, fbm(gl_PointCoord * 3.0 + vSeed + vec2(0.0, time * 0.15))) * vFade;
  // lit from below: warm underneath and close to the fire, cold grey higher up
  float lit = max(0.0, 1.0 - vLife * 1.8) * (0.4 + 0.6 * gl_PointCoord.y);
  gl_FragColor = vec4(mix(vec3(0.09, 0.085, 0.095), vec3(0.55, 0.22, 0.07), lit), a * 0.75);`
    : `float a = smoothstep(1.0, 0.3, d) * vFade;
  gl_FragColor = vec4(mix(vec3(1.0, 0.66, 0.2), vec3(0.8, 0.12, 0.0), vLife), a);`}
}`,
  });
  const points = new THREE.Points(g, m);
  points.frustumCulled = false;
  return points;
};

export class Fire {
  readonly group = new THREE.Group();
  private time = { value: 0 };
  private height = { value: 1 };
  private power = { value: 1 };

  /** `at`: the drum's mouth, in the room's coordinates */
  constructor(at: [number, number, number]) {
    this.group.position.set(...at);
    const quad = (width: number, height: number, lift: number) => new THREE.PlaneGeometry(width, height).translate(0, height / 2 + lift, 0);
    const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
    const glow = new THREE.Mesh(quad(1.1, 1, -0.33), new THREE.ShaderMaterial({ uniforms: { power: this.power }, vertexShader: QUAD_VERTEX, fragmentShader: GLOW, userData: { fire: 'glow' }, ...additive }));
    glow.position.z = -0.05;
    this.group.add(glow);
    // a broad low sheet behind, a tall one in the middle, a small one in front
    for (const [x, z, width, height, seed] of [[-0.01, -0.07, 0.42, 0.4, 1.7], [0.02, 0, 0.3, 0.58, 5.3], [-0.05, 0.06, 0.24, 0.3, 9.1]] as const) {
      const flame = new THREE.Mesh(quad(width, height, -0.05), new THREE.ShaderMaterial({ uniforms: { time: this.time, seed: { value: seed } }, vertexShader: QUAD_VERTEX, fragmentShader: FLAME, userData: { fire: 'flame' }, ...additive }));
      flame.position.set(x, 0, z);
      this.group.add(flame);
    }
    this.group.add(puffs(SMOKE, true, this.time, this.height), puffs(EMBERS, false, this.time, this.height));
  }

  /** `height`: of the picture being drawn, in pixels; `calm`: reduced motion (the caller slows `t` too) */
  update(t: number, height: number, calm = false) {
    this.time.value = t;
    this.height.value = height;
    this.power.value = calm ? 1 : flicker(t);
  }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    });
  }
}
