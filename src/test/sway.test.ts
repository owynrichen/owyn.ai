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

describe('blinks', () => {
  it('shut fast, stay shut and open slowly, as his do', async () => {
    const { blinkAt, BLINK } = await import('../life');
    expect(blinkAt(0)).toBeCloseTo(0);
    expect(blinkAt(BLINK.close / 2)).toBeCloseTo(0.5);
    for (const t of [BLINK.close, BLINK.close + BLINK.shut - 0.001]) expect(blinkAt(t)).toBe(1);
    expect(blinkAt(BLINK.close + BLINK.shut + BLINK.open / 2)).toBeCloseTo(0.5);
    expect(blinkAt(0.3)).toBeNull();
    expect(blinkAt(0.3, 1)).toBeGreaterThan(0.5); // drunk
    expect(blinkAt(0.064, 0, true)).toBe(1);
    expect(blinkAt(0.16, 0, true)).toBeNull();
  });
});
