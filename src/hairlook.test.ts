import { describe, expect, it } from 'vitest';
import { beardAt, GREY_PATCHES, greyAt, greyHair, HAIR_LOOK, NO_EDGE, PLACE, placeVertices, unroll, beardFullness, FULLER } from './hairlook';
import { SETTINGS } from './settings/registry';

// Owyn's tuned defaults move; the shape tests use the measured baseline with every region at 1 and only the chin grey.
const BASE = { ...HAIR_LOOK, beardMoustache: 1, beardChin: 1, beardCheeks: 1, beardNeck: 1, greySpread: 25, greyHeight: -98, greyChin: 1, greyMoustache: 0, greyJaw: 0, greySides: 0, greyTemples: 0 };

describe('hair look', () => {
  it('every value has a setting in the Hair and beard group, with the same default, inside its range', () => {
    const defs = SETTINGS.filter((d) => d.group === 'hair');
    expect(defs.map((d) => d.key).sort()).toEqual(Object.keys(HAIR_LOOK).sort());
    for (const d of defs) {
      if (d.type !== 'number') throw new Error(d.key);
      expect(d.default).toBe(HAIR_LOOK[d.key as keyof typeof HAIR_LOOK]);
      expect(d.default! >= d.min && d.default! <= d.max, d.key).toBe(true);
      expect(d.apply).toBe('live');
    }
  });

  it('greys in patches: at the chin corners, not in the middle or on the cheeks, and smoothly from hair to hair', () => {
    const L = { ...BASE, grey: 1 };
    for (const s of [-1, 1]) expect(greyAt(L, s * L.greySpread, L.greyHeight)).toBeGreaterThan(0.8);
    expect(greyAt(L, 0, L.greyHeight)).toBeLessThan(0.1);
    expect(greyAt(L, 60, -70)).toBe(0);
    let step = 0;
    for (let u = -50; u < 50; u += 0.5) step = Math.max(step, Math.abs(greyAt(L, u + 0.5, -95) - greyAt(L, u, -95)));
    expect(step).toBeLessThan(0.12);
    expect(greyAt({ ...L, grey: 0 }, L.greySpread, L.greyHeight)).toBe(0);
  });

  it('switches on each patch by its own weight', () => {
    for (const p of GREY_PATCHES.slice(1)) {
      expect(greyAt({ ...BASE, grey: 1 }, p.u, p.v)).toBe(0);
      expect(greyAt({ ...BASE, grey: 1, [p.w]: 1 }, p.u, p.v), p.w).toBeGreaterThan(0.6);
    }
  });

  it('speckle spreads the grey of single hairs around the patch', () => {
    expect(greyHair({ ...HAIR_LOOK, greySpeckle: 0 }, 0.5, 0.9)).toBe(0.5);
    expect(greyHair({ ...HAIR_LOOK, greySpeckle: 1 }, 0.5, 1)).toBe(1);
    expect(greyHair({ ...HAIR_LOOK, greySpeckle: 1 }, 0, 1)).toBe(0);
  });

  it('lowers the cheek line without touching the chin, and scales regions on their own', () => {
    const L = { ...BASE, beardLength: 0.65, beardDensity: 1, beardCheekLine: 10 };
    expect(beardAt(L, 60, -70, 0, 1, false).density).toBeLessThan(0.1);
    expect(beardAt(L, 60, -70, 0, 18, false).density).toBe(1);
    expect(beardAt(L, 0, -90, 0, 1, false).density).toBeCloseTo(1);
    expect(beardAt({ ...L, beardChin: 2 }, 0, -90, 0, NO_EDGE, false).length).toBeCloseTo(1.3);
    expect(beardAt({ ...L, beardChin: 2 }, 60, -70, 0, NO_EDGE, false).length).toBeCloseTo(0.65);
    expect(beardAt({ ...L, beardMoustache: 0.5 }, 0, -55, 0, NO_EDGE, true).length).toBeCloseTo(0.325);
  });

  it('a beard grown past its usual length is fuller too: more hairs and further out at the cheeks', () => {
    const at = (beardLength: number, u = 60, v = -70) => beardAt({ ...HAIR_LOOK, beardLength, beardCheekLine: 0 }, u, v, 0, NO_EDGE, false);
    for (const l of [0.2, 0.39, HAIR_LOOK.beardLength]) {
      expect(beardFullness({ ...HAIR_LOOK, beardLength: l })).toBe(0);
      expect(at(l).density).toBe(HAIR_LOOK.beardDensity);
      expect(at(l).length).toBeCloseTo(l * HAIR_LOOK.beardCheeks);
    }
    expect(at(1.3).density).toBeGreaterThan(HAIR_LOOK.beardDensity * 1.2);
    expect(at(1.8).density).toBeCloseTo(HAIR_LOOK.beardDensity * (1 + FULLER.density));
    expect(at(1.8).length).toBeCloseTo(1.8 * HAIR_LOOK.beardCheeks * (1 + FULLER.cheeks));
    expect(at(1.8, 0, -90).length).toBeCloseTo(1.8 * HAIR_LOOK.beardChin); // the chin only gets longer
  });

  it('trims the neck toward the jaw and leaves two bare spots under the lip', () => {
    const L = { ...BASE, beardLength: 0.65, beardDensity: 1, beardCheekLine: 0, beardNeckline: 20, beardPatchSize: 5, beardPatchSpread: 10, beardPatchHeight: -85 };
    const d = (u: number, v: number, back = 0) => beardAt(L, u, v, 1, NO_EDGE, false, back).density;
    expect(d(0, -120, 5)).toBe(1);
    expect(d(0, -120, 35)).toBe(0);
    expect(beardAt({ ...L, beardNeckline: 60 }, 0, -120, 1, NO_EDGE, false, 35).density).toBe(1);
    expect(d(10, -85)).toBe(0);
    expect(d(-10, -85)).toBe(0);
    expect(d(0, -85)).toBe(1); // the soul patch between them
    expect(beardAt({ ...L, beardPatchSize: 0 }, 10, -85, 0, NO_EDGE, false).density).toBe(1);
  });

  it('measures how far under the jaw each place is', () => {
    const pos = [0, -0.11, 0.0, 0, -0.11, -0.02, 0, -0.04, 0.02];
    const nrm = [0, -1, 0, 0, -1, 0, 0, 0, 1];
    const place = placeVertices(pos, nrm, 1, [0, 0, 0], [1, 1, 0], [0, 0, 0]);
    expect(place[PLACE * 1 + 4]).toBeCloseTo(20);
    expect(place[4]).toBe(0);
    expect(place[PLACE * 2 + 4]).toBe(0);
    expect(placeVertices([0, -0.11, 0], [0, 0, 1], 1, [0, 0, 0], [1], [0])[4]).toBe(0);
  });

  it('unrolls the head: front in the middle, his left positive, eyes near 0', () => {
    expect(unroll(0, 0, 0)[0]).toBe(0);
    expect(unroll(0.05, 0, 0)[0]).toBeGreaterThan(0);
    expect(unroll(0, -0.1, 0)[1]).toBeCloseTo(-97.4);
  });
});
