import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { HANDS, POSE_DEFS, PoseLife, poseFor, UPRIGHT } from './pose';
import { planted } from './legs';
import { Gestures } from './gesture';
import { SHAPES } from './arms';
import { DRUM_TOP, PROPS } from './props';
import { ROOMS } from './scenedebug/rooms';

describe('poses', () => {
  it('names only hands, shapes and scenes there are', () => {
    for (const k of Object.values(HANDS)) expect(SHAPES[k.shape]).toBeDefined();
    for (const [id, p] of Object.entries(POSE_DEFS)) {
      expect(id === 'default' || id in ROOMS, id).toBe(true);
      for (const n of (p.rests ?? []).flat()) expect(HANDS[n], `${id}: ${n}`).toBeDefined();
      for (const t of p.props ?? []) expect(PROPS[t.id], `${id}: ${t.id}`).toBeDefined();
      // the neck is tested to 25 degrees of turn against the trunk
      expect(Math.abs(p.turn ?? 0) + 2 * (p.sway ?? 0), id).toBeLessThanOrEqual(25);
    }
  });

  it('gives a scene its own pose, else the default; the setting wins', () => {
    expect(poseFor(null)).toBe(POSE_DEFS.default);
    expect(poseFor('nowhere')).toBe(POSE_DEFS.default);
    expect(poseFor('circus')).toBe(POSE_DEFS.circus);
    expect(poseFor('circus', 'default')).toBe(POSE_DEFS.default);
    expect(poseFor('circus', 'off')).toBeNull();
  });

  it('is still with reduced motion, and alive without it', () => {
    const life = new PoseLife(() => 0.9);
    const still = life.update(10, POSE_DEFS.circus!, true);
    expect(still).toMatchObject({ bounce: 0, shrug: 0, bow: 0, turn: 0 });
    life.bow();
    const seen = [UPRIGHT];
    for (let i = 0; i < 1200; i++) seen.push(life.update(1 / 30, POSE_DEFS.circus!, false));
    expect(Math.max(...seen.map((s) => s.bow))).toBeGreaterThan(0.3);
    expect(Math.max(...seen.map((s) => Math.abs(s.turn)))).toBeGreaterThan(0.01);
    expect(seen.at(-1)!.bow).toBe(0);
  });

  it('plants the feet apart, each turned out on its own side', () => {
    const s = planted(POSE_DEFS.circus!.feet!);
    expect(s.feet[0].x).toBeGreaterThan(0);
    expect(s.feet[1].x).toBe(-s.feet[0].x);
    expect(s.feet[0].yaw).toBeGreaterThan(0);
    expect(s.feet[1].yaw).toBeLessThan(0);
  });
});

describe('props', () => {
  it('stand on the floor, the drum under its fire', () => {
    for (const [id, make] of Object.entries(PROPS)) {
      // (what he holds is made about his hand)
      if (['palette', 'brush', 'plane'].includes(id)) continue;
      const box = new THREE.Box3().setFromObject(make().group.children[0]!);
      expect(box.min.y, id).toBeGreaterThan(-0.05);
    }
    expect(ROOMS.bridge!.fireDrawn).toBe(false);
    const [x, z] = POSE_DEFS.bridge!.props![0]!.at!;
    expect([x, z]).toEqual([ROOMS.bridge!.fire![0], expect.closeTo(ROOMS.bridge!.fire![2]!, 0)]);
    expect(ROOMS.bridge!.fire![1]! - ROOMS.bridge!.floor).toBeCloseTo(DRUM_TOP, 2);
  });
});

describe('gestures in a pose', () => {
  const at = (held: [boolean, boolean]) => {
    const g = new Gestures(() => 0.5);
    g.setStyle({ rests: [[HANDS.hip!, HANDS.hip!]], held });
    const rest = g.update(0, { state: 'idle', speech: null });
    g.force = { gesture: 'open' };
    let now = rest;
    for (let i = 0; i < 90; i++) now = g.update(1 / 30, { state: 'idle', speech: null });
    return { rest, now };
  };

  it('rests the hands where the pose says', () => {
    expect(at([false, false]).rest.left.at).toEqual(HANDS.hip!.at);
  });

  it('leaves a held hand where it is and lets the other talk', () => {
    const { rest, now } = at([true, false]);
    now.left.at.forEach((v, i) => expect(v).toBeCloseTo(rest.left.at[i]!, 3));
    expect(Math.hypot(...now.right.at.map((v, i) => v - rest.right.at[i]!))).toBeGreaterThan(80);
  });
});
