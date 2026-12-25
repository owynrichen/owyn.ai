import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/script';

const h = vi.hoisted(() => ({ files: new Map<string, Buffer>(), removed: [] as string[], args: [] as string[] }));
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const api = { ...real, mkdirSync: () => {}, writeFileSync: (f: string, d: Buffer) => void h.files.set(f, d), rmSync: (f: string) => void h.removed.push(f) };
  return { ...api, default: api };
});
vi.mock('node:child_process', () => ({
  execFileSync: (_c: string, a: string[]) => {
    h.args = a;
  },
}));
const run = () => runScript(() => import('./gen-detail.mjs' as string));

describe('skin detail texture', { timeout: 90_000 }, () => {
  it('generates a tileable 512 px map and converts it to WebP', async () => {
    const r = await run();
    expect(r.out).toBe('wrote public/textures/skin-detail.webp');
    expect(h.removed).toEqual(['public/textures/skin-detail.png']);
    expect(h.args).toContain('public/textures/skin-detail.webp');
    const first = h.files.get('public/textures/skin-detail.png')!;
    const png = PNG.sync.read(first);
    expect([png.width, png.height]).toEqual([512, 512]);
    // normals mostly flat: RG near the middle; cavity mostly open
    const mean = (c: number) => png.data.filter((_, i) => i % 4 === c).reduce((a, b) => a + b, 0) / 512 ** 2;
    expect(mean(0)).toBeCloseTo(128, -1);
    expect(mean(1)).toBeCloseTo(128, -1);
    expect(mean(3)).toBeGreaterThan(200);
  });
});
