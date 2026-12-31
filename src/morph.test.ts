import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { HAIR_LOOK } from './hairlook';
import { freeze, Morph } from './morph';
import { makeStrands } from './strands';
import { synthHead } from './test/synth-head';

describe('morph', () => {
  it('eases from 0 to 1 over its time, a long frame counting as a short one', () => {
    const m = new Morph();
    expect(m.step(0.1)).toBe(false);
    m.start(1);
    expect(m.t).toBe(0);
    m.step(5);
    expect(m.t).toBeGreaterThan(0);
    expect(m.t).toBeLessThan(0.01);
    let steps = 1;
    while (m.step(1 / 60)) steps++;
    expect(steps).toBeGreaterThan(55);
    expect(m.t).toBe(1);
    expect(m.done).toBe(true);
    m.start(0);
    expect(m.t).toBe(1);
  });

  it('keeps what is on screen as the start of the next change', () => {
    const from = new Float32Array([0, 2]);
    freeze(from, [1, 0], 0.5);
    expect([...from]).toEqual([0.5, 1]);
  });

  it('grows a beard by mixing the old hairs toward the new, drawing all either needs', () => {
    const head = synthHead().getObjectByName('head') as THREE.Mesh;
    const bare = { ...HAIR_LOOK, beardCheekLine: 0 };
    const s = makeStrands(head, undefined, {}, 1000, bare)!;
    s.setCount(1000);
    const { local } = (s.mesh.material as THREE.Material).userData.strands;
    const geo = s.mesh.geometry as THREE.InstancedBufferGeometry;
    const read = (name: string) => {
      const a = geo.getAttribute(name);
      return Float32Array.from({ length: 3 * a.count }, (_, i) => a.getComponent((i / 3) | 0, i % 3));
    };
    const from = () => read('sFrom'), to = () => read('sMod');
    const short = { ...bare }, long = { ...bare, beardLength: 1.8 };
    const before = geo.instanceCount, old = to();
    s.setLook(long, true);
    s.setMorph(0);
    expect([...from()]).toEqual([...old]);
    expect(geo.instanceCount).toBeGreaterThan(before * 1.5);
    expect(local.strandPuff.value).toBe(1);
    s.setMorph(0.5);
    expect(local.strandPuff.value).toBeGreaterThan(1.1);
    // trimmed again part way: from where it was, and the long ones drawn until it is done
    const full = to(), grown = geo.instanceCount;
    s.setLook(short, true);
    s.setMorph(0);
    expect(from()[0]).toBeCloseTo((old[0]! + full[0]!) / 2);
    expect(geo.instanceCount).toBe(grown);
    s.setMorph(1);
    expect(geo.instanceCount).toBe(before);
    expect(local.strandPuff.value).toBe(1);
    s.dispose();
  }, 30000);
});
