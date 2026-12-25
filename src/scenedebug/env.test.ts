import { describe, expect, it } from 'vitest';
import { SETTING, parseValue } from '../settings/registry';
import { BUILTIN_PRESETS, HDRIS, envOverride, parsePreset, serialisePreset } from './preset';

const base = BUILTIN_PRESETS.default!;
const at = (q: string, p = base) => envOverride(new URLSearchParams(q), p);

describe('?env=', () => {
  it('has a setting option per configured HDRI, and presets accept each', () => {
    for (const id of ['hangar', 'airfield', 'study', 'music', 'golden', 'kloofendal_overcast', 'studio_small_09']) {
      expect(HDRIS[id]?.url).toBe(`/scenes/hdri/${id}.hdr`);
      expect(parseValue(SETTING.env!, id)).toBe(id);
      expect(parsePreset(serialisePreset(at(`env=${id}`)!)).env.hdri).toBe(id);
    }
    expect(parseValue(SETTING.env!, 'moon')).toBeUndefined();
  });

  it('does nothing without its parameters', () => {
    expect(at('scene=window')).toBeNull();
    expect(at('env=moon')!.env).toEqual(base.env);
  });

  it('uses the HDRI defaults, then rotation, intensity and background blur', () => {
    expect(at('env=music')!.env).toEqual({ source: 'hdri', hdri: 'music', rotation: 0, intensity: 1.2 });
    const p = at('env=hangar&envrot=90&envint=1&envbg=0.2')!;
    expect(p.env).toMatchObject({ hdri: 'hangar', rotation: 90, intensity: 1 });
    expect(p.scene.background).toEqual({ type: 'env', blur: 0.2, intensity: 1 });
    expect(at('envrot=45', BUILTIN_PRESETS.window!)!.env).toMatchObject({ hdri: 'lebombo', rotation: 45, intensity: 0.45 });
    expect(at('env=studio', BUILTIN_PRESETS.window!)!.env).toEqual({ source: 'studio', rotation: 0, intensity: 0.32 });
  });
});
