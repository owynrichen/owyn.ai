import { statSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import hdris from '../../config/hdris.json';
import { BUILTIN_PRESETS, parsePreset, serialisePreset } from './preset';
import { depthAt, direction, equirectAt, PLATE, propPlacement, PROJECTED, ROOMS, roomGeometry, roomUrl, type Room } from './rooms';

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
    const r = { ...PROJECTED.hangar!, floor: 1.5, ceil: 2, wall: 5, cards: [[-10, 10, -5, 5, 2]] };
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

describe("the hangar's plane", () => {
  const glb = readFileSync('public/scenes/rooms/pa32.glb');
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString()) as {
    accessors: { count: number; min?: number[]; max?: number[]; normalized?: boolean }[];
    meshes: { primitives: { indices: number; attributes: { POSITION: number } }[] }[];
    nodes: { name: string; mesh?: number; translation?: number[]; scale?: number[] }[];
    extensionsRequired: string[];
  };

  it('is credited, compressed and within the budget', () => {
    expect(glb.length).toBeLessThan(400_000);
    expect(json.extensionsRequired).toContain('EXT_meshopt_compression');
    const tris = json.meshes.flatMap((m) => m.primitives).reduce((n, p) => n + json.accessors[p.indices]!.count / 3, 0);
    expect(tris).toBeLessThan(40_000);
    expect(readFileSync('public/scenes/rooms/NOTICE', 'utf8')).toContain('pa32.glb');
  });

  it('is a PA-32 at full size, +y up, standing on the floor', () => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const node of json.nodes) {
      if (node.mesh === undefined || node.name === 'shadow') continue;
      for (const p of json.meshes[node.mesh]!.primitives) {
        const a = json.accessors[p.attributes.POSITION]!;
        const unit = a.normalized ? 32767 : 1;
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k]!, (a.min![k]! / unit) * (node.scale?.[k] ?? 1) + (node.translation?.[k] ?? 0));
          hi[k] = Math.max(hi[k]!, (a.max![k]! / unit) * (node.scale?.[k] ?? 1) + (node.translation?.[k] ?? 0));
        }
      }
    }
    expect(hi[0]! - lo[0]!).toBeCloseTo(32.8 * 0.3048, 1); // span
    expect(hi[1]!).toBeGreaterThan(2.35); // fin
    expect(hi[1]!).toBeLessThan(2.55);
    expect(lo[1]!).toBeCloseTo(0, 2);
    expect(hi[2]! - lo[2]!).toBeGreaterThan(8.3); // spinner to the rudder's static wick
    expect(hi[2]! - lo[2]!).toBeLessThan(9);
  });

  it('stands on the floor, nose turned to the left of the view', () => {
    const at = propPlacement({ ...(ROOMS.hangar as Room), floor: 1.5, prop: { url: '', yaw: 90, distance: 10, heading: 90 } });
    expect(at.position.map((v) => +v.toFixed(6))).toEqual([10, -1.5, -0]);
    expect(at.rotation).toBeCloseTo(-Math.PI / 2);
  });
});
