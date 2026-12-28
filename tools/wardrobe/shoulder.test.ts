// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fit } from './fit.ts';
import { measure } from './shoulder.ts';

// the line from neck to shoulder under every gesture (docs/art/body-spec.md, section 18); before owyn-wkk.62 it dropped
// up to 52 face mm, bent by up to 85 over 8 mm, and edges stretched 3.2 times
describe('shoulders in motion', () => {
  it('keep their line', async () => {
    for (const [name, m] of Object.entries(measure(await fit()))) {
      expect(m.dip, `${name} dip`).toBeLessThanOrEqual(22);
      expect(m.kink, `${name} kink`).toBeLessThanOrEqual(78);
      expect(m.stretch, `${name} stretch`).toBeLessThanOrEqual(2.9);
    }
  }, 120_000);
});
