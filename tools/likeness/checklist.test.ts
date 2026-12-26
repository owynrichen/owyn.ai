import { describe, expect, it } from 'vitest';
import { CHECKS, evaluate, perceptualChecks } from './checklist';

const row = (id: string, runs: Array<Record<string, number>>) => evaluate(runs, CHECKS).find((r) => r.check.id === id)!;

describe('realism checklist', () => {
  it('fails the painted beard: isotropic, flat, low, speckled', () => {
    const m = {
      'real.beard.neutral.front.strandCoh': 0.32, 'real.beard.parallax.heightMm': 0.6, 'real.beard.neutral.edgeSpecks': 205,
      'real.tex.jaw.L.fine.log2': -1.3, 'real.tex.jaw.L.pore.log2': -0.8,
    };
    for (const id of ['beard.strands', 'beard.edgeSpecks', 'beard.contrast']) expect(row(id, [m])).toMatchObject({ pass: false, check: { block: true } });
    // advisory while Owyn wears it short (owyn-9ah.106)
    expect(row('beard.height', [m]).pass).toBe(false);
    expect(row('beard.height', [m]).check.block).toBeFalsy();
  });

  // b5's own numbers (owyn-9ah.90): it passed every other skin check
  it('fails the blocky eyes and mouth of b5', () => {
    const m = { 'real.patch.periocular.block': 0.23, 'real.patch.periocular.chroma': 6.5, 'real.patch.perioral.block': 0.27, 'real.patch.lips.bare': 0.73 };
    for (const id of ['skin.periocular.block', 'skin.periocular.chroma', 'skin.perioral.block', 'skin.lips.bare']) expect(row(id, [m])).toMatchObject({ pass: false, check: { block: true } });
  });

  // b6's own numbers (owyn-9ah.94): Owyn found it too smooth and not like him
  it('fails the smooth, generated eye skin of b6', () => {
    const m = {
      'real.detail.underEye.level': -1.08, 'real.detail.canthus.level': -1.48, 'real.detail.underEye.even': -0.99, 'real.detail.crowsFeet.even': -1.11, 'real.detail.canthus.even': -1.4,
      'real.detail.lids.match': 0.25, 'real.detail.underEye.match': 0.33, 'real.detail.crowsFeet.match': 0.13, 'real.detail.canthus.match': -0.32,
    };
    for (const id of ['skin.underEye.detail', 'skin.canthus.detail', 'skin.eyes.even', 'skin.eyes.match', 'skin.canthus.match']) expect(row(id, [m])).toMatchObject({ pass: false, check: { block: true } });
  });

  it('allows detail as strong as in his photos, not stronger', () => {
    const m = { 'real.patch.periocular.block': 0.2, 'real.patch.periocular.flat': 0, 'real.detail.photo.periocular.strong0': 0.5, 'real.detail.photo.periocular.strong1': 0.23 };
    expect(row('skin.periocular.block', [{ ...m, 'real.detail.periocular.strong': 0.3 }]).pass).toBe(true);
    expect(row('skin.periocular.block', [{ ...m, 'real.detail.periocular.strong': 0.7 }]).pass).toBe(false);
    expect(row('skin.periocular.block', [{ 'real.patch.periocular.block': 0.2 }]).pass).toBe(false);
  });

  it('averages runs of one head and marks a value near its limit', () => {
    const r = row('beard.height', [{ 'real.beard.parallax.heightMm': 0.5 }, { 'real.beard.parallax.heightMm': 1.1 }]);
    expect(r).toMatchObject({ value: 0.8, pass: true, marginal: true });
  });

  it('keeps an unmeasured check apart from a pass', () => expect(row('skin.pores', [{}]).pass).toBeNull());

  it('takes perceptual limits from photo-against-photo scores', () => {
    const [c] = perceptualChecks({ 'perc.lpips.skin': [0.18, 0.25, 0.37, 7] });
    expect(evaluate([{ 'real.perc.lpips.skin': 0.41 }], [c!])[0]!.pass).toBe(false);
    expect(evaluate([{ 'real.perc.lpips.skin': 0.3 }], [c!])[0]!.pass).toBe(true);
  });

  it('has unique ids and a limit on every check', () => {
    expect(new Set(CHECKS.map((c) => c.id)).size).toBe(CHECKS.length);
    for (const c of CHECKS) expect(c.min ?? c.max).toBeDefined();
  });
});
