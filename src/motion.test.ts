import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { bone } from './rig';
import { decode, encode, fromClip, mean, MotionLayer, MOVED, sample } from './motion';

const text = readFileSync('public/anims/motion.json', 'utf8');
const clips = decode(JSON.parse(text));
const seeded = () => {
  let s = 5;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};
const pitch = (q: THREE.Quaternion) => (new THREE.Euler().setFromQuaternion(q, 'YXZ').x * 180) / Math.PI;

describe('the clips file', () => {
  it('is small, loops without a jump and survives writing again', () => {
    expect(text.length).toBeLessThan(60_000);
    for (const [name, c] of Object.entries(clips)) {
      const [a, b] = [sample(c, 0), sample(c, c.seconds - 1e-4)];
      for (const n of MOVED) expect(a.turns[n]!.angleTo(b.turns[n]!), `${name} ${n}`).toBeLessThan(0.06);
    }
    const again = decode(encode(clips));
    expect(again.stand!.turns.chest![5]).toBeCloseTo(clips.stand!.turns.chest![5]!, 3);
  });

  it('sits and stands', () => {
    expect(mean(clips.sit!).hips.y).toBeLessThan(-0.3);
    expect(mean(clips.stand!).hips.y).toBeGreaterThan(-0.1);
  });
});

describe('MotionLayer', () => {
  const layer = (def = {}) => new MotionLayer(clips, { idle: 'stand', talk: 'talk', ...def }, seeded());

  it('moves without jumps, going over to the talking clip and back', () => {
    const m = layer({ size: 2 });
    let was = m.update(1 / 60, {}).arms.R.forearm.clone(), most = 0;
    const idle = was.clone();
    for (let i = 0; i < 60 * 12; i++) {
      const now = m.update(1 / 60, { speaking: i > 180 && i < 480 }).arms.R.forearm;
      expect(now.angleTo(was)).toBeLessThan(0.12);
      most = Math.max(most, now.angleTo(idle));
      was = now.clone();
    }
    expect(most).toBeGreaterThan(0.5);
    expect(was.angleTo(idle)).toBeLessThan(0.3);
  });

  it('takes as much of how the clip holds him as the pose wants', () => {
    expect(Math.abs(pitch(layer({ posture: 0.5 }).held.spine[2]))).toBeCloseTo(Math.abs(pitch(layer().held.spine[2])) / 2, 0);
    expect(pitch(layer({ posture: 0 }).held.spine[2])).toBeCloseTo(0, 5);
  });

  it('holds still when asked', () => {
    const m = layer();
    m.update(1, {});
    expect(m.update(1, { still: true })).toBe(m.held);
    expect(m.held.hips.length()).toBe(0);
  });
});

describe('fromClip', () => {
  it('samples the tracks a clip has and leaves the other bones at rest', () => {
    const half = Math.SQRT1_2;
    const clip = new THREE.AnimationClip('c', 1, [
      new THREE.VectorKeyframeTrack(`${bone('hips')}.position`, [0, 1], [0, 0, 0, 0, 1, 0]),
      new THREE.QuaternionKeyframeTrack(`${bone('chest')}.quaternion`, [0, 1], [0, 0, 0, 1, half, 0, 0, half]),
    ]);
    const c = fromClip(clip, clips.stand!.curls, clips.stand!.feet, 2);
    expect(c.frames).toBe(3);
    expect(sample(c, 0.5).hips.y).toBeCloseTo(0.5);
    expect(pitch(sample(c, 0.5).turns.chest!)).toBeCloseTo(45, 3);
    expect(c.turns.spine!.slice(0, 4)).toEqual(Float32Array.from([0, 0, 0, 1]));
  });
});
