import { describe, expect, it, vi } from 'vitest';
import { bodyForPreset, BUILTIN_PRESETS, kelvinToHex, loadPreset, parsePreset, PresetError, presetSource, serialisePreset, type Preset } from './preset';
import { ROOMS } from './rooms';
import { Settings, STORAGE_KEY } from '../settings/store';

const minimal = { format: 'owyn-scene', version: 1, lights: [] };

describe('scene presets', () => {
  it('every built-in preset round-trips through serialise + parse', () => {
    for (const [name, p] of Object.entries(BUILTIN_PRESETS)) {
      const back = parsePreset(serialisePreset(p));
      expect(back.name).toBe(name);
      expect(back.lights.map((l) => l.id)).toEqual(p.lights.map((l) => l.id));
      expect(JSON.parse(serialisePreset(back))).toEqual(JSON.parse(serialisePreset(p)));
    }
  });

  it('defaults to the music hall, and keeps the old look as plain', () => {
    const { default: d, plain } = BUILTIN_PRESETS;
    expect(d).toMatchObject({ env: { source: 'hdri', hdri: 'music_hall_01', rotation: -130, intensity: 0.4 }, scene: { background: { type: 'env', blur: 0.3 } } });
    expect(plain).toMatchObject({ env: { source: 'studio', intensity: 0.32 }, scene: { background: { type: 'css' } } });
    expect(d!.lights).toEqual(plain!.lights);
  });

  it('fills defaults for a minimal preset', () => {
    const p = parsePreset(minimal);
    expect(p.env).toEqual({ source: 'studio', rotation: 0, intensity: 0.32 });
    expect(p.scene).toEqual({ background: { type: 'css' }, backdrops: [] });
    expect(p.tone).toEqual({ operator: 'neutral', exposure: 1 });
  });

  it('normalises lights: clamps, lower-cases colours, rounds shadow map sizes, adds type defaults', () => {
    const p = parsePreset({
      ...minimal,
      lights: [
        { id: 'a', type: 'spot', color: '#AABBCC', intensity: 1e6, position: [0, 1, 999], castShadow: true, shadow: { mapSize: 700 } },
        { id: 'b', type: 'rect', intensity: 3, position: [0, 0, 1] },
      ],
    });
    const [a, b] = p.lights as [Preset['lights'][0], Preset['lights'][0]];
    expect(a.color).toBe('#aabbcc');
    expect(a.intensity).toBe(200);
    expect(a.position[2]).toBe(50);
    expect(a.shadow?.mapSize).toBe(512);
    expect(a.target).toEqual([0, 0, 0]);
    expect(a.angle).toBe(30);
    expect(b.width).toBe(0.6);
    expect(b.castShadow).toBeUndefined();
  });

  it.each([
    ['not json', '{nope', /not JSON/],
    ['wrong format', { ...minimal, format: 'x' }, /format/],
    ['future version', { ...minimal, version: 2 }, /version/],
    ['bad light type', { ...minimal, lights: [{ id: 'a', type: 'laser', intensity: 1, position: [0, 0, 0] }] }, /type/],
    ['bad colour', { ...minimal, lights: [{ id: 'a', type: 'point', color: 'red', intensity: 1, position: [0, 0, 0] }] }, /#rrggbb/],
    ['bad position', { ...minimal, lights: [{ id: 'a', type: 'point', intensity: 1, position: [0, 0] }] }, /\[x, y, z\]/],
    ['NaN', { ...minimal, lights: [{ id: 'a', type: 'point', intensity: null, position: [0, 0, 0] }] }, /number/],
    ['duplicate id', { ...minimal, lights: [{ id: 'a', type: 'point', intensity: 1, position: [0, 0, 0] }, { id: 'a', type: 'point', intensity: 1, position: [0, 0, 0] }] }, /duplicate/],
    ['bad id', { ...minimal, lights: [{ id: '<script>', type: 'point', intensity: 1, position: [0, 0, 0] }] }, /id/],
    ['unknown hdri', { ...minimal, env: { source: 'hdri', hdri: 'http://evil/x.hdr' } }, /hdri/],
    ['too many lights', { ...minimal, lights: Array.from({ length: 17 }, (_, i) => ({ id: `l${i}`, type: 'point', intensity: 1, position: [0, 0, 0] })) }, /at most/],
  ])('rejects %s', (_name, input, msg) => {
    expect(() => parsePreset(input)).toThrow(PresetError);
    expect(() => parsePreset(input)).toThrow(msg);
  });

  it('reads ?scene= and ?preset= (same-origin /scenes/ paths only)', () => {
    expect(presetSource(new URLSearchParams('scene=gallery'))).toEqual({ kind: 'builtin', name: 'gallery' });
    expect(presetSource(new URLSearchParams('preset=rembrandt'))).toEqual({ kind: 'builtin', name: 'rembrandt' });
    expect(presetSource(new URLSearchParams('preset=kiosk'))).toEqual({ kind: 'path', url: '/scenes/kiosk.json' });
    expect(presetSource(new URLSearchParams('preset=/scenes/a/b.json'))).toEqual({ kind: 'path', url: '/scenes/a/b.json' });
    const json = JSON.stringify(minimal);
    expect(presetSource(new URLSearchParams({ preset: json }))).toEqual({ kind: 'inline', json });
    expect(presetSource(new URLSearchParams(''))).toBeNull();
    expect(() => presetSource(new URLSearchParams('scene=nope'))).toThrow(PresetError);
    expect(() => presetSource(new URLSearchParams('preset=https://evil.example/x.json'))).toThrow(PresetError);
    expect(() => presetSource(new URLSearchParams('preset=/scenes/../secret'))).toThrow(PresetError);
  });

  it('chooses a room body only in auto, preserving URL and saved choices', async () => {
    for (const id of Object.keys(ROOMS)) {
      const p = await loadPreset(new URLSearchParams({ preset: id }));
      expect(bodyForPreset(null, p), id).toBe(true);
      expect(bodyForPreset(false, p), id).toBe(false);
    }
    for (const id of ['default', 'plain', 'window', 'gallery', 'dramatic', 'vandyck']) {
      const p = await loadPreset(new URLSearchParams({ scene: id }));
      expect(bodyForPreset(null, p), id).toBe(false);
      expect(bodyForPreset(true, p), id).toBe(true);
    }
    expect(bodyForPreset(null, await loadPreset(new URLSearchParams()))).toBe(false);
    const saved = new Map<string, string>();
    const storage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) };
    const settings = new Settings({ storage });
    settings.set('body', false);
    expect(JSON.parse(saved.get(STORAGE_KEY)!).values.body).toBe(false);
    const p = BUILTIN_PRESETS.study!;
    expect(bodyForPreset(new Settings({ storage }).bool('body'), p)).toBe(false);
    expect(bodyForPreset(new Settings({ storage, search: '?body=1' }).bool('body'), p)).toBe(true);
    settings.set('body', true);
    expect(bodyForPreset(new Settings({ storage, search: '?body=0' }).bool('body'), p)).toBe(false);
    expect(bodyForPreset(new Settings({ storage }).bool('body'), BUILTIN_PRESETS.plain!)).toBe(true);
    settings.reset('body');
    expect(new Settings({ storage }).bool('body')).toBeNull();
  });

  it('loads inline and local presets with the same room and validates errors', async () => {
    const json = JSON.stringify({ ...minimal, scene: { room: 'bridge' } });
    const inline = await loadPreset(new URLSearchParams({ preset: json, scene: 'plain' }));
    expect(bodyForPreset(null, inline)).toBe(true);
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(json));
    try {
      const file = await loadPreset(new URLSearchParams('preset=/scenes/room.json'));
      expect(fetcher).toHaveBeenCalledWith('/scenes/room.json');
      expect(bodyForPreset(null, file)).toBe(true);
      fetcher.mockResolvedValueOnce(new Response('', { status: 404 }));
      await expect(loadPreset(new URLSearchParams('preset=missing'))).rejects.toThrow('HTTP 404');
      await expect(loadPreset(new URLSearchParams({ preset: '{bad' }))).rejects.toThrow();
    } finally { fetcher.mockRestore(); }
    expect(bodyForPreset(null, { ...BUILTIN_PRESETS.plain!, scene: { ...BUILTIN_PRESETS.plain!.scene, room: 'unknown' } })).toBe(false);
  });

  it('converts colour temperatures', () => {
    expect(kelvinToHex(6600)).toBe('#ffffff');
    expect(kelvinToHex(2700)).toMatch(/^#ffa[0-9a-f]{3}$/);
    const blue = parseInt(kelvinToHex(10000).slice(5), 16);
    const red = parseInt(kelvinToHex(10000).slice(1, 3), 16);
    expect(blue).toBeGreaterThan(red);
  });
});
