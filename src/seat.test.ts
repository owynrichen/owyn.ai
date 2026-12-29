import { expect, it } from 'vitest';
import * as THREE from 'three';
import { clothUnder, hemWeights } from './seat';

it('from the belt down a garment goes with the hips, above it with the spine', () => {
  const [HIPS, ROOT, CHEST, ARM] = [0, 1, 2, 3];
  const spine = [ROOT, CHEST];
  const own: Array<[number, number]> = [[ROOT, 0.6], [CHEST, 0.3], [ARM, 0.1]];
  expect(hemWeights(-400, own, HIPS, spine)).toBe(own);
  expect(hemWeights(-600, [[ARM, 1]], HIPS, spine)).toEqual([[ARM, 1]]);
  const low = new Map(hemWeights(-600, own, HIPS, spine));
  expect(low.get(HIPS)).toBeCloseTo(0.9);
  expect(low.get(ARM)).toBeCloseTo(0.1);
  expect(low.has(ROOT)).toBe(false);
  const between = new Map(hemWeights(-515, own, HIPS, spine));
  expect(between.get(HIPS)).toBeCloseTo(0.45);
  expect([...between.values()].reduce((a, b) => a + b)).toBeCloseTo(1);
});

it('a seated hem follows the trousers it lies on, and less the further it hangs from them', () => {
  const at = (x: number) => new THREE.Vector3(x, -600, 0), own: Array<[number, number]> = [[7, 1]];
  const under = clothUnder([{ at: at(0), own }, { at: at(200), own: [[8, 1]] }]);
  expect(under(at(10))).toEqual({ own, k: 1 });
  expect(under(at(-45))!.k).toBeCloseTo(0.5);
  expect(under(at(190))!.own).toEqual([[8, 1]]);
  expect(under(at(100))).toBeNull();
});
