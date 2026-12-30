import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { anchored, ArmRig, clear, FINGERS, SHAPES, stretched, Trunk, twistOf, type ArmsPose, type V } from './arms';
import { POSES, REST } from './gesture';
import { bone as rigName } from './rig';

/** a bare skeleton in face mm, arms hanging a little bent */
function skeleton() {
  const all: THREE.Bone[] = [];
  const bone = (name: string, at: V, parent: THREE.Bone) => {
    const b = new THREE.Bone();
    b.name = rigName(name);
    b.position.copy(new THREE.Vector3(...at).sub(parent.getWorldPosition(new THREE.Vector3())));
    parent.add(b);
    parent.updateMatrixWorld(true);
    all.push(b);
    return b;
  };
  const chest = new THREE.Bone();
  chest.name = rigName('chest');
  for (const [s, x] of [['L', 1], ['R', -1]] as const) {
    const clavicle = bone(`clavicle${s}`, [20 * x, -210, -80], chest);
    const upper = bone(`upperarm${s}`, [185 * x, -250, -100], clavicle);
    const fore = bone(`forearm${s}`, [235 * x, -520, -100], upper);
    const twist = bone(`twist${s}`, [265 * x, -630, -55], fore);
    const hand = bone(`hand${s}`, [290 * x, -730, -10], fore);
    FINGERS.forEach((f, k) => {
      const across = 40 - 20 * k;
      let from = bone(`${f}1${s}`, [292 * x, k ? -800 : -755, across - 10], hand);
      from = bone(`${f}2${s}`, [290 * x, k ? -830 : -780, across - 6], from);
      bone(`${f}3${s}`, [282 * x, k ? -852 : -800, across - 2], from);
    });
  }
  return { chest, all };
}
/** a flat front of a trunk at z = 40 */
const front: V[] = [];
for (let x = -180; x <= 180; x += 15) for (let y = -760; y <= -200; y += 15) front.push([x, y, 40]);

const rig = () => {
  const { chest, all } = skeleton();
  return { chest, all, rig: ArmRig.of(all, (v) => v, front)! };
};
const pose = (at: V): ArmsPose => {
  const hand = { at, point: [0, 0, 1] as V, palm: [0, 1, 0] as V, ...SHAPES.open };
  return { left: hand, right: hand, shrug: 0 };
};

describe('arm rig', () => {
  it('is null without hands', () => {
    expect(ArmRig.of([], (v) => v, [])).toBeNull();
  });

  it('puts the wrists where asked, mirrored, and keeps the arms their length', () => {
    const { rig: r, chest, all } = rig();
    r.apply(pose([120, -450, 180]));
    chest.updateMatrixWorld(true);
    const at = (n: string) => all.find((b) => b.name === rigName(n))!.getWorldPosition(new THREE.Vector3());
    expect(at('handL').distanceTo(new THREE.Vector3(120, -450, 180))).toBeLessThan(5);
    expect(at('handR').distanceTo(new THREE.Vector3(-120, -450, 180))).toBeLessThan(5);
    expect(at('forearmL').distanceTo(at('upperarmL'))).toBeCloseTo(Math.hypot(50, 270), 3);
    expect(at('handL').distanceTo(at('forearmL'))).toBeCloseTo(at('handR').distanceTo(at('forearmR')), 3);
    // the elbow hangs out and below
    expect(at('forearmL').x).toBeGreaterThan(150);
    expect(at('forearmL').y).toBeLessThan(at('upperarmL').y);
    // the hand points mostly where asked, the wrist staying near straight
    const along = at('handL').sub(at('forearmL')).normalize(), hand = at('middle1L').sub(at('handL')).normalize();
    expect(hand.z).toBeGreaterThan(0.75);
    expect(hand.angleTo(along)).toBeLessThan(0.65);
  });

  it('holds the elbows further from his sides the more a pose flares them', () => {
    const { rig: r } = rig();
    const out = (flare: number) => r.solve({ ...pose([150, -450, 170]), left: { ...pose([150, -450, 170]).left, flare } })[0]!.elbow.x;
    expect(out(1.7)).toBeGreaterThan(out(0.45) + 20);
  });

  it('never puts a hand or wrist into the trunk, nor both into one place, and stops at full reach', () => {
    const { rig: r } = rig();
    for (const at of [[0, -450, -60], [5, -500, 0], [30, -600, 20]] as V[]) {
      const [l, right] = r.solve(pose(at));
      for (const s of [l!, right!]) expect(s.wrist.z).toBeGreaterThan(40);
      expect(l!.wrist.x - right!.wrist.x).toBeGreaterThan(60);
    }
    const [far] = r.solve(pose([900, 900, 900]));
    expect(far!.wrist.distanceTo(far!.shoulder)).toBeLessThan(Math.hypot(50, 270) + Math.hypot(55, 210, 90) + 1);
  });

  it('keeps every gesture of the library in front of him', () => {
    const { rig: r } = rig();
    const keys = [...Object.values(REST).flat(), ...Object.values(POSES).flatMap((m) => [...(m.two ?? []), ...(m.one ? [m.one] : [])])];
    for (const k of keys)
      for (const s of r.solve({ left: { ...k, ...SHAPES[k.shape] }, right: { ...k, ...SHAPES[k.shape] }, shrug: 0 }))
        if (Math.abs(s.wrist.x) < 180) expect(s.wrist.z).toBeGreaterThan(40);
  });

  it('curls the fingers toward the palm', () => {
    const { rig: r, chest, all } = rig();
    const tip = () => {
      chest.updateMatrixWorld(true);
      const at = (n: string) => all.find((b) => b.name === rigName(n))!.getWorldPosition(new THREE.Vector3());
      return at('index3L').distanceTo(at('handL'));
    };
    r.apply(pose([120, -450, 180]));
    const open = tip();
    r.apply({ ...pose([120, -450, 180]), left: { ...pose([120, -450, 180]).left, ...SHAPES.clasp } });
    expect(tip()).toBeLessThan(open - 3);
  });
});

describe('clips and contacts', () => {
  it('says where a clip has a hand as the gestures would, and puts it back there', () => {
    const { rig: r } = rig(), turn = (x: number, y: number, z: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
    const held = { clavicle: turn(0, 0, 0.05), upperarm: turn(-0.5, 0, 0.4), forearm: turn(-0.9, 0, 0), hand: turn(0, 0, 0) };
    const hand = { ...r.read('L', held), ...SHAPES.relaxed };
    const [left] = r.solve({ left: hand, right: hand, shrug: 0, clavicles: [held.clavicle, new THREE.Quaternion()] });
    // (the collarbone goes a little further with the raised arm, the wrist stays)
    expect(left!.wrist.distanceTo(new THREE.Vector3(...hand.at))).toBeLessThan(2);
    expect(Math.hypot(...hand.pole)).toBeCloseTo(1, 5);
  });

  it('leans an elbow where it is told, as far as the arm goes', () => {
    const { rig: r } = rig();
    const plain = pose([200, -520, 120]).left, elbow: V = [260, -470, -120];
    const at = (h: typeof plain) => r.solve({ left: h, right: h, shrug: 0 })[0]!.elbow.distanceTo(new THREE.Vector3(...elbow));
    expect(at({ ...plain, elbow, leant: 1 })).toBeLessThan(at({ ...plain, flare: 0.3 }));
    expect(at({ ...plain, elbow, leant: 1 })).toBeLessThan(60);
  });
});

describe('helpers', () => {
  it('takes the twist about an axis out of a turn', () => {
    const axis = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion().setFromAxisAngle(axis, 1);
    expect(twistOf(q, axis).angleTo(q)).toBeLessThan(1e-6);
    expect(twistOf(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 1), axis).angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
  });
  it('brings a hand forward out of the trunk and leaves one beside him alone', () => {
    const trunk = new Trunk(front);
    expect(clear(trunk, new THREE.Vector3(0, -400, 0), new THREE.Vector3(0, 0, 1)).z).toBeGreaterThan(80);
    expect(clear(trunk, new THREE.Vector3(400, -400, 0), new THREE.Vector3(0, -1, 0)).z).toBe(0);
  });
});

describe('arm rig, read back', () => {
  it('says where the arms hang as modelled, mirrored', () => {
    const { rig: r } = rig();
    const rest = r.restPose();
    expect(rest.left.at.map((v) => Math.round(v))).toEqual([290, -730, -10]);
    expect(rest.right.at.map((v) => Math.round(v))).toEqual([290, -730, -10]);
    expect(rest.shrug).toBe(0);
  });

  it('reads the curl of each finger joint from the turns of its bones', () => {
    const { rig: r, all } = rig();
    r.apply({ ...pose([200, -500, 100]), left: { ...pose([200, -500, 100]).left, curl: [[0.1, 0.2, 0.3], [0.4, 0.5, 0.6], [0.4, 0.5, 0.6], [0.4, 0.5, 0.6], [0.4, 0.5, 0.6]] } });
    const curls = r.curls('L', (n) => all.find((b) => b.name === rigName(n))!.quaternion);
    expect(curls[1]!.map((c) => Math.round(c * 10) / 10)).toEqual([0.4, 0.5, 0.6]);
  });

  it('straightens ever more slowly near its full length', () => {
    expect(stretched(300, 500)).toBe(300);
    expect(stretched(470, 500)).toBeCloseTo(470, 0);
    expect(stretched(497, 500)).toBeLessThan(494);
    expect(stretched(900, 500)).toBeLessThanOrEqual(497.5);
    for (let d = 440, was = stretched(d, 500); d < 600; d += 1) {
      const now = stretched(d, 500);
      expect(now).toBeGreaterThanOrEqual(was);
      was = now;
    }
  });

  it('finds the front of the trunk without steps', () => {
    // a chest that bulges in the middle
    const t = new Trunk(front.map(([x, y]): V => [x, y, 40 - Math.abs(x) / 3]));
    for (let x = -120; x < 120; x++) expect(Math.abs(t.front(x + 1, -400) - t.front(x, -400))).toBeLessThan(2);
    expect(t.front(600, -400)).toBe(-Infinity);
  });

  it('gives way smoothly while moving, and at once without a time', () => {
    const inside = pose([60, -450, 0]), free = pose([60, -450, 200]);
    const { rig: r } = rig();
    r.solve(free, 1 / 60);
    const first = r.solve(inside, 1 / 60)[0]!.wrist.z;
    let last = first;
    for (let i = 0; i < 60; i++) last = r.solve(inside, 1 / 60)[0]!.wrist.z;
    const settled = rig().rig.solve(inside)[0]!.wrist.z;
    expect(first).toBeLessThan(settled - 20);
    expect(last).toBeCloseTo(settled, 0);
  });
});

describe('a hand on the set with a free elbow', () => {
  it('keeps its place while the elbow goes with the chest', () => {
    const hand = { at: [100, -600, 100] as V, point: [0, 0, 1] as V, palm: [0, -1, 0] as V, pole: [1, 0, 0] as V, curl: [], spread: 0, stays: [1, 0] as [number, number] };
    const chest = new THREE.Matrix4().makeRotationY(0.5), still = new THREE.Matrix4();
    const [fixed, free] = [0, 1].map((follow) => anchored({ left: { ...hand, follow }, right: hand, shrug: 0 }, chest, still).left);
    expect(free!.at).toEqual(fixed!.at);
    expect(free!.pole).toEqual([1, 0, 0]);
    expect(fixed!.pole![0]).toBeCloseTo(Math.cos(0.5));
  });
});
