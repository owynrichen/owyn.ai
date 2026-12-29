// The wardrobe build on the real head and body (geometry only): every catalogue piece comes out, within budget, and the
// aviators stay in front of the face in every face key.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { GLASSES, HATS, OUTFITS } from '../../src/wardrobe.ts';
import { Box3, Vector3 } from 'three';
import { loadMeshes, worldDelta, worldPos } from '../lipsync/geom.ts';
import { fighting } from './fights.ts';
import { fit } from './fit.ts';
import { garments } from './garments.ts';
import type { Mesh } from './geo.ts';
import { BENDS, poser, sweep } from './pose.ts';
import { measured, sheets } from './suit.ts';
import { through } from './through.ts';

const out = mkdtempSync(join(tmpdir(), 'wardrobe-'));
const names = [...new Set([...Object.values(OUTFITS).flatMap((o) => [...o.parts, ...o.lower]), ...Object.keys(HATS), ...Object.keys(GLASSES)])].filter((n) => n !== 'none');
const gltf = (file: string) => {
  const b = readFileSync(file);
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as { accessors: { count: number }[]; meshes: { primitives: { indices: number }[] }[]; scenes: { extras: { eyeMid: number[]; unit: number } }[]; skins?: unknown[] };
};

afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('wardrobe build', () => {
  test('writes every catalogue piece, within budget', async () => {
    const argv = process.argv;
    process.argv = ['node', 'build.ts', '--raw', '--out', out];
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await import('./build.ts');
    } finally {
      process.argv = argv;
      log.mockRestore();
    }
    for (const name of names) {
      const g = gltf(join(out, `${name}.raw.glb`));
      const tris = g.meshes.reduce((s, m) => s + g.accessors[m.primitives[0]!.indices]!.count / 3, 0);
      expect(tris, name).toBeGreaterThan(100);
      expect(tris, name).toBeLessThan(25000); // sleeves to the wrists and cloth to the waist (the clown suit is the most)
      expect(g.scenes[0]!.extras.unit, name).toBeGreaterThan(0);
      // the committed, optimised file
      expect(existsSync(`public/models/wardrobe/${name}.glb`), name).toBe(true);
    }
    for (const part of OUTFITS.suit!.parts) expect(gltf(join(out, `${part}.raw.glb`)).skins).toHaveLength(1);
    // the shirts under a jacket stop inside it: no sleeves to fight the jacket's for depth
    const meshes = await Promise.all(['shirt-flannel', 'shirt-dress'].map((n) => loadMeshes(join(out, `${n}.raw.glb`))));
    for (const m of meshes) for (const mesh of m.values()) expect(new Box3().setFromObject(mesh).getSize(new Vector3()).x).toBeLessThan(0.3);
  }, 300_000);

  test('every outfit has trousers and shoes that stand on the floor', async () => {
    const span = async (name: string) => {
      const meshes = await loadMeshes(join(out, `${name}.raw.glb`));
      const { eyeMid, unit, floor } = gltf(join(out, `${name}.raw.glb`)).scenes[0]!.extras as { eyeMid: number[]; unit: number; floor: number };
      let low = Infinity, high = -Infinity;
      for (const m of meshes.values()) {
        const at = worldPos(m);
        for (let i = 1; i < at.length; i += 3) {
          const y = (at[i]! - eyeMid[1]!) / unit;
          [low, high] = [Math.min(low, y), Math.max(high, y)];
        }
      }
      return { low, high, floor };
    };
    for (const [id, o] of Object.entries(OUTFITS)) {
      expect(o.lower.length, id).toBeGreaterThanOrEqual(2);
      const shoes = await span(o.lower.at(-1)!);
      expect(shoes.low - shoes.floor, id).toBeCloseTo(0, 0);
      const cloth = await span(o.lower[0]!);
      // the legs come down to the shoes or to the stockings' ankles, and up to the waist
      expect(cloth.low, id).toBeGreaterThan(cloth.floor + 40);
      expect(cloth.low, id).toBeLessThan(shoes.high);
      expect(cloth.high, id).toBeGreaterThan(-610);
    }
  }, 120_000);

  test('no face key brings brows, lashes or skin through a lens', async () => {
    const meshes = await loadMeshes('public/models/head.glb');
    const [l, r] = ['eye-L', 'eye-R'].map((n) => new Box3().setFromObject(meshes.get(n)!).getCenter(new Vector3()));
    const eyeMid = l!.clone().add(r!).multiplyScalar(0.5).toArray(), unit = l!.distanceTo(r!) / 60;
    const mm = (a: ArrayLike<number>) => Array.from({ length: a.length / 3 }, (_, i) => [0, 1, 2].map((k) => (a[3 * i + k]! - eyeMid[k]!) / unit));
    // the lens as written
    const raw = await loadMeshes(join(out, 'aviator.raw.glb'));
    const lens = mm(worldPos(raw.get('lensaviator')!));
    const headMesh = meshes.get('head')!, rest = worldPos(headMesh);
    const keys = Object.keys(headMesh.morphTargetDictionary ?? {});
    const keyed = (k: string) => {
      const d = worldDelta(headMesh, k)!;
      return mm(rest.map((v, i) => v + d[i]!));
    };
    const fine = mm(worldPos(meshes.get('facial-hair')!));
    expect(keys.length).toBeGreaterThan(50);
    for (const q of [fine, mm(rest), ...keys.map(keyed)]) {
      // the nose is between the lenses, not behind one
      const near = q.filter((p) => Math.abs(p[0]!) > 17 && Math.abs(p[0]!) < 64 && p[1]! > -27 && p[1]! < 16 && p[2]! > -30);
      let worst = Infinity;
      for (const l of lens) for (const p of near) if (Math.abs(p[0]! - l[0]!) < 2 && Math.abs(p[1]! - l[1]!) < 2) worst = Math.min(worst, l[2]! - p[2]!);
      expect(worst).toBeGreaterThan(1);
    }
  }, 120_000);

  // docs/art/wardrobe.md, "Suit measurements": the references are in real mm, the head is in face mm (1 = 1.11 real)
  test('the suit keeps to the menswear references', () => {
    const real = (v: number) => v * 1.11;
    const within = (v: number, lo: number, hi: number, what: string) => {
      expect(v, what).toBeGreaterThanOrEqual(lo);
      expect(v, what).toBeLessThanOrEqual(hi);
    };
    const m = measured as Record<string, number>;
    within(real(m.collarBand! - m.neck!), 15, 27, 'a finger of room all round');
    within(real(m.standFront!), 17, 22, 'front band');
    within(real(m.standBack!), 25, 38, 'back band');
    within(real(m.pointLength!), 70, 89, 'point length');
    within(m.spread!, 50, 70, 'point collar spread, degrees');
    within(real(m.showsAboveJacket!), 13, 19, 'shirt collar above the jacket');
    within(real(m.lapel!), 76, 89, 'lapel');
    // a padded but natural shoulder: the line's fall from the neck, and its width over the upper arms
    within(m.shoulderSlope!, 18, 28, 'shoulder slope, degrees');
    within(real(m.shoulderWidth!), 480, 560, 'width across the shoulders');
    // from the front, three quarters and the side the collar stays close to the neck's own outline
    for (const k of ['silhouetteFront', 'silhouetteThreeQuarter', 'silhouetteSide']) within(m[k]!, 1, 1.25, k);
  });

  test('from every side the tie passes under the collar and nothing comes through what covers it', () => {
    const s = sheets as Record<string, Mesh>;
    // [under, over], inside out; the knot lies over the band's front and under the leaves
    const pairs = [['knot', 'leaves'], ['blade', 'leaves'], ['shirt', 'leaves'], ['shirt', 'blade'], ['blade', 'jacket'], ['blade', 'lapels'], ['shirt', 'jacket'], ['shirt', 'lapels'], ['leaves', 'lapels']] as const;
    for (const [under, over] of pairs)
      for (let yaw = -90; yaw <= 90; yaw += 15)
        for (const pitch of [-10, 0, 20]) expect(through(s[under]!, s[over]!, yaw, pitch), `${under} through ${over} at ${yaw}/${pitch}`).toBeLessThan(0.001);
  }, 120_000);

  test('no gesture brings the shirt through the jacket', async () => {
    const f = await fit(), g = garments(f), at = poser(f);
    const jacket = g['jacket-suit']!, sleeves = jacket.filter((p) => p.name.endsWith('sleeves'));
    const cloth = jacket.filter((p) => !/sleeves|cuffs/.test(p.name));
    for (const [name, pose] of Object.entries(sweep())) {
      const posed = at(pose);
      for (const shirt of ['shirt-dress', 'shirt-open']) {
        // (the shirt's front; its collar lies over the jacket's)
        const under = posed(...g[shirt]!.filter((p) => p.name.endsWith('dress-shirt')));
        for (const yaw of [-60, -45, -20, 0, 20, 45, 60]) {
          expect(through(under, posed(...cloth), yaw, 0, 2), `${shirt} through the jacket, ${name} at ${yaw}`).toBeLessThan(0.001);
          // (a forearm laid against him may press in a little)
          expect(through(under, posed(...sleeves), yaw, 0, 2), `${shirt} through a sleeve, ${name} at ${yaw}`).toBeLessThan(0.005);
        }
      }
    }
  }, 300_000);

  test('no bend of the trunk brings the shirt through the jacket, or drags its hem', async () => {
    const f = await fit(), g = garments(f), at = poser(f), { rest, listen } = sweep();
    for (const [name, bend] of Object.entries(BENDS))
      for (const pose of [rest!, listen!]) {
        const posed = at(pose, bend);
        const under = posed(...g['shirt-dress']!.filter((p) => p.name.endsWith('dress-shirt')));
        const cloth = posed(...g['jacket-suit']!.filter((p) => !/sleeves|cuffs/.test(p.name)));
        for (const yaw of [-60, -20, 20, 60]) expect(through(under, cloth, yaw, 0, 2), `${name} at ${yaw}`).toBeLessThan(0.001);
        // the hem stays with the hips: 60 mm below the waist, at most a few degrees of what the chest does
        const shirt = { name: 'shirt', mesh: { P: f.shirt.P, F: f.shirt.F }, W: f.shirt.W } as never;
        const moved = posed(shirt).P;
        f.shirt.P.forEach((p, i) => p[1] < -660 && expect(Math.hypot(...p.map((v, k) => v - moved[i]![k]!)), `hem, ${name}`).toBeLessThan(15));
      }
  }, 120_000);

  test('no gesture brings his arms through the jacket sleeves', async () => {
    const f = await fit(), at = poser(f);
    const sleeves = garments(f)['jacket-suit']!.filter((p) => p.name.endsWith('sleeves'));
    const arm = { name: 'arm', mesh: { P: f.skin.P, F: f.skin.F.filter((t) => t.every((i) => Math.abs(f.skin.P[i]![0]) > 160 && f.skin.P[i]![1] < -360 && f.skin.P[i]![1] > -600)) }, W: f.skin.W } as never;
    for (const [name, pose] of Object.entries(sweep())) {
      const posed = at(pose);
      for (const yaw of [-60, -20, 0, 20, 60]) expect(through(posed(arm), posed(...sleeves), yaw), `${name} at ${yaw}`).toBeLessThan(0.006);
    }
  }, 300_000);

  test('no gesture tears a garment out into sheets', async () => {
    const f = await fit(), g = garments(f), at = poser(f);
    for (const [name, pose] of Object.entries(sweep())) {
      const posed = at(pose);
      for (const [garment, parts] of Object.entries(g))
        for (const part of parts) {
          const moved = posed(part).P;
          let worst = 0;
          for (const t of part.mesh.F)
            for (let k = 0; k < 3; k++) {
              const a = t[k]!, b = t[(k + 1) % 3]!;
              worst = Math.max(worst, Math.hypot(...moved[a]!.map((v, i) => v - moved[b]![i]!)) - Math.hypot(...part.mesh.P[a]!.map((v, i) => v - part.mesh.P[b]![i]!)));
            }
          // (it was 230 mm, sleeves weighted to the trunk beside them)
          expect(worst, `${garment} ${part.name}, ${name}`).toBeLessThan(90);
        }
    }
  }, 300_000);

  test('the scarf does not fight the jacket or the shirt for depth', async () => {
    const load = async (n: string): Promise<Mesh> => {
      const out_: Mesh = { P: [], F: [] };
      for (const mesh of (await loadMeshes(join(out, `${n}.raw.glb`))).values()) {
        const at = worldPos(mesh), base = out_.P.length, idx = mesh.geometry.index!;
        // metres to mm, near enough to face mm for a distance
        for (let i = 0; i < at.length; i += 3) out_.P.push([at[i]! * 1000, at[i + 1]! * 1000, at[i + 2]! * 1000]);
        for (let i = 0; i < idx.count; i += 3) out_.F.push([base + idx.getX(i), base + idx.getX(i + 1), base + idx.getX(i + 2)]);
      }
      return out_;
    };
    const [scarf, jacket, shirt] = await Promise.all(['scarf', 'jacket-field', 'shirt-flannel'].map(load));
    // (it was 3 % and 2.5 % before owyn-wkk.47)
    expect(fighting(scarf!, jacket!)).toBeLessThan(0.002);
    expect(fighting(scarf!, shirt!)).toBeLessThan(0.002);
    expect(fighting(shirt!, jacket!)).toBeLessThan(0.002);
  }, 120_000);
});
