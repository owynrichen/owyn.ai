// The legs under him (docs/art/body-spec.md, section 17): their own small skeleton for the trousers and shoes, the slow
// shifting of his weight with the feet planted, and the shadow under his shoes. Positions are world metres with the head at rest.
import * as THREE from 'three';

/** the bones, as tools/wardrobe/fit.ts names them (three.js drops the dots) */
export const LEG_BONES = ['hips', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];
const PARENT = [-1, 0, 1, 2, 0, 4, 5];

export type Shift = { x: number; y: number; roll: number };
export const STILL: Shift = { x: 0, y: 0, roll: 0 };

/** how far his hips go to one side (metres), and how long he stays */
const REACH = 0.014, HOLD = [7, 16] as const, TAKES = 2.2;

/** Where his weight is: now on one leg, now on the other or on both. */
export class Stance {
  private from = 0;
  private to = 0;
  private t = TAKES;
  private wait = 5;
  constructor(private random: () => number = Math.random) {}
  update(dt: number, still: boolean): Shift {
    if (still) return STILL;
    this.wait -= dt;
    if (this.wait <= 0) {
      this.from = this.at();
      // usually over to the other leg, sometimes back to both
      const side = this.to > 0 ? -1 : this.to < 0 ? 1 : this.random() < 0.5 ? -1 : 1;
      this.to = this.to && this.random() < 0.25 ? 0 : side * (0.6 + 0.4 * this.random());
      this.t = 0;
      this.wait = HOLD[0] + (HOLD[1] - HOLD[0]) * this.random();
    }
    this.t += dt;
    const w = this.at();
    // the hip over the standing leg is a little higher, and he is a little shorter than standing to attention
    return { x: REACH * w, y: -0.003 * Math.min(Math.abs(w) * 2, 1), roll: 0.02 * w };
  }
  private at() {
    const k = Math.min(this.t / TAKES, 1);
    return this.from + (this.to - this.from) * k * k * (3 - 2 * k);
  }
}

export class LegRig {
  readonly group = new THREE.Group();
  readonly skeleton: THREE.Skeleton;
  private readonly rest: THREE.Vector3[];
  private readonly shadows: THREE.Mesh[] = [];

  /** `joints`: LEG_BONES' places at rest */
  constructor(joints: THREE.Vector3[]) {
    this.rest = joints.map((j) => j.clone());
    this.group.name = 'leg-rig';
    this.group.matrixAutoUpdate = false;
    const bones = LEG_BONES.map((name, i) => {
      const b = new THREE.Bone();
      b.name = name;
      b.position.copy(joints[i]!).sub(PARENT[i]! < 0 ? new THREE.Vector3() : joints[PARENT[i]!]!);
      return b;
    });
    bones.forEach((b, i) => (PARENT[i]! < 0 ? this.group : bones[PARENT[i]!]!).add(b));
    this.skeleton = new THREE.Skeleton(bones, joints.map((j) => new THREE.Matrix4().makeTranslation(-j.x, -j.y, -j.z)));
  }

  /** A soft shadow where the soles meet the floor at height `y`: darkest under each shoe, fainter round both. */
  shadow(y: number) {
    for (const m of this.shadows.splice(0)) {
      m.removeFromParent();
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    const blob = (x: number, z: number, wide: number, deep: number, dark: number) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(wide, deep).rotateX(-Math.PI / 2),
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          uniforms: { dark: { value: dark } },
          vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
          fragmentShader: 'uniform float dark; varying vec2 vUv; void main() { float d = length(vUv - 0.5) * 2.0; gl_FragColor = vec4(0.0, 0.0, 0.0, dark * pow(max(1.0 - d, 0.0), 1.6)); }',
        }),
      );
      m.name = 'contact-shadow';
      m.position.set(x, y, z);
      m.renderOrder = -1;
      this.group.add(m);
      this.shadows.push(m);
    };
    const [l, r] = [this.rest[3]!, this.rest[6]!];
    for (const a of [l, r]) blob(a.x, a.z + 0.07, 0.26, 0.46, 0.85);
    blob((l.x + r.x) / 2, l.z + 0.04, 1.1, 0.8, 0.45);
  }

  /** Hips moved and tipped by `s`, the knees giving so that the ankles stay where they are. */
  pose(s: Shift) {
    const bones = this.skeleton.bones;
    const hips = bones[0]!;
    hips.position.copy(this.rest[0]!).add(tmp.set(s.x, s.y, 0));
    hips.quaternion.setFromAxisAngle(FWD, s.roll);
    for (const first of [1, 4]) {
      const [h0, k0, a0] = [this.rest[first]!, this.rest[first + 1]!, this.rest[first + 2]!];
      const hip = h0.clone().sub(this.rest[0]!).applyQuaternion(hips.quaternion).add(hips.position);
      const knee = solveKnee(hip, a0, h0, k0);
      const thigh = new THREE.Quaternion().setFromUnitVectors(k0.clone().sub(h0).normalize(), knee.clone().sub(hip).normalize());
      const shin = new THREE.Quaternion().setFromUnitVectors(a0.clone().sub(k0).normalize(), a0.clone().sub(knee).normalize());
      bones[first]!.quaternion.copy(hips.quaternion).invert().multiply(thigh);
      bones[first + 1]!.quaternion.copy(thigh).invert().multiply(shin);
      bones[first + 2]!.quaternion.copy(shin).invert();
    }
  }
}

const tmp = new THREE.Vector3(), FWD = new THREE.Vector3(0, 0, 1);

/** The knee between `hip` and `ankle`, bent the way it is at rest (`h0`, `k0`), with the rest's bone lengths. */
export function solveKnee(hip: THREE.Vector3, ankle: THREE.Vector3, h0: THREE.Vector3, k0: THREE.Vector3): THREE.Vector3 {
  const upper = k0.distanceTo(h0), lower = ankle.distanceTo(k0);
  const to = ankle.clone().sub(hip), d = Math.min(to.length(), upper + lower - 1e-6);
  to.normalize();
  const along = (upper * upper - lower * lower + d * d) / (2 * d);
  const out = k0.clone().sub(h0);
  out.z += 1e-4; // a straight leg bends forwards
  out.addScaledVector(to, -out.dot(to)).normalize();
  return hip.clone().addScaledVector(to, along).addScaledVector(out, Math.sqrt(Math.max(upper * upper - along * along, 0)));
}
