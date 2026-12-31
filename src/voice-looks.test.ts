import { describe, expect, it } from 'vitest';
import { BEARD_STEPS, clampLevel, HAIR_STEPS, lengthAt, maxLevel } from '../shared/looks';
import { NO_LAYERS } from './layers';
import { HAIR_LOOK } from './hairlook';
import { VoiceLooks } from './voice-looks';
import { PLAIN_WEAR, type Framing, type Wear } from './wardrobe';

const now = (wear: Partial<Wear> = {}, paint = 0, framing: Framing = 'bust') => ({ wear: { ...PLAIN_WEAR, ...wear }, paint, framing });
const range = { hairLength: { min: 0.5, max: 16 }, beardLength: { min: 0.2, max: 1.8 } };
const base = { hairLength: HAIR_LOOK.hairLength, beardLength: HAIR_LOOK.beardLength };

describe('hair and beard steps', () => {
  it('go from short to long around the set length, within the sliders', () => {
    for (const [steps, b, r] of [[HAIR_STEPS, base.hairLength, range.hairLength], [BEARD_STEPS, base.beardLength, range.beardLength]] as const) {
      const all = steps.factors.map((_, i) => lengthAt(steps, steps.min + i, b, r.min, r.max));
      expect(all).toEqual([...all].sort((x, y) => x - y));
      expect(new Set(all).size).toBe(all.length);
      expect(lengthAt(steps, 0, b, r.min, r.max)).toBeCloseTo(b);
      expect(clampLevel(steps, 99)).toBe(maxLevel(steps));
      expect(clampLevel(steps, -99)).toBe(steps.min);
    }
    expect(lengthAt(HAIR_STEPS, maxLevel(HAIR_STEPS), 5, 0.5, 16)).toBe(16);
  });
});

describe('what was asked for by voice', () => {
  it('shows the hair and beard at their levels, and the usual ones after a reset', () => {
    const v = new VoiceLooks();
    v.take({ hair: 3, beard: -2 }, now());
    const l = v.lengths(base, range);
    expect(l.hairLength).toBeGreaterThan(9);
    expect(l.beardLength).toBeCloseTo(0.2, 1);
    v.reset();
    expect(v.lengths(base, range)).toEqual(base);
  });

  it('uncovers what is being changed', () => {
    const v = new VoiceLooks();
    v.take({ hair: 1 }, now({ hat: 'cap', wig: 'clown' }));
    expect(v.held.wear).toEqual({ wig: 'none', hat: 'none' });
    v.take({ beard: 1 }, now({}, 1));
    expect(v.held.paint).toBe(false);
    const bare = new VoiceLooks();
    bare.take({ hair: 0, beard: 0 }, now({ hat: 'cap' }, 1));
    expect(bare.held).toMatchObject({ wear: {}, paint: null });
  });

  it('paints him over the outfit and the settings, either way', () => {
    const v = new VoiceLooks();
    expect(v.layers({ ...NO_LAYERS, soot: 1 })).toEqual({ ...NO_LAYERS, soot: 1 });
    v.take({ paint: true }, now());
    expect(v.layers(NO_LAYERS)).toMatchObject({ facepaint: 1, rednose: 0.7 });
    v.take({ paint: false }, now());
    expect(v.layers({ ...NO_LAYERS, facepaint: 1, rednose: 1 })).toMatchObject({ facepaint: 0, rednose: 0 });
  });

  it('lets an outfit with its own wig take the hat off', () => {
    const v = new VoiceLooks();
    v.take({ wear: { hat: 'cap', glasses: 'aviator' } }, now());
    v.take({ wear: { outfit: 'suit' } }, now());
    expect(v.held.wear).toEqual({ hat: 'cap', glasses: 'aviator', outfit: 'suit' });
    v.take({ wear: { outfit: 'clown' } }, now());
    expect(v.held.wear).toEqual({ glasses: 'aviator', outfit: 'clown' });
  });

  it('steps the framing, stopping at both ends', () => {
    const v = new VoiceLooks();
    v.take({ framing: -1 }, now());
    expect(v.held.framing).toBe('bust');
    v.take({ framing: 1 }, now());
    expect(v.held.framing).toBe('waist');
    v.take({ framing: 1 }, now({}, 0, 'life'));
    expect(v.held.framing).toBe('full');
    v.take({ framing: 'full' }, now());
    expect(v.held.framing).toBe('full');
  });

  it('keeps clothes, horn and wind until a setting takes over or a reset', () => {
    const v = new VoiceLooks();
    v.take({ wear: { outfit: 'suit' }, honk: true, wind: 'fan', hair: 2 }, now());
    v.take({ honk: 'now' }, now());
    expect(v.held).toMatchObject({ wear: { outfit: 'suit' }, honk: true, wind: 'fan', hair: 2 });
    v.release('honk', 'wind');
    expect(v.held).toMatchObject({ honk: null, wind: null, hair: 2 });
    v.reset();
    expect(v.held).toEqual({ wear: {}, hair: 0, beard: 0, honk: null, paint: null, wind: null, framing: null, style: null });
  });
});
