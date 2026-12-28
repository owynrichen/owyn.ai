import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { makeOralMaterial } from '../oral';
import { patchAo, TIER_FEATURES } from '../skin';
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

  it('weaves cloth, and leaves a plain fabric name alone', () => {
    const m = new THREE.MeshStandardMaterial();
    m.name = 'plain:button';
    expect(nodeMaterial(fabric(m, 1))).toBe(m);
  });
});
