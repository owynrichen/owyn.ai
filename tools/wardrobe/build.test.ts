// The wardrobe build on the real head and body (geometry only): every catalogue piece comes out, within budget, and the
// aviators stay in front of the face in every face key.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { GLASSES, HATS, OUTFITS } from '../../src/wardrobe.ts';
import { Box3, Vector3 } from 'three';
import { loadMeshes, worldDelta, worldPos } from '../lipsync/geom.ts';

const out = mkdtempSync(join(tmpdir(), 'wardrobe-'));
const names = [...new Set([...Object.values(OUTFITS).flatMap((o) => o.parts), ...Object.keys(HATS), ...Object.keys(GLASSES)])].filter((n) => n !== 'none');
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
      expect(tris, name).toBeLessThan(20000);
      expect(g.scenes[0]!.extras.unit, name).toBeGreaterThan(0);
      // the committed, optimised file
      expect(existsSync(`public/models/wardrobe/${name}.glb`), name).toBe(true);
    }
    for (const part of OUTFITS.suit!.parts) expect(gltf(join(out, `${part}.raw.glb`)).skins).toHaveLength(1);
    // the shirts under a jacket stop inside it: no sleeves to fight the jacket's for depth
    const meshes = await Promise.all(['shirt-flannel', 'shirt-dress'].map((n) => loadMeshes(join(out, `${n}.raw.glb`))));
    for (const m of meshes) for (const mesh of m.values()) expect(new Box3().setFromObject(mesh).getSize(new Vector3()).x).toBeLessThan(0.3);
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
});
