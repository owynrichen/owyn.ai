import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { eyesTo60 } from './eyespan';
import { faceFrame } from './skin';

describe('eye span', () => {
  it('sizes a face by its eyes, and by what the head says about them once they were moved', () => {
    const root = new THREE.Group();
    const add = (name: string, x: number) => {
      const o = new THREE.Object3D();
      o.name = name;
      o.position.x = x;
      root.add(o);
      return o;
    };
    const head = add('head', 0), l = add('eye-L', 0.03), r = add('eye-R', -0.03);
    expect(eyesTo60()).toBe(1);
    expect(faceFrame(root)!.ipd).toBeCloseTo(0.06, 6);
    l.position.x = 0.0288;
    r.position.x = -0.0288;
    head.userData.eyesMm = 57.6;
    expect(faceFrame(root)!.ipd).toBeCloseTo(0.06, 6);
  });
});
