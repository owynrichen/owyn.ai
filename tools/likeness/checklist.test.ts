import { describe, expect, it } from 'vitest';
import { CHECKS, evaluate, perceptualChecks } from './checklist';

const row = (id: string, runs: Array<Record<string, number>>) => evaluate(runs, CHECKS).find((r) => r.check.id === id)!;

describe('realism checklist', () => {
  it('fails the painted beard: isotropic, flat, low, speckled', () => {
    const m = {
      'real.beard.neutral.front.strandCoh': 0.32, 'real.beard.parallax.heightMm': 0.6, 'real.beard.neutral.edgeSpecks': 205,
      'real.tex.jaw.L.fine.log2': -1.3, 'real.tex.jaw.L.pore.log2': -0.8,
    };
    for (const id of ['beard.strands', 'beard.height', 'beard.edgeSpecks', 'beard.contrast']) expect(row(id, [m])).toMatchObject({ pass: false, check: { block: true } });
  });

  // b5's own numbers (owyn-9ah.90): it passed every other skin check
  it('fails the blocky eyes and mouth of b5', () => {
    const m = { 'real.patch.periocular.block': 0.23, 'real.patch.periocular.chroma': 6.5, 'real.patch.perioral.block': 0.27, 'real.patch.lips.bare': 0.73 };
    for (const id of ['skin.periocular.block', 'skin.periocular.chroma', 'skin.perioral.block', 'skin.lips.bare']) expect(row(id, [m])).toMatchObject({ pass: false, check: { block: true } });
  });

  it('averages runs of one head and marks a value near its limit', () => {
    const r = row('beard.height', [{ 'real.beard.parallax.heightMm': 2.8 }, { 'real.beard.parallax.heightMm': 4.2 }]);
    expect(r).toMatchObject({ value: 3.5, pass: true, marginal: true });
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
