import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { fitShadowCamera, type ShadowBounds } from './lighting';

const bounds: ShadowBounds = { x: 0, z: -0.02, y0: -0.5, y1: 0.3, radius: 0.33 };

describe('fitShadowCamera', () => {
  it.each([[-0.95, 0.8, 1.6], [1.6, 0.1, 1.1], [0, 1, 0], [-1.6, 1.1, -0.5]])('covers the whole cylinder for a light from %f %f %f without moving it', (x, y, z) => {
    const light = new THREE.DirectionalLight();
    light.position.set(x, y, z);
    light.updateMatrixWorld();
    fitShadowCamera(light, bounds);
    expect(light.position.toArray()).toEqual([x, y, z]);
    const cam = light.shadow.camera;
    light.shadow.updateMatrices(light);
    for (let a = 0; a < 16; a++)
      for (const h of [bounds.y0, bounds.y1]) {
        const p = new THREE.Vector3(bounds.x + bounds.radius * Math.cos(a), h, bounds.z + bounds.radius * Math.sin(a)).project(cam);
        expect(Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))).toBeLessThanOrEqual(1 + 1e-6);
      }
  });
});
