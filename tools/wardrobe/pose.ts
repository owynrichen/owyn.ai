// The built garments in a pose, computed here as the page skins them: for checking that nothing comes through what lies over it
// while his arms move (tools/wardrobe/build.test.ts). Face mm.
import * as THREE from 'three';
import { ArmRig, type ArmsPose } from '../../src/arms.ts';
import { Gestures, GESTURES, type Gesture } from '../../src/gesture.ts';
import { bone } from '../../src/rig.ts';
import { SHARES, type TrunkPose } from '../../src/torso.ts';
import { BONES, PARENTS, type fit, type V } from './fit.ts';
import { merge, type Mesh } from './geo.ts';
import type { Part } from './glb.ts';

type Fit = Awaited<ReturnType<typeof fit>>;

/** the arms' poses to go through: at rest, listening and every gesture, with one hand and with both */
export function sweep(): Record<string, ArmsPose> {
  const pose = (force: Gestures['force'], state: 'idle' | 'hearing' = 'idle') => {
    const g = new Gestures(() => 0.5);
    g.force = force;
    return g.update(0, { state, speech: null, reduced: true });
  };
  return {
    rest: pose(null),
    listen: pose(null, 'hearing'),
    ...Object.fromEntries(GESTURES.flatMap((gesture: Gesture) => (['right', 'both'] as const).map((hand) => [`${gesture} ${hand}`, pose({ gesture, hand, count: 3 })]))),
  };
}

const DEG = Math.PI / 180;
/** the trunk at the ends of what it does by itself and in the scenes' poses (src/torso.ts, config/poses.json) */
export const BENDS: Record<string, TrunkPose> = {
  forward: { pitch: 13 * DEG, yaw: 0, roll: 0, lift: [0, 0], fwd: [0.05, 0.05] },
  back: { pitch: -8 * DEG, yaw: 0, roll: 0, lift: [0.07, 0.07], fwd: [0, 0] },
  left: { pitch: 3 * DEG, yaw: 14 * DEG, roll: 7 * DEG, lift: [0.07, 0], fwd: [0.05, -0.05] },
  reach: { pitch: 6 * DEG, yaw: 16 * DEG, roll: -3 * DEG, lift: [-0.02, 0.13], fwd: [-0.12, 0.2] },
  right: { pitch: 3 * DEG, yaw: -14 * DEG, roll: -7 * DEG, lift: [0, 0.07], fwd: [-0.05, 0.05] },
};

/** the body's bones with its arms in `pose`: what takes a garment's points there */
export function poser(f: Fit) {
  const bones = BONES.map((name) => Object.assign(new THREE.Bone(), { name: bone(name) }));
  const at = (i: number) => new THREE.Vector3(...((f.boneAt as Record<string, V>)[BONES[i]!.replace('.', '')] ?? [0, 0, 0]));
  bones.forEach((b, i) => {
    const up = PARENTS[i] ? BONES.indexOf(PARENTS[i]!) : -1;
    b.position.copy(at(i));
    if (up >= 0) b.position.sub(at(up)), bones[up]!.add(b);
  });
  const root = bones[0]!;
  const rig = ArmRig.of(bones, (v) => v, f.shirt.P)!;
  return (pose: ArmsPose, trunk?: TrunkPose) => {
    rig.apply({ ...pose, lift: trunk?.lift, fwd: trunk?.fwd });
    // the spine over hips that stand still, as src/torso.ts shares the bend out
    const chest = new THREE.Quaternion().setFromEuler(new THREE.Euler(trunk?.pitch ?? 0, trunk?.yaw ?? 0, trunk?.roll ?? 0, 'YXZ')), up = new THREE.Quaternion();
    ['root', 'spine', 'chest'].forEach((n, i) => {
      const now = new THREE.Quaternion().slerp(chest, SHARES[i]!);
      bones[BONES.indexOf(n)]!.quaternion.copy(up).invert().multiply(now);
      up.copy(now);
    });
    root.updateMatrixWorld(true);
    const moves = bones.map((b, i) => b.matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(at(i).negate())));
    const v = new THREE.Vector3(), sum = new THREE.Vector3();
    return (...parts: Part[]): Mesh =>
      merge(...parts.map((p) => ({
        F: p.mesh.F,
        P: p.mesh.P.map((q, i) => {
          sum.set(0, 0, 0);
          let total = 0;
          p.W![i]!.forEach((w, b) => {
            if (w) sum.addScaledVector(v.set(...q).applyMatrix4(moves[b]!), w), (total += w);
          });
          return sum.divideScalar(total).toArray() as V;
        }),
      })));
  };
}
