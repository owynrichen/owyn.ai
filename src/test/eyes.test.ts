// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { setupEyes } from '../eyes';
import { compile, fakeRenderer } from './fake-webgl';
import { headMesh, synthHead } from './synth-head';

const meshes = (root: THREE.Object3D, n: string) => root.getObjectByName(n) as THREE.Mesh;
const draw = (m: THREE.Mesh, renderer: THREE.WebGLRenderer) => m.onBeforeRender(renderer, null!, null!, null!, null!, null!);
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

describe('eye occlusion', () => {
  it('needs a head with both eyes', () => {
    expect(setupEyes(new THREE.Group())).toBeNull();
    const oneEye = synthHead({ hair: false });
    oneEye.remove(meshes(oneEye, 'eye-R'));
    expect(setupEyes(oneEye)).toBeNull();
    const nested = synthHead({ hair: false });
    new THREE.Group().add(meshes(nested, 'head'));
    expect(setupEyes(nested)).toBeNull();
  });

  it('finds the lid margins: open in the middle, closed toward the corners', () => {
    const occ = setupEyes(synthHead({ hair: false }))!;
    expect(occ.eyes).toHaveLength(2);
    for (const e of occ.eyes) {
      expect(e.radius).toBeCloseTo(0.012, 3);
      expect(e.upper[6]).toBeGreaterThan(0.25);
      expect(e.lower[6]).toBeLessThan(-0.25);
      expect(e.upper[6]! - e.lower[6]!).toBeGreaterThan(e.upper[1]! - e.lower[1]!);
      expect(e.upper.every(Number.isFinite) && e.lower.every(Number.isFinite)).toBe(true);
    }
  });

  it('gives each eye its own shader material and adds a shadow band and a tearline', () => {
    const root = synthHead({ hair: false });
    const shared = meshes(root, 'eye-L').material as THREE.Material;
    setupEyes(root);
    const l = meshes(root, 'eye-L').material as THREE.Material, r = meshes(root, 'eye-R').material as THREE.Material;
    expect(l).not.toBe(shared);
    expect(l).not.toBe(r);
    const shader = compile(l);
    expect(shader.uniforms).toHaveProperty('eyeUpper');
    expect(shader.fragmentShader).toContain('eyeLid( eyeUpper');
    expect(shader.vertexShader).toContain('vEyeW =');
    expect(l.customProgramCacheKey()).toContain('eye-occ');
    for (const n of ['eye-occ-L', 'eye-occ-R', 'eye-tear-L', 'eye-tear-R']) expect(meshes(root, n).userData.eyeBand).toBe(true);
  });

  it('switches each effect with the features', () => {
    const root = synthHead({ hair: false });
    const occ = setupEyes(root)!;
    const uniforms = compile(meshes(root, 'eye-L').material as THREE.Material).uniforms;
    occ.set({ eyeocc: false, tear: true, eyeedge: false });
    expect(uniforms.eyeOn!.value.toArray()).toEqual([0, 0, 1]);
    expect(meshes(root, 'eye-occ-L').visible).toBe(false);
    expect(meshes(root, 'eye-tear-R').visible).toBe(true);
    occ.set({ eyeocc: true, tear: false, eyeedge: true });
    expect(uniforms.eyeOn!.value.toArray()).toEqual([1, 1, 0]);
    expect(meshes(root, 'eye-tear-L').visible).toBe(false);
  });

  it('closes the bands with a blink, once per rendered frame', () => {
    const root = synthHead({ hair: false, keys: ['eyeBlinkLeft'] });
    const head = meshes(root, 'head'), pos = head.geometry.getAttribute('position'), key = head.geometry.morphAttributes.position![0]!;
    // the upper lid of the left eye comes down to the lower one
    for (let i = 0; i < key.count; i++) {
      const y = pos.getY(i) - 0.13, x = pos.getX(i) - 0.03, z = pos.getZ(i) - 0.07;
      key.setXYZ(i, 0, y > 0 && Math.hypot(x, y, z) < 0.015 ? -2 * y : 0, 0);
    }
    setupEyes(root);
    const renderer = fakeRenderer();
    const occ = meshes(root, 'eye-occ-L').geometry.getAttribute('position') as THREE.BufferAttribute;
    const topY = () => mean(Array.from({ length: occ.count / 4 }, (_, b) => occ.getY(b * 4 + 2)));
    const open = topY();
    head.morphTargetInfluences![0] = 1;
    draw(meshes(root, 'eye-L'), renderer);
    const closed = topY();
    expect(closed).toBeLessThan(open - 0.002);
    // same frame: the second eye's draw does no work
    head.morphTargetInfluences![0] = 0;
    draw(meshes(root, 'eye-R'), renderer);
    expect(topY()).toBe(closed);
    renderer.info.render.frame++;
    draw(meshes(root, 'eye-R'), renderer);
    expect(topY()).toBeCloseTo(open);
  });

  it('still makes finite bands for a head with no lid vertices', () => {
    const root = synthHead({ hair: false });
    const bare = headMesh({ lids: false });
    bare.geometry.scale(0.1, 0.1, 0.1);
    meshes(root, 'head').geometry = bare.geometry;
    const occ = setupEyes(root)!;
    expect(occ.eyes[0]!.upper.every((v) => Math.abs(v - 0.2) < 1e-6)).toBe(true);
    expect(occ.eyes[0]!.lower.every((v) => Math.abs(v + 0.3) < 1e-6)).toBe(true);
  });
});
