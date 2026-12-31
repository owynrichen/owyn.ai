import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { addFaceNormals, faceRig, smileOf } from './facerig';
import { RESTING, wrinkleMap, wrinkleWeights } from './wrinkles';

const NONE = { Left: 0, Right: 0 };

describe('faceRig', () => {
  it('lifts the cheeks with a smile, on every head', () => {
    const w: Record<string, number> = { mouthSmileLeft: 0.8 };
    faceRig(w, smileOf(w), false);
    expect(w.cheekSquintLeft).toBeCloseTo(0.48);
    expect(w.cheekSquintRight).toBeUndefined();
    expect(w).not.toHaveProperty('corrSmileSquintLeft');
  });
  it('keeps the cheeks up while speech takes the corners away', () => {
    const w: Record<string, number> = { mouthSmileLeft: 0 };
    faceRig(w, { Left: 0.8, Right: 0 }, true);
    expect(w.cheekSquintLeft).toBeCloseTo(0.48);
  });
  it('keeps a stronger cheek than the smile asks for', () => {
    const w: Record<string, number> = { cheekSquintLeft: 0.9 };
    faceRig(w, { Left: 0.5, Right: 0 }, true);
    expect(w.cheekSquintLeft).toBe(0.9);
  });
  it('adds the correctives as products', () => {
    const w: Record<string, number> = { browInnerUp: 0.5, browDownLeft: 0.4, browDownRight: 0.4, cheekSquintRight: 0.5, eyeSquintRight: 0.6 };
    faceRig(w, NONE, true);
    expect(w.corrWorry).toBeCloseTo(0.2);
    expect(w.corrSmileSquintRight).toBeCloseTo(0.3);
  });
  it('holds the corners of an open smile up, but not on closed or rounded sounds', () => {
    const w: Record<string, number> = { mouthSmileLeft: 0.6, jawOpen: 0.4 };
    faceRig(w, smileOf(w), true);
    expect(w.corrSmileJawLeft).toBeCloseTo(0.6);
    expect(w).not.toHaveProperty('corrSmileJawRight');
    const closed: Record<string, number> = { mouthSmileLeft: 0.6, jawOpen: 0.4, lipClosed: 1 };
    faceRig(closed, smileOf(closed), true);
    expect(closed).not.toHaveProperty('corrSmileJawLeft');
    const barely: Record<string, number> = { mouthSmileLeft: 0.6, jawOpen: 0.017 };
    faceRig(barely, smileOf(barely), true);
    expect(barely.corrSmileJawLeft).toBeCloseTo(0.06);
  });
  it('lifts the mouth in a smile with shut lips, not in an open one, a faint one or on a sound', () => {
    const shut = (w: Record<string, number>) => (faceRig(w, smileOf(w), true), w.corrSmileShutLeft ?? 0);
    expect(shut({ mouthSmileLeft: 1 })).toBeCloseTo(1);
    expect(shut({ mouthSmileLeft: 0.575 })).toBeCloseTo(0.5);
    expect(shut({ mouthSmileLeft: 0.1 })).toBe(0);
    expect(shut({ mouthSmileLeft: 1, jawOpen: 0.17 })).toBe(0);
    expect(shut({ mouthSmileLeft: 1, mouthUpperUpLeft: 0.5 })).toBe(0);
    expect(shut({ mouthSmileLeft: 1, lipClosed: 1 })).toBe(0);
    expect(shut({ mouthSmileLeft: 1, lipSpread: 0.5 })).toBeCloseTo(0.5);
  });
  it('stops a blink at the raised lower lid, and leaves a plain one alone', () => {
    const plain: Record<string, number> = { eyeBlinkLeft: 1 };
    faceRig(plain, NONE, true);
    expect(plain).toEqual({ eyeBlinkLeft: 1 });
    const squint: Record<string, number> = { eyeBlinkLeft: 1, eyeSquintLeft: 1 };
    faceRig(squint, NONE, true);
    expect(squint.eyeBlinkLeft).toBeGreaterThan(0.6);
    expect(squint.eyeBlinkLeft).toBeLessThan(0.85);
  });
});

describe('addFaceNormals', () => {
  const head = (keys: string[]) => {
    const g = new THREE.PlaneGeometry(1, 1, 4, 4);
    const n = g.getAttribute('position').count;
    // each key bends the plane: z = x
    g.morphAttributes.position = keys.map(() => new THREE.BufferAttribute(new Float32Array(3 * n).map((_, i) => (i % 3 === 2 ? g.getAttribute('position').getX((i - 2) / 3) : 0)), 3));
    g.morphTargetsRelative = true;
    const m = new THREE.Mesh(g);
    m.morphTargetDictionary = Object.fromEntries(keys.map((k, i) => [k, i]));
    return m;
  };
  it('turns the normals of face keys and leaves the mouth alone', () => {
    const m = head(['jawOpen', 'browInnerUp', 'corrWorry']);
    expect(addFaceNormals(m)).toBe(true);
    const [jaw, brow] = m.geometry.morphAttributes.normal!;
    expect(Math.max(...(jaw!.array as Float32Array).map(Math.abs))).toBe(0);
    expect(brow!.getX(12)).toBeCloseTo(-Math.SQRT1_2);
    expect(brow!.getZ(12)).toBeCloseTo(Math.SQRT1_2 - 1);
  });
  it('skips heads without the correctives', () => {
    expect(addFaceNormals(head(['jawOpen', 'browInnerUp']))).toBe(false);
  });
});

describe('wrinkles', () => {
  it('rest at what his face shows and follow their own muscles', () => {
    const [l, r, m] = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector3()] as const;
    wrinkleWeights({ jawOpen: 1, lipRound: 1 }, l, r, m);
    const rest = [RESTING.forehead, 0, RESTING.eyes, RESTING.fold];
    expect([...l.toArray(), ...r.toArray(), ...m.toArray()]).toEqual([...rest, ...rest, RESTING.forehead, 0, 0]);
    wrinkleWeights({ mouthSmileLeft: 1, cheekSquintLeft: 0.6 }, l, r, m);
    expect(Math.max(...l.toArray())).toBeGreaterThan(0.5);
    expect(r.toArray()).toEqual(rest);
  });
  it('frown as deep as he does on a head whose brows bunch the skin, and change nothing else', () => {
    const depth = (knot: boolean, channel: number) => wrinkleMap({ x: 28, y: -65 }, 128, knot).data.reduce((a, v, i) => (i % 4 === channel ? Math.min(a, v) : a), 0);
    expect(depth(true, 1)).toBeLessThan(2 * depth(false, 1));
    for (const c of [0, 2, 3]) expect(depth(true, c)).toBe(depth(false, c));
  });
  it('are shallow grooves', () => {
    const { data } = wrinkleMap({ x: 28, y: -65 }, 128);
    let [lo, hi] = [0, 0];
    for (const v of data) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
    expect(lo).toBeLessThan(-0.05);
    expect(lo).toBeGreaterThan(-0.6);
    expect(hi).toBeLessThan(0.2);
  });
});
