import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { measureNeck } from './orbit-frame';

describe('neck pivot', () => {
  it('uses the posed geometry instead of the extreme bounds of unused morph targets', () => {
    const geometry = new THREE.BoxGeometry(2, 4, 2);
    const morph = geometry.getAttribute('position').clone();
    for (let i = 0; i < morph.count; i++) morph.setY(i, morph.getY(i) + 20);
    geometry.morphAttributes.position = [morph];
    const mesh = new THREE.Mesh(geometry);
    mesh.updateMorphTargets();
    mesh.position.set(1, 3, 5);
    mesh.updateMatrixWorld(true);
    const { bounds, neck } = measureNeck(mesh);
    expect(new THREE.Box3().setFromObject(mesh).max.y).toBeGreaterThan(20);
    expect(bounds.min.toArray()).toEqual([0, 1, 4]);
    expect(bounds.max.toArray()).toEqual([2, 5, 6]);
    expect(neck.toArray()).toEqual([1, 1.4, 4.8]);
  });
});
