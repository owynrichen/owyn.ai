import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import motion from '../public/anims/motion.json';
import { HANDS, placed, POSE_DEFS, PoseLife, poseFor, UPRIGHT, rubbed } from './pose';
import { planted } from './legs';
import { Gestures } from './gesture';
import { SHAPES } from './arms';
import { contactsOf, DRUM_TOP, KNOB, paletteFit, PROPS, type HandJoints } from './props';
import { ROOMS } from './scenedebug/rooms';

describe('poses', () => {
  it('names only hands, shapes and scenes there are', () => {
    for (const k of Object.values(HANDS)) expect(SHAPES[k.shape]).toBeDefined();
    for (const [id, p] of Object.entries(POSE_DEFS)) {
      expect(id === 'default' || id in ROOMS, id).toBe(true);
      for (const n of (p.rests ?? []).flat()) if (n !== 'clip') expect(HANDS[n], `${id}: ${n}`).toBeDefined();
      for (const t of p.props ?? []) expect(PROPS[t.id], `${id}: ${t.id}`).toBeDefined();
      // the neck is tested to 25 degrees of turn against the trunk
      expect(Math.abs(p.turn ?? 0) + 2 * (p.sway ?? 0), id).toBeLessThanOrEqual(25);
    }
  });

  it('stands on clips there are, and rests hands on places its props have', () => {
    for (const [id, p] of Object.entries(POSE_DEFS)) {
      for (const c of [p.clip?.idle, p.clip?.talk]) expect(motion.clips, id).toHaveProperty(c!);
      const names = new Set<string>();
      for (const t of p.props ?? []) PROPS[t.id]!().group.traverse((o) => names.add(o.name));
      for (const n of (p.rests ?? []).flat()) for (const c of [HANDS[n]?.contact, HANDS[n]?.lean]) if (c) expect(names, `${id}: ${n}`).toContain(`contact.${c}`);
    }
  });

  it('counts a hand and an elbow from their contacts, mirrored for his right', () => {
    const key = { ...HANDS['chair-arm-r']!, at: [-10, 20, 5] as [number, number, number], leanOff: [0, 40, 0] as [number, number, number] };
    const k = placed(key, -1, (n) => (n === 'handR' ? [-300, -500, 100] : [-310, -500, -200]))!;
    expect(k.at).toEqual([290, -480, 105]);
    expect(k.elbow).toEqual([310, -460, -200]);
    expect(placed(key, -1, () => null)).toBeNull();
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
    expect(still).toMatchObject({ bounce: 0, bow: 0, turn: 0 });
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
      if (['palette', 'brush', 'plane', 'dais'].includes(id)) continue;
      const box = new THREE.Box3().setFromObject(make().group.children[0]!);
      expect(box.min.y, id).toBeGreaterThan(-0.05);
    }
    expect(ROOMS.bridge!.fireDrawn).toBe(false);
    const [x, z] = POSE_DEFS.bridge!.props![0]!.at!;
    expect([x, z]).toEqual([ROOMS.bridge!.fire![0], expect.closeTo(ROOMS.bridge!.fire![2]!, 0)]);
    expect(ROOMS.bridge!.fire![1]! - ROOMS.bridge!.floor).toBeCloseTo(DRUM_TOP, 2);
  });
});

describe('contact points', () => {
  const at = (id: string) => {
    const t = PROPS[id]!();
    const floor = new THREE.Group();
    floor.add(t.group);
    return contactsOf([t], floor);
  };

  it('are named on every prop a hand, elbow or seat goes to', () => {
    expect(Object.keys(at('throne'))).toEqual(expect.arrayContaining(['handR', 'armL', 'armR', 'seat']));
    expect(at('throne').handR!.at).toEqual([KNOB.x, KNOB.y, KNOB.z]);
    expect(Object.keys(at('armchair'))).toEqual(expect.arrayContaining(['elbowL', 'elbowR', 'handL', 'handR', 'seat']));
    expect(Object.keys(at('desk'))).toEqual(expect.arrayContaining(['handL', 'elbowL', 'fader']));
    expect(Object.keys(at('drum'))).toEqual(expect.arrayContaining(['warmL', 'warmR']));
  });

  it('keep the warming hands short of the drum, and the desk hand above the desk', () => {
    for (const c of Object.values(at('drum'))) expect(Math.hypot(c.at[0], c.at[2])).toBeGreaterThan(0.213 + 0.15);
    for (const c of Object.values(at('desk'))) expect(c.at[1]).toBeGreaterThan(0.7);
  });

  it('turn with the prop', () => {
    const t = PROPS.armchair!();
    const floor = new THREE.Group();
    floor.add(t.group);
    t.group.rotation.y = Math.PI / 2;
    const { handL } = contactsOf([t], floor);
    expect(handL!.at[0]).toBeCloseTo(0.14, 5);
    expect(handL!.at[2]).toBeCloseTo(-0.31, 5);
  });
});

describe('the palette grip', () => {
  // a left hand held palm up: fingers toward +x, the thumb rising from the heel of the palm
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const hand: HandJoints = {
    wrist: v(0, 1, 0),
    fingers: [
      [v(0.02, 1, 0.025), v(0.04, 1.01, 0.045), v(0.05, 1.035, 0.05), v(0.055, 1.055, 0.052)],
      ...[0.02, 0, -0.02, -0.04].map((z) => [v(0.07, 1, z), v(0.1, 1.003, z), v(0.12, 1.006, z), v(0.14, 1.01, z)]),
    ],
  };

  it('lies clear over the fingers, with the thumb through its hole', () => {
    const { position, quaternion } = paletteFit(hand);
    const n = v(0, 0, 1).applyQuaternion(quaternion);
    expect(n.y).toBeGreaterThan(0.9);
    const up = (p: THREE.Vector3) => p.clone().sub(position).dot(n);
    for (const p of hand.fingers.slice(1).flat()) expect(up(p)).toBeLessThan(-0.005);
    expect(up(hand.fingers[0]![3]!)).toBeGreaterThan(0.008);
    // the hole is on the thumb
    const [, , a, b] = hand.fingers[0]!;
    expect(new THREE.Line3(hand.fingers[0]![1]!, a!).closestPointToPoint(position, true, v(0, 0, 0)).distanceTo(position)).toBeLessThan(0.002);
    expect(up(b!)).toBeGreaterThan(0);
  });

  it('holds the brush and the palette in their grips', () => {
    expect(PROPS.palette!().grip!.curl[0]![0]).toBeGreaterThan(0.5);
    const brush = PROPS.brush!();
    expect(brush.grip).toBeDefined();
    // fingers curled round a line along x
    const loop = (x: number) => [[0, 0], [0.02, -0.02], [0, -0.04], [-0.02, -0.02]].map(([y, z]) => new THREE.Vector3(x, y, z));
    brush.hold!({ wrist: new THREE.Vector3(), fingers: [loop(0.04), loop(0.02), loop(0), loop(-0.02), loop(-0.04)] });
    expect(brush.group.position.toArray()).toEqual([0.01, 0, -0.02].map((v) => expect.closeTo(v, 5)));
    const along = new THREE.Vector3(0, 1, 0).applyQuaternion(brush.group.quaternion);
    expect(along.x).toBeCloseTo(1, 5);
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

describe('rubbing his hands', () => {
  it('moves them against each other when they are together, and leaves hands held apart still', () => {
    const [l, r] = rubbed([[52, -470, 150], [52, -470, 150]], 1);
    expect(l[1] - r[1]).toBeGreaterThan(25);
    expect(l[2] - r[2]).toBeGreaterThan(35);
    expect(rubbed([[200, -450, 200], [150, -450, 200]], 1)).toEqual([[200, -450, 200], [150, -450, 200]]);
  });

  it('stops softly when he speaks', () => {
    const life = new PoseLife(() => 0.5), pose = { label: 'x', rub: true };
    const run = (n: number, speaking: boolean) => Array.from({ length: n }, () => life.update(1 / 60, pose, false, false, speaking).rub);
    run(60, false);
    const on = run(20, false), off = run(60, true);
    expect(Math.max(...on.map(Math.abs))).toBeGreaterThan(0.5);
    expect(Math.abs(off[0]! - on.at(-1)!)).toBeLessThan(0.25);
    expect(Math.abs(off.at(-1)!)).toBeLessThan(0.05);
  });
});
