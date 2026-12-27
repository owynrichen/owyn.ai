import { statSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import hdris from '../../config/hdris.json';
import { BUILTIN_PRESETS, parsePreset, serialisePreset } from './preset';
import { depthAt, direction, equirectAt, PLATE, PROJECTED, ROOMS, roomGeometry, roomUrl } from './rooms';

describe('rooms', () => {
  it('each has a preset that lights from the same HDRI, turned as its picture, and a small picture', () => {
    for (const [id, r] of Object.entries(ROOMS)) {
      expect(hdris).toHaveProperty(r.hdri);
      const p = BUILTIN_PRESETS[id]!;
      expect(p.env).toEqual({ source: 'hdri', hdri: r.hdri, rotation: r.rotation, intensity: r.intensity });
      expect(parsePreset(serialisePreset(p)).scene.room).toBe(id);
      expect(statSync(`public${roomUrl(id)}`).size).toBeLessThan(r.model ? 700_000 : 200_000);
      if (r.model) expect(statSync(`public${roomUrl(id, 'glb')}`).size).toBeLessThan(600_000);
      expect(readFileSync('public/scenes/rooms/NOTICE', 'utf8')).toContain(`${r.model ?? id}.webp`);
    }
    expect(() => parsePreset({ ...BUILTIN_PRESETS.plain, scene: { room: 'attic' } })).toThrow('scene.room');
  });

  it('looks where three turns the environment', () => {
    expect(direction(0, 0).map((v) => +v.toFixed(6))).toEqual([0, 0, -1]);
    expect(direction(90, 0)[0]).toBeCloseTo(1);
    // unturned, straight ahead (-z) is a quarter of the way round; the live default's hall is turned -130
    expect(equirectAt([0, 0, -1], 0)).toEqual({ u: 0.25, v: 0.5 });
    expect(equirectAt([0, 0, -1], -130).u).toBeCloseTo(0.889, 3);
    expect(equirectAt([0, 1, 0], 0).v).toBeCloseTo(0);
  });

  it('puts floor, ceiling, walls and furniture at their distances', () => {
    const r = { ...PROJECTED.study!, floor: 1.5, ceil: 2, wall: 5, cards: [[-10, 10, -5, 5, 2]] };
    expect(depthAt(r, 40, 0)).toBe(5);
    expect(depthAt(r, 40, -30)).toBeCloseTo(3);
    expect(depthAt(r, 40, 30)).toBeCloseTo(4);
    expect(depthAt(r, 0, 0)).toBe(2);
  });

  it('builds a grid over the picture', () => {
    const r = PROJECTED.hangar!;
    const g = roomGeometry(r, 4, 2);
    expect(g.positions.length).toBe(5 * 3 * 3);
    expect(g.index.length).toBe(4 * 2 * 6);
    expect([...g.uvs.slice(0, 2), ...g.uvs.slice(-2)]).toEqual([0, 0, 1, 1]);
    const first = [...g.positions.slice(0, 3)];
    const d = depthAt(r, -PLATE.yaw, PLATE.down);
    expect(first).toEqual(direction(-PLATE.yaw, PLATE.down).map((v) => Math.fround(v * d)));
  });
});
