import { describe, expect, it } from 'vitest';
import { Gaze } from '../gaze';
import { FaceLife } from '../life';
import { drunkSway } from '../sway';

describe('drunk mode', () => {
  it('sways a little, and not at all at zero', () => {
    for (let t = 0; t < 60; t += 0.7) {
      expect(Object.values(drunkSway(t, 0)).every((v) => v === 0)).toBe(true);
      const s = drunkSway(t, 1);
      expect(Math.abs(s.x)).toBeLessThan(0.025);
      expect(Math.abs(s.roll)).toBeLessThan(0.14);
    }
  });

  it('droops the eyelids', () => {
    const life = new FaceLife(() => 0.5);
    life.droop = 1;
    expect(life.update(0.016, new Gaze()).morphs.eyeBlinkLeft).toBeCloseTo(0.42);
  });
});
