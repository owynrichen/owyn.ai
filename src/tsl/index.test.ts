import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { float, vec3 } from 'three/tsl';
import { describe, expect, it, vi } from 'vitest';
import { makeOralMaterial } from '../oral';
import { makeSkinMaterial, patchAo, setWrinkles, TIER_FEATURES } from '../skin';
import { fabric } from '../wear';
import { nodeMaterial } from '.';
import { OwynLighting } from './lighting';

const lighting = (m: THREE.Material) => (m as MeshStandardNodeMaterial).setupLightingModel();

describe('node materials', () => {
  it('leaves a material without a patch to the renderer', () => {
    const m = new THREE.MeshStandardMaterial();
    expect(nodeMaterial(m)).toBe(m);
  });

  it('ports the AO bake, keeping the material class', () => {
    const m = new THREE.MeshStandardMaterial({ color: 0x123456, roughness: 0.3 });
    patchAo(m, 0.8);
    const n = nodeMaterial(m) as MeshStandardNodeMaterial;
    expect(n).toBeInstanceOf(MeshStandardNodeMaterial);
    expect([n.color.getHex(), n.roughness]).toEqual([0x123456, 0.3]);
    expect(lighting(n)).toBeInstanceOf(OwynLighting);
  });

  it('keeps the light dimmer where followLips writes it', () => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
    mesh.name = 'tongue';
    const m = makeOralMaterial(mesh, TIER_FEATURES.high);
    const n = nodeMaterial(m) as MeshPhysicalNodeMaterial;
    expect(n).toBeInstanceOf(MeshPhysicalNodeMaterial);
    expect(n.userData.oral).not.toBe(m.userData.oral);
    expect(n.userData.oral.oralLight.value).toBe(1);
    expect(n.colorNode && n.roughnessNode && n.normalNode).toBeTruthy();
  });

  /** runs a material's lighting hooks on stand-ins for the light: the node graph is built, not compiled */
  const shade = (m: THREE.Material, clearcoat = false) => {
    const sum = () => vec3(0).toVar() as any;
    const reflectedLight = { directDiffuse: sum(), directSpecular: sum(), indirectDiffuse: sum(), indirectSpecular: sum() };
    const model = lighting(m) as unknown as OwynLighting & { clearcoatSpecularDirect: unknown; clearcoatSpecularIndirect: unknown; sheenSpecularIndirect: unknown };
    if (clearcoat) Object.assign(model, { clearcoatSpecularDirect: sum(), clearcoatSpecularIndirect: sum() });
    Object.assign(model, { sheenSpecularDirect: sum(), sheenSpecularIndirect: sum(), multiScatteringCompensation: vec3(1) });
    const lightNode = { shadowNode: float(0.5), baseColorNode: vec3(1) };
    model.direct({ lightDirection: vec3(0, 0, 1), lightColor: vec3(1), lightNode, reflectedLight }, { object: { receiveShadow: true } } as never);
    model.ambientOcclusion({ context: { reflectedLight, ambientOcclusion: float(1).toVar() } } as never);
  };

  it('builds the light of teeth and tongue at every tier', () => {
    for (const name of ['teeth-upper', 'tongue'])
      for (const tier of ['high', 'low'] as const) {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
        mesh.name = name;
        const n = nodeMaterial(makeOralMaterial(mesh, TIER_FEATURES[tier]));
        expect(() => shade(n)).not.toThrow();
      }
  });

  it('builds the eye shading, clearcoat and all, from the uniforms setupEyes fills', () => {
    const m = new THREE.MeshPhysicalMaterial({ clearcoat: 1 });
    patchAo(m);
    m.userData.eye = {
      eyeUpper: { value: new Float32Array(13) }, eyeLower: { value: new Float32Array(13) }, eyeCentreW: { value: new THREE.Vector3() },
      eyeBasisW: { value: new THREE.Matrix3() }, eyeOn: { value: new THREE.Vector3(1, 1, 1) }, eyeCorners: { value: new THREE.Vector2(-0.6, 0.6) },
    };
    expect(() => shade(nodeMaterial(m), true)).not.toThrow();
  });

  const skin = (tier: 'high' | 'mid' | 'low', map: boolean, eyeLines: boolean) => {
    const frame = { eyeMid: new THREE.Vector3(), ipd: 0.06, wrinkles: new THREE.DataTexture(), eyeLines };
    const base = new THREE.MeshStandardMaterial({ map: map ? new THREE.Texture() : null, normalMap: map ? new THREE.Texture() : null });
    return makeSkinMaterial(base, TIER_FEATURES[tier], frame, new THREE.Texture(), map ? undefined : new THREE.Color(1, 1, 1));
  };

  it('builds the skin at every tier, with and without the skin image and its normal map', () => {
    for (const tier of ['high', 'mid', 'low'] as const)
      for (const [map, eyeLines] of [[false, false], [true, false], [true, true]] as const) {
        const n = nodeMaterial(skin(tier, map, eyeLines)) as MeshPhysicalNodeMaterial;
        expect(n.roughnessNode).toBeTruthy();
        expect(() => shade(n)).not.toThrow();
      }
  });

  it('gives setWrinkles the uniforms the node material reads', () => {
    const n = nodeMaterial(skin('high', false, false));
    setWrinkles(n, { jawOpen: 1 });
    expect(n.userData.skinUniforms.skinLipsMeet.value).toBeLessThan(0.1);
    expect(n.userData.skinUniforms.skinLipsMeet.isUniformNode).toBe(true);
  });

  it('takes the position before skinning and the normal after it', () => {
    const n = nodeMaterial(skin('high', false, false)) as MeshPhysicalNodeMaterial;
    const object = { isSkinnedMesh: false }, geometry = { morphAttributes: {} };
    expect(() => n.setupPosition({ object, geometry } as never)).not.toThrow();
  });

  it('weaves every kind of cloth', () => {
    vi.spyOn(THREE.TextureLoader.prototype, 'load').mockReturnValue(new THREE.Texture() as THREE.Texture<HTMLImageElement>);
    for (const kind of ['hopsack', 'flannel', 'velvet']) {
      const m = new THREE.MeshStandardMaterial();
      m.name = `${kind}:x`;
      const n = nodeMaterial(fabric(m, 1)) as MeshStandardNodeMaterial;
      expect(n.colorNode && n.normalNode).toBeTruthy();
    }
    vi.restoreAllMocks();
  });

  it('weaves cloth, and leaves a plain fabric name alone', () => {
    const m = new THREE.MeshStandardMaterial();
    m.name = 'plain:button';
    expect(nodeMaterial(fabric(m, 1))).toBe(m);
  });
});
