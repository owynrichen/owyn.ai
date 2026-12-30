// The cloth layer on the committed garments, in the royal pose that puts a leg through the coat.
import * as THREE from 'three';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import poses from '../config/poses.json';
import { CASES, dressed, measure, offline, type Dressed } from '../tools/wardrobe/cloth';
import { Cage, Cloth, CLOTH, legBalls, type ClothWind } from './cloth';
import { planted, STILL, withHips } from './legs';

const FRONT: ClothWind = { dir: { x: 0, y: 0, z: -1 }, strength: 0.7, gust: 0, t: 1 };
const ROYAL = withHips(planted(poses.poses.royal.feet as never), poses.poses.royal.hips);
let him: Record<string, Dressed>;
let d: Dressed;

beforeAll(async () => {
  vi.stubGlobal('fetch', undefined);
  vi.spyOn(THREE.TextureLoader.prototype, 'load');
  offline();
  him = Object.fromEntries(await Promise.all(CASES.map(async (c) => [c.name, await dressed(c.outfit)] as const)));
}, 60_000);

/** he, in the outfit `name` is part of, at rest, with its cloth hung */
const hang = (name: string, tier: 'high' | 'mid' | 'low' = 'high') => {
  d = him[name]!;
  d.pose();
  return d.hang(tier, name)[0]!;
};
afterEach(() => {
  for (const h of Object.values(him)) h.bare();
});
const run = (c: Cloth, frames: number, wind: ClothWind | null = null) => {
  for (let i = 0; i < frames; i++) c.step(1 / 60, wind);
};

describe('cloth', { timeout: 60_000 }, () => {
  test('at rest it is the skinned garment, and taking it off puts back what was there', () => {
    for (const { name } of CASES) {
      d = him[name]!;
      d.pose();
      const mesh = d.meshes(name)[0]!, before = d.places(mesh), had = [mesh.skeleton, mesh.geometry.getAttribute('skinIndex')];
      const c = hang(name);
      expect(mesh.skeleton).not.toBe(had[0]);
      run(c, 30);
      const far = d.places(mesh).map((p, i) => p.distanceTo(before[i]!));
      // (where a hem was drawn closer to the belt than LEAST it stands off; the clown's is drawn inside his balloon trousers, and comes out of them)
      expect(Math.max(...far), name).toBeLessThan(name === 'coat-royal-skirt' ? 1 : name === 'clown-suit' ? 40 : 16);
      d.bare();
      expect([mesh.skeleton, mesh.geometry.getAttribute('skinIndex')]).toEqual(had);
    }
  });

  test.each(CASES)('$name: nothing comes through it, standing or in a scene, on either tier', async (c) => {
    for (const tier of ['high', 'mid'] as const) {
      const r = await measure(c, tier, 6);
      // (the T-shirt and the short hems clear the trousers without cloth too)
      if (c.top < -600 || c.name === 'jacket-suit') expect(Math.max(...Object.values(r.rows).map((v) => v.off))).toBeGreaterThan(10);
      for (const [name, v] of Object.entries(r.rows)) expect(v.on, `${name}, ${tier}`).toBeLessThan(2);
    }
  }, 120_000);

  test('it swings after he moves, comes to rest, and then costs nothing', () => {
    const c = hang('coat-royal-skirt'), hem = 3 * (c.x.length / 3 - 14);
    run(c, 60);
    const x0 = c.x[hem]!;
    let lag = 0;
    for (let i = 1; i <= 12; i++) {
      d.pose({ ...STILL, x: 0.005 * i });
      c.step(1 / 60);
      lag = Math.max(lag, 0.005 * i - (c.x[hem]! - x0));
    }
    expect(lag).toBeGreaterThan(0.004);
    run(c, 600);
    expect(c.x[hem]! - x0).toBeCloseTo(0.06, 2);
    const still = c.x.slice();
    c.step(1 / 60);
    expect(c.x).toEqual(still);
  });

  test('a slow frame or a cut to another pose cannot blow it up', () => {
    const c = hang('coat-royal-skirt');
    for (let i = 0; i < 40; i++) {
      d.pose(i % 2 ? ROYAL : { ...STILL, x: 0.05, yaw: 0.4 });
      c.step(0.1, FRONT);
    }
    d.body.group.position.x = 5;
    d.body.group.updateMatrixWorld(true);
    c.step(1 / 60);
    expect(Math.min(...c.x.filter((_, i) => i % 3 === 0))).toBeGreaterThan(4.5);
    d.body.group.position.x = 0;
    d.body.group.updateMatrixWorld(true);
    c.step(1 / 60);
    const long = CLOTH['coat-royal-skirt']!.loose * d.frame.unit + 0.3;
    for (let i = 0; i < c.x.length; i++) expect(Math.abs(c.x[i]! - c.cage.at[Math.floor(i / 3)]!.getComponent(i % 3) * d.frame.unit - d.frame.eyeMid.getComponent(i % 3))).toBeLessThan(long);
  });

  test('wind from the front blows the back of the coat out, and a T-shirt no further than it may go', () => {
    const c = hang('coat-royal-skirt'), back = 3 * (c.x.length / 3 - 14) + 2;
    c.step(1 / 60);
    const z0 = c.x[back]!;
    run(c, 120, FRONT);
    expect(z0 - c.x[back]!).toBeGreaterThan(0.02);
    const tee = hang('shirt');
    tee.step(1 / 60);
    const from = tee.x.slice();
    run(tee, 120, { ...FRONT, strength: 1.5 });
    for (let i = 0; i < from.length; i += 3) expect(Math.hypot(tee.x[i]! - from[i]!, tee.x[i + 1]! - from[i + 1]!, tee.x[i + 2]! - from[i + 2]!)).toBeLessThan(2.1 * CLOTH.shirt!.loose * d.frame.unit);
  });

  test('fewer points on the middle tier, none on the lowest; sleeves are left alone', () => {
    const high = hang('jacket-suit').points;
    const mesh = d.meshes('jacket-suit').find((m) => /sleeves/.test(m.name))!, idx = mesh.geometry.getAttribute('skinIndex');
    expect(Math.max(...Array.from(idx.array))).toBeLessThan(d.body.skeleton.bones.length);
    expect(hang('jacket-suit', 'mid').points).toBeLessThan(high);
    d = him['jacket-suit']!;
    expect(d.hang('low')).toEqual([]);
  });

  test('a cage finds the points round a place, across the back seam of a closed one and at the edges of an open one', () => {
    const ring = Array.from({ length: 200 }, (_, i) => ({ at: new THREE.Vector3(100 * Math.sin(i), -600 - i, 100 * Math.cos(i)), own: [[0, 1]] as Array<[number, number]>, arm: 0 }));
    const def = { ...CLOTH.shirt!, top: -600 };
    const closed = new Cage(def, 3, 12, { x: 0, z: 0 }, ring), open = new Cage({ ...def, open: 0.3 }, 3, 12, { x: 0, z: 0 }, ring);
    expect(closed.place(new THREE.Vector3(-1, -650, 100))).toMatchObject({ c: 11, right: 0 });
    expect(open.place(new THREE.Vector3(-1, -650, 100))).toMatchObject({ c: 10, u: 1 });
    expect(open.place(new THREE.Vector3(1, -900, 100))).toMatchObject({ c: 0, u: 0, r: 1, v: 1 });
    expect(Math.hypot(closed.at[0]!.x, closed.at[0]!.z)).toBeCloseTo(100, 0);
  });

  test('strips hang flat and apart, and a tucked one is held at both ends', () => {
    const d = him['jacket-field']!;
    d.pose();
    const [scarf] = d.hang('high', 'scarf') as [Cloth];
    expect(scarf.cage).toMatchObject({ cols: 6, per: 3, closed: false });
    // the two ends are not tied to each other
    const left = scarf.cage.at.filter((_, i) => i % 6 < 3), right = scarf.cage.at.filter((_, i) => i % 6 >= 3);
    expect(Math.max(...left.map((p) => p.x))).toBeLessThanOrEqual(Math.min(...right.map((p) => p.x)));
    run(scarf, 60);
    const hem = scarf.x.length - 1, z = scarf.x[hem]!;
    run(scarf, 90, { ...FRONT, dir: { x: 0, y: 0, z: 1 } });
    expect(scarf.x[hem]!).toBeGreaterThan(z + 0.003);

    const s = him['jacket-suit']!;
    s.pose();
    const [tie] = s.hang('high', 'tie') as [Cloth];
    tie.step(1 / 60);
    const ends = [...tie.x.slice(0, 9), ...tie.x.slice(-9)];
    run(tie, 90, FRONT);
    expect([...tie.x.slice(0, 9), ...tie.x.slice(-9)]).toEqual(ends);
    expect(d.hang('mid', 'scarf')[0]!.points).toBeLessThan(scarf.points);
  });

  test.each([false, true])('seated it lies on the seat and not in it (round: %s)', (round) => {
    const d = him['coat-royal-skirt']!;
    d.pose();
    const c = d.hang('high', 'coat-royal-skirt')[0]!;
    c.step(1 / 60);
    // a top under the hem, some way up it
    const hem = [...c.x].filter((_, i) => i % 3 === 1).slice(-28), top = Math.min(...hem) + 0.1;
    c.seat = { into: new THREE.Matrix4().makeTranslation(-d.frame.eyeMid.x, -top, -d.frame.eyeMid.z), half: [1, 1], round };
    run(c, 30, { ...FRONT, strength: 0.1 });
    const low = Math.min(...[...c.x].filter((_, i) => i % 3 === 1 && i >= 3 * 28));
    expect(low).toBeGreaterThan(top - 0.002);
    c.seat = null;
  });

  test('made for sitting, it starts where the skinning has it', () => {
    const d = him['coat-royal-skirt']!;
    d.pose();
    const def = CLOTH['coat-royal-skirt']!, meshes = d.meshes('coat-royal-skirt');
    d.bare();
    const c = new Cloth(def, meshes, d.meshes('breeches-royal'), d.body.skeleton, d.frame, 1, true);
    c.step(1 / 60);
    for (let i = 0; i < c.x.length; i += 3) expect(Math.abs(c.x[i + 1]! - c.cage.at[i / 3]!.y * d.frame.unit - d.frame.eyeMid.y)).toBeLessThan(0.05);
    c.takeOff();
  });

  test('no legs, nothing to lie against', () => {
    expect(legBalls([], [], 0, -1114)).toEqual([[], []]);
  });
});
