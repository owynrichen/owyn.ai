import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { anchored, SHAPES, type ArmsPose, type HandPose } from './arms';
import { STILL } from './legs';
import { bone } from './rig';
import { breath, TorsoRig, TrunkLife } from './torso';

const DEG = Math.PI / 180;
const seeded = () => {
  let s = 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};
const run = (seconds: number, input: Partial<Parameters<TrunkLife['update']>[1]> = {}, life = new TrunkLife(seeded())) =>
  Array.from({ length: seconds * 30 }, () => life.update(1 / 30, { hips: STILL, ...input }));
const span = (v: number[]) => Math.max(...v) - Math.min(...v);

function spine() {
  const bones = ['hips', 'root', 'spine', 'chest'].map((n) => Object.assign(new THREE.Bone(), { name: bone(n) }));
  bones.slice(1).forEach((b, i) => {
    b.position.y = 0.13;
    bones[i]!.add(b);
  });
  return bones;
}

describe('TorsoRig', () => {
  it('shares the bend along the spine: the hem stays with the hips, the chest gets where it is told', () => {
    const bones = spine(), hips = bones[0]!;
    hips.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 5 * DEG);
    new TorsoRig(bones).pose({ pitch: 0, yaw: 0, roll: -5 * DEG, lift: [0, 0], fwd: [0, 0] });
    hips.updateMatrixWorld(true);
    const roll = bones.map((b) => new THREE.Euler().setFromQuaternion(b.getWorldQuaternion(new THREE.Quaternion())).z / DEG);
    expect(roll[1]).toBeCloseTo(3, 3);
    expect(roll[3]).toBeCloseTo(-5, 3);
    expect(roll).toEqual([...roll].sort((a, b) => b - a));
  });
});

describe('TrunkLife', () => {
  it('is never still for long, and never sudden', () => {
    const all = run(120);
    for (let i = 0; i + 60 < all.length; i += 30) {
      const two = all.slice(i, i + 60);
      expect(span(two.map((p) => p.pitch)) + span(two.map((p) => p.yaw)) + span(two.map((p) => p.roll))).toBeGreaterThan(0.3 * DEG);
    }
    for (let i = 1; i < all.length; i++) expect(Math.abs(all[i]!.yaw - all[i - 1]!.yaw)).toBeLessThan(0.6 * DEG);
    expect(span(all.map((p) => p.yaw))).toBeGreaterThan(8 * DEG);
  });

  it('counters the hips, and turns the shoulder of a working hand forward', () => {
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    const roll = (r: number) => mean(run(60, { hips: { ...STILL, roll: r } }).map((p) => p.roll));
    expect(roll(0.1) - roll(-0.1)).toBeLessThan(-0.1);
    const hand = (y: number): HandPose => ({ at: [200, y, y > -500 ? 260 : 20], point: [0, 0, 1], palm: [0, 1, 0], ...SHAPES.open });
    const yaw = (l: number, r: number) => mean(run(60, { hands: { left: hand(l), right: hand(r), shrug: 0 } }).map((p) => p.yaw));
    expect(yaw(-700, -380)).toBeGreaterThan(yaw(-380, -700) + 8 * DEG);
  });

  it('keeps the neck within what it is tested to, and holds a still pose', () => {
    for (const p of run(120, { turned: 20 * DEG, head: 40 * DEG })) expect(Math.abs(p.yaw + 20 * DEG)).toBeLessThanOrEqual(25 * DEG + 1e-9);
    const still = run(2, { still: true, base: { pitch: 5 } });
    expect(still[0]).toEqual(still.at(-1));
    expect(still[0]!.pitch).toBeCloseTo(5 * DEG);
  });

  it('breathes in faster than out', () => {
    expect(breath(0)).toBe(0);
    expect(breath(0.4)).toBe(1);
    expect(breath(0.7)).toBeCloseTo(0.5);
  });
});

describe('anchored', () => {
  it('keeps a hand on the set while the chest moves, and one in a pocket with the hips', () => {
    const at = (stays: [number, number]): HandPose => ({ at: [200, -600, 50], point: [0, -1, 0], palm: [1, 0, 0], ...SHAPES.relaxed, stays });
    const chest = new THREE.Matrix4().makeRotationZ(6 * DEG).setPosition(12, 0, 5), hips = new THREE.Matrix4().makeTranslation(30, -4, 0);
    const world = (h: HandPose, side: number) => new THREE.Vector3(h.at[0] * side, h.at[1], h.at[2]).applyMatrix4(chest);
    const pose: ArmsPose = { left: at([1, 0]), right: at([0, 1]), shrug: 0 };
    const out = anchored(pose, chest, hips);
    expect(world(out.left, 1).distanceTo(new THREE.Vector3(200, -600, 50))).toBeLessThan(1e-9);
    expect(world(out.right, -1).distanceTo(new THREE.Vector3(-170, -604, 50))).toBeLessThan(1e-9);
    expect(anchored({ ...pose, left: at([0, 0]) }, chest, hips).left).toEqual(at([0, 0]));
  });
});
