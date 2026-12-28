// Puts the committed wardrobe pieces on the real head and body.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { fit } from '../tools/wardrobe/fit';
import { PLAIN_WEAR } from './wardrobe';
import { extrasOf, fabric, hangGarment, headPiece, loadPieces } from './wear';

let f: Awaited<ReturnType<typeof fit>>;
beforeAll(async () => {
  f = await fit();
  vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation(() => new THREE.Texture());
  vi.stubGlobal('fetch', async (url: string) => {
    const file = `public${String(url).split('?')[0]}`;
    if (file.includes('beret')) return new Response('<html>', { headers: { 'content-type': 'text/html' } });
    return new Response(new Uint8Array(readFileSync(file)), { headers: { 'content-type': 'model/gltf-binary' } });
  });
}, 60_000);

describe('wear', () => {
  test('garments load only with a body; a piece that fails is left out', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const wear = { ...PLAIN_WEAR, outfit: 'suit', hat: 'beret', glasses: 'aviator' };
    expect((await loadPieces(wear, false)).map((p) => p.name)).toEqual(['aviator']);
    expect(info).toHaveBeenCalled();
    expect((await loadPieces(wear, true)).map((p) => [p.name, p.garment])).toContainEqual(['jacket-suit', true]);
    info.mockRestore();
  });

  test('a garment hangs on the body where it was built, skinned to its bones', async () => {
    const { body, skinned } = f.joined;
    const [piece] = await loadPieces({ ...PLAIN_WEAR, outfit: 'flight' }, true);
    const ringMean = new THREE.Vector3(...(extrasOf(piece!).ringMean as [number, number, number]));
    const g = hangGarment(piece!, body, skinned, ringMean);
    body.group.add(g);
    body.group.updateMatrixWorld(true);
    const mesh = g.children[0] as THREE.SkinnedMesh;
    expect(mesh.skeleton).toBe(body.skeleton);
    mesh.skeleton.update();
    const at = mesh.getVertexPosition(0, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
    // on him, not at the origin or metres away
    expect(at.distanceTo(f.joined.eyeMid)).toBeLessThan(600 * f.unit);
    expect(at.y).toBeLessThan(f.joined.eyeMid.y);
  });

  test('glasses sit on the eyes of the head shown, scaled to it, with see-through lenses', async () => {
    const [piece] = await loadPieces({ ...PLAIN_WEAR, glasses: 'aviator' }, false);
    const built = headPiece(piece!, f.joined.eyeMid, f.unit);
    expect(built.children.map((c) => c.name)).toEqual(expect.arrayContaining(['lens-tint', 'lens-shine']));
    const moved = headPiece(piece!, f.joined.eyeMid.clone().setY(f.joined.eyeMid.y + 1), 2 * f.unit);
    const size = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
    expect(size(moved).x).toBeCloseTo(2 * size(built).x, 3);
    expect(new THREE.Box3().setFromObject(moved).getCenter(new THREE.Vector3()).y).toBeGreaterThan(f.joined.eyeMid.y + 0.9);
  });

  test('cloth gets its weave in the shader, flannel its checks; other materials are left alone', () => {
    const compile = (name: string) => {
      const m = fabric(new THREE.MeshStandardMaterial({ name }), 1);
      const sh = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
      m.onBeforeCompile(sh as never, null as never);
      return sh;
    };
    expect(compile('velvet:x').uniforms.weaveMap).toBeDefined();
    expect(compile('flannel:x').fragmentShader).toContain('broad');
    expect(compile('plain:x').uniforms).toEqual({});
  });
});
