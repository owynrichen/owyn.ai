import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bakeHead, skinLut, TIER_FEATURES } from './skin';

const px = (t: THREE.DataTexture, x: number, y: number) => {
  const d = t.image.data as Uint8Array;
  const o = (y * t.image.width + x) * 4;
  return [d[o]!, d[o + 1]!, d[o + 2]!].map((v) => (v / 255) ** 2); // stored as sqrt
};

describe('pre-integrated skin LUT', () => {
  const lut = skinLut();
  const w = lut.image.width, h = lut.image.height;
  it('is ~Lambert on flat skin in full light and dark facing away', () => {
    expect(px(lut, w - 1, 0)[0]).toBeGreaterThan(0.9);
    expect(px(lut, 0, 0)[1]).toBeLessThan(0.05);
  });
  it('scatters red past the terminator on curved skin', () => {
    const [r, g, b] = px(lut, Math.round(w * 0.45), h - 1);
    expect(r).toBeGreaterThan(g!);
    expect(g).toBeGreaterThan(b! * 0.9);
  });
});

describe('quality tiers', () => {
  it('only drop features going down', () => {
    for (const [hi, lo] of [['high', 'mid'], ['mid', 'low']] as const)
      for (const k of Object.keys(TIER_FEATURES.high) as Array<keyof typeof TIER_FEATURES.high>)
        if (TIER_FEATURES[lo][k]) expect(TIER_FEATURES[hi][k]).toBe(true);
  });
});

describe('bake', () => {
  it('lights the teeth as seen in an open mouth, not as covered by the closed lips', () => {
    const root = new THREE.Group();
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.004));
    head.name = 'head';
    head.position.z = 0.02;
    // "opening" moves the slab up out of the way
    const up = new Float32Array(head.geometry.getAttribute('position').count * 3).map((_, i) => (i % 3 === 1 ? 0.5 : 0));
    head.geometry.morphAttributes.position = [new THREE.BufferAttribute(up, 3)];
    head.morphTargetDictionary = { lipUpperUp: 0 };
    const part = (name: string) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.01, 0.01));
      m.name = name;
      return m;
    };
    const [teeth, other] = [part('teeth-upper'), part('other')];
    root.add(head, teeth, other);
    bakeHead(root);
    const front = (m: THREE.Mesh) => {
      const [n, ao] = [m.geometry.getAttribute('normal'), m.geometry.getAttribute('aoBake')];
      return Math.max(...Array.from({ length: n.count }, (_, i) => (n.getZ(i) > 0.9 ? ao.getX(i) : 0)));
    };
    expect(front(teeth)).toBeGreaterThan(0.9);
    expect(front(other)).toBeLessThan(0.6);
  });
  it('occludes a vertex in a concave fold more than one in the open', () => {
    const root = new THREE.Group();
    // a "head" sphere and a slab right in front of its +z pole; a -z pole stays open
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 24, 16));
    head.name = 'head';
    const slab = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.01));
    slab.position.z = 0.115;
    root.add(head, slab);
    const r = bakeHead(root)!;
    expect(r.vertices).toBe(head.geometry.getAttribute('position').count);
    const bake = head.geometry.getAttribute('skinBake');
    const pos = head.geometry.getAttribute('position');
    let front = 1, back = 0;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getZ(i) > 0.099) front = Math.min(front, bake.getX(i));
      if (pos.getZ(i) < -0.099) back = Math.max(back, bake.getX(i));
    }
    expect(front).toBeLessThan(back - 0.2);
    expect(back).toBeGreaterThan(0.85);
    expect(bake.getW(0)).toBe(1);
  });
  it('lets no light into the nostrils a head marks as hollow', () => {
    const root = new THREE.Group();
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 24, 16));
    head.name = 'head';
    const n = head.geometry.getAttribute('position').count;
    head.geometry.setAttribute('_hollow', new THREE.BufferAttribute(new Float32Array(n).map((_, i) => (i === 5 ? 1 : 0)), 1));
    root.add(head);
    bakeHead(root);
    const bake = head.geometry.getAttribute('skinBake');
    expect([bake.getW(5), bake.getZ(5), bake.getW(6)]).toEqual([expect.closeTo(0.04), 1, 1]);
  });
});
