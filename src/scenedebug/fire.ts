// The fire in the bridge room's oil drum (owyn-wkk.26): flames, embers and a little smoke, drawn into the room's
// picture before it is blurred, and the flicker the room's surfaces and the lights on his face follow.
import * as THREE from 'three';

/** how bright the fire is at `t` seconds, around 1 (0.8 to 1.2) */
export const flicker = (t: number) => 1 + 0.09 * Math.sin(t * 9.1) + 0.06 * Math.sin(t * 15.7 + 1.3) + 0.05 * Math.sin(t * 4.3 + 0.7);

const EMBERS = 36;
const SMOKE = 5;

const FLAME_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FLAME = `
uniform float time;
varying vec2 vUv;
void main() {
  float x = (vUv.x - 0.5) * 2.0;
  float y = vUv.y;
  x += 0.22 * y * sin(y * 7.0 - time * 8.0) + 0.1 * y * sin(y * 15.0 - time * 13.0 + 2.0);
  float tongues = 0.55 + 0.25 * sin(x * 7.0 + time * 5.0) + 0.2 * sin(x * 13.0 - time * 7.0);
  float body = smoothstep(1.0, 0.2, abs(x) / (1.05 - y * 0.8)) * smoothstep(tongues, 0.0, y - 0.1) * smoothstep(0.0, 0.12, y);
  vec3 colour = mix(vec3(0.9, 0.12, 0.01), vec3(1.0, 0.62, 0.16), body * (1.0 - y));
  gl_FragColor = vec4(colour * body * 1.5, 1.0);
}`;

/** points that rise from the drum and start again; `smoke` ones are big, soft and faint */
const puffs = (count: number, smoke: boolean, time: { value: number }, height: { value: number }) => {
  const seeds = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) seeds.set([(i * 0.618034) % 1, (i * 0.414214 + 0.3) % 1, (i * 0.732051 + 0.1) % 1], i * 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: { time, height },
    transparent: true,
    depthWrite: false,
    blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending,
    vertexShader: `
uniform float time;
uniform float height;
varying float vFade;
void main() {
  float life = fract(time * ${smoke ? '0.11' : '0.38'} * (0.7 + 0.6 * position.y) + position.x);
  vec3 p = vec3((position.y - 0.5) * 0.22, life * ${smoke ? '0.75' : '0.8'} + ${smoke ? '0.2' : '0.02'}, (position.z - 0.5) * 0.18);
  p.x += sin(time * 1.7 + position.z * 20.0) * 0.07 * life ${smoke ? '+ 0.12 * life' : ''};
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = ${smoke ? '(0.1 + 0.28 * life)' : '0.016'} * height * projectionMatrix[1][1] * 0.5 / -mv.z;
  vFade = ${smoke ? 'smoothstep(0.0, 0.25, life) * (1.0 - life)' : '(1.0 - life) * (0.6 + 0.4 * sin(time * 20.0 + position.x * 40.0))'};
}`,
    fragmentShader: `
varying float vFade;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, ${smoke ? '0.0' : '0.4'}, d) * vFade;
  gl_FragColor = ${smoke ? 'vec4(0.05, 0.035, 0.03, a * 0.3)' : 'vec4(vec3(3.0, 1.0, 0.2), a)'};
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
  private flames: THREE.Mesh[] = [];

  /** `at`: the drum's mouth, in the room's coordinates */
  constructor(at: [number, number, number]) {
    this.group.position.set(...at);
    const geometry = new THREE.PlaneGeometry(0.34, 0.36);
    geometry.translate(0, 0.14, 0);
    const material = new THREE.ShaderMaterial({ uniforms: { time: this.time }, vertexShader: FLAME_VERTEX, fragmentShader: FLAME, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    for (const [x, z, s] of [[-0.04, -0.03, 1], [0.06, 0.02, 0.75]] as const) {
      const flame = new THREE.Mesh(geometry, material);
      flame.position.set(x, -0.03, z);
      flame.scale.setScalar(s);
      this.flames.push(flame);
      this.group.add(flame);
    }
    this.group.add(puffs(SMOKE, true, this.time, this.height), puffs(EMBERS, false, this.time, this.height));
  }

  /** `height`: of the picture being drawn, in pixels */
  update(t: number, height: number) {
    this.time.value = t;
    this.height.value = height;
    this.flames[0]!.scale.y = flicker(t);
    this.flames[1]!.scale.y = 0.75 * flicker(t + 2.1);
  }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    });
  }
}
