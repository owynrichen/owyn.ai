import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { LegRig, solveKnee, Stance } from './legs';

const v = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);
const joints = () => [v(0, -0.7), v(0.11, -0.7), v(0.12, -1.11, 0.03), v(0.125, -1.56), v(-0.11, -0.7), v(-0.12, -1.11, 0.03), v(-0.125, -1.56)];

describe('Stance', () => {
  test('shifts his weight slowly from side to side and keeps within a few cm', () => {
    let n = 0;
    const stance = new Stance(() => (n++ % 7) / 7);
    let was = 0, least = 0, most = 0, step = 0;
    for (let i = 0; i < 60 * 120; i++) {
      const s = stance.update(1 / 60, false);
      [least, most, step] = [Math.min(least, s.x), Math.max(most, s.x), Math.max(step, Math.abs(s.x - was))];
      was = s.x;
      expect(s.y).toBeLessThanOrEqual(0);
    }
    expect(least).toBeLessThan(-0.005);
    expect(most).toBeGreaterThan(0.005);
    expect(Math.max(-least, most)).toBeLessThanOrEqual(0.014);
    expect(step).toBeLessThan(0.0005);
  });
  test('stands still when asked', () => {
    expect(new Stance().update(20, true)).toEqual({ x: 0, y: 0, roll: 0 });
  });
});

describe('LegRig', () => {
  test('the feet stay on the floor while the hips move', () => {
    const rig = new LegRig(joints());
    const at = (name: string) => rig.group.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
    for (const shift of [{ x: 0, y: 0, roll: 0 }, { x: 0.014, y: -0.003, roll: 0.02 }, { x: -0.014, y: -0.003, roll: -0.02 }]) {
      rig.pose(shift);
      rig.group.updateMatrixWorld(true);
      for (const [name, i] of [['footL', 3], ['footR', 6]] as const) {
        expect(at(name).distanceTo(joints()[i]!)).toBeLessThan(0.002);
        expect(rig.group.getObjectByName(name)!.getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion())).toBeLessThan(1e-3);
      }
      expect(at('hips').x).toBeCloseTo(shift.x, 6);
    }
  });
  test('a knee bends forwards and keeps the bone lengths', () => {
    const [h, k, a] = [v(0, 0), v(0, -0.4), v(0, -0.8)];
    const knee = solveKnee(v(0, -0.05), a, h, k);
    expect(knee.z).toBeGreaterThan(0.05);
    expect(knee.distanceTo(v(0, -0.05))).toBeCloseTo(0.4, 6);
    expect(knee.distanceTo(a)).toBeCloseTo(0.4, 6);
  });
});
