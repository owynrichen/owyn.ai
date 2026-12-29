import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { LegRig, solveKnee, Stance, STILL } from './legs';
import { bone } from './rig';

const v = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);
const joints = () => [v(0, -0.7), v(0.11, -0.7), v(0.12, -1.11, 0.03), v(0.125, -1.56), v(0.13, -1.61, 0.16), v(-0.11, -0.7), v(-0.12, -1.11, 0.03), v(-0.125, -1.56), v(-0.13, -1.61, 0.16)];
const NAMES = ['hips', 'thighL', 'shinL', 'footL', 'toeL', 'thighR', 'shinR', 'footR', 'toeR'];
/** a bare lower skeleton: the rig and the group its hips are in */
const lower = () => {
  const at = joints(), up = [-1, 0, 1, 2, 3, 0, 5, 6, 7];
  const bones = NAMES.map((n) => Object.assign(new THREE.Bone(), { name: bone(n) }));
  const root = new THREE.Group();
  bones.forEach((b, i) => {
    b.position.copy(at[i]!).sub(up[i]! < 0 ? v(0, 0) : at[up[i]!]!);
    (up[i]! < 0 ? root : bones[up[i]!]!).add(b);
  });
  const rig = new LegRig(bones);
  root.add(rig.group);
  return { rig, root };
};

const seeded = () => {
  let s = 11;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};

describe('Stance', () => {
  test('shifts his weight from side to side and steps now and then, without jumps and within bounds', () => {
    const stance = new Stance(seeded());
    let was = stance.update(1 / 60, false), least = 0, most = 0, steps = 0, up = false, wide = 0, heel = 0;
    for (let i = 0; i < 60 * 180; i++) {
      const s = stance.update(1 / 60, false);
      [least, most] = [Math.min(least, s.x), Math.max(most, s.x)];
      expect(Math.abs(s.x - was.x)).toBeLessThan(0.0025);
      expect(s.y).toBeLessThanOrEqual(0);
      s.feet.forEach((f, k) => {
        const g = was.feet[k]!;
        // a foot only travels while it is off the floor or on its toes
        expect(Math.hypot(f.x - g.x, f.z - g.z)).toBeLessThan(f.lift > 0 || f.heel > 0 ? 0.008 : 0.0005);
        expect(Math.abs(f.heel - g.heel)).toBeLessThan(0.04);
        heel = Math.max(heel, f.heel);
      });
      const lifted = s.feet.some((f) => f.lift > 0.02);
      if (lifted && !up) steps++;
      up = lifted;
      // never both feet off the floor
      expect(Math.min(s.feet[0].lift, s.feet[1].lift)).toBe(0);
      wide = Math.max(wide, s.feet[0].x - s.feet[1].x);
      was = s;
    }
    expect(least).toBeLessThan(-0.02);
    expect(most).toBeGreaterThan(0.02);
    expect(Math.max(-least, most)).toBeLessThan(0.1);
    expect(steps).toBeGreaterThan(8);
    expect(steps).toBeLessThan(40);
    expect(wide).toBeGreaterThan(0.05);
    expect(wide).toBeLessThan(0.18);
    expect(heel).toBeGreaterThan(0.2);
  });
  test('stands still when asked', () => {
    expect(new Stance().update(20, true)).toEqual(STILL);
  });
});

describe('LegRig', () => {
  const foot = { x: 0, z: 0, yaw: 0, lift: 0, heel: 0 };
  const world = (root: THREE.Object3D, name: string) => root.getObjectByName(bone(name))!;
  const at = (root: THREE.Object3D, name: string) => world(root, name).getWorldPosition(new THREE.Vector3());

  test('planted feet stay where they are while the hips move', () => {
    const { rig, root } = lower();
    for (const x of [0, 0.04, -0.04]) {
      const by = rig.pose({ ...STILL, x, y: -0.02, roll: x, yaw: x });
      root.updateMatrixWorld(true);
      for (const [name, i] of [['footL', 3], ['footR', 7]] as const) {
        expect(at(root, name).distanceTo(joints()[i]!)).toBeLessThan(0.0025);
        expect(world(root, name).getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion())).toBeLessThan(1e-3);
      }
      expect(at(root, 'hips').x).toBeCloseTo(by.x, 6);
    }
  });
  test('a foot goes where it is put, a raised heel leaves the ball of the foot, and the hips come down to reach', () => {
    const { rig, root } = lower();
    rig.shadow(-1.645);
    const by = rig.pose({ ...STILL, feet: [{ ...foot, x: 0.2 }, { ...foot, heel: 0.3 }] });
    root.updateMatrixWorld(true);
    expect(at(root, 'footL').distanceTo(joints()[3]!.clone().add(v(0.2, 0)))).toBeLessThan(0.0025);
    expect(by.y).toBeLessThan(-0.005);
    const ball = world(root, 'footR').localToWorld(v(0, -0.085, 0.15));
    expect(ball.distanceTo(joints()[7]!.clone().add(v(0, -0.085, 0.15)))).toBeLessThan(0.0025);
    expect(at(root, 'footR').y).toBeGreaterThan(joints()[7]!.y + 0.03);
  });
  test('a crossed leg: the foot in the air where it is put, its knee the way it is told', () => {
    const { rig, root } = lower();
    rig.pose({ ...STILL, y: -0.4, feet: [{ ...foot, z: 0.45 }, { ...foot, x: 0.25, z: 0.6, lift: 0.15, toe: 0.3, knee: [0.05, 0.25, 0.1] }] });
    root.updateMatrixWorld(true);
    expect(at(root, 'footR').distanceTo(joints()[7]!.clone().add(v(0.25, 0.15, 0.6)))).toBeLessThan(0.0025);
    expect(at(root, 'shinR').y).toBeGreaterThan(at(root, 'shinL').y);
    expect(at(root, 'shinR').x).toBeGreaterThan(-0.05);
  });
  test('a knee bends forwards and keeps the bone lengths', () => {
    const [h, k, a] = [v(0, 0), v(0, -0.4), v(0, -0.8)];
    const knee = solveKnee(v(0, -0.05), a, h, k);
    expect(knee.z).toBeGreaterThan(0.05);
    expect(knee.distanceTo(v(0, -0.05))).toBeCloseTo(0.4, 6);
    expect(knee.distanceTo(a)).toBeCloseTo(0.4, 6);
  });
});
