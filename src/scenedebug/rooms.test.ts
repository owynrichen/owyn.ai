import { statSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import hdris from '../../config/hdris.json';
import { BUILTIN_PRESETS, parsePreset, serialisePreset } from './preset';
import { ROOMS, roomUrl } from './rooms';

describe('rooms', () => {
  it('each has a preset that lights from its HDRI, and small, credited files', () => {
    for (const [id, r] of Object.entries(ROOMS)) {
      expect(r.bodyByDefault).toBe(true);
      expect(hdris).toHaveProperty(r.hdri);
      const p = BUILTIN_PRESETS[id]!;
      expect(p.env).toEqual({ source: 'hdri', hdri: r.hdri, rotation: r.rotation, intensity: r.intensity });
      expect(parsePreset(serialisePreset(p)).scene.room).toBe(id);
      expect(statSync(`public${roomUrl(id)}`).size).toBeLessThan(700_000);
      expect(statSync(`public${roomUrl(id, 'glb')}`).size).toBeLessThan(600_000);
      expect(readFileSync('public/scenes/rooms/NOTICE', 'utf8')).toContain(`${r.model}.webp`);
    }
    expect(() => parsePreset({ ...BUILTIN_PRESETS.plain, scene: { room: 'attic' } })).toThrow('scene.room');
  });
});
