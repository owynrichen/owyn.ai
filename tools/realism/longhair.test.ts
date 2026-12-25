import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { CASES, main } from './longhair';

// the renders: grey background, a square head, and hair (when not bald) as a wider band of stripes over it
const makePicture = (v: { bald?: boolean; background?: number }) => {
  const p = new PNG({ width: 40, height: 40 });
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
    const head = x >= 12 && x < 28 && y >= 10 && y < 30;
    const hair = !v.bald && x >= 6 && x < 34 && y >= 6 && y < 14;
    const c = hair ? [x % 2 ? 90 : 20, 40, 20] : head ? [180, 170, 160] : v.background ? [255, 0, 255] : [128, 128, 128];
    p.data.set([...c, 255], 4 * (y * 40 + x));
  }
  return PNG.sync.write(p);
};
// The same three synthetic images are used for every case and yaw; encode each only once.
const pictures = [makePicture({}), makePicture({ bald: true }), makePicture({ bald: true, background: 1 })];
const picture = (v: { bald?: boolean; background?: number }) => pictures[v.bald ? (v.background ? 2 : 1) : 0]!;

vi.mock('./glb', () => ({ stripPhotoTextures: (b: Buffer) => b }));
vi.mock('./smoke', () => ({
  serve: async () => ({ server: { close: async () => {} }, url: 'http://long/' }),
  renderPage: async (_b: unknown, _u: string, _s: string, errors: string[]) => {
    if (process.env.FAKE_PAGE_ERROR) errors.push('shader');
    return { page: { close: async () => {} }, info: { min: [-1, -1, -1], max: [1, 1, 1] }, render: async (v: object, f: string) => fs.writeFileSync(f, picture(v)) };
  },
}));
vi.mock('playwright-core', () => ({
  chromium: {
    launch: async () => ({
      close: async () => {},
      newPage: async () => ({ waitForEvent: async (_: string, o: { predicate: (m: unknown) => boolean }) => o.predicate({ text: () => 'morph targets' }), goto: async () => {}, waitForTimeout: async () => {}, evaluate: async () => 60, close: async () => {} }),
    }),
  },
}));

describe('long hair check', () => {
  it('measures every case and the frame rate per tier', async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'longhair-'));
    const glb = path.join(out, 'head.glb');
    fs.writeFileSync(glb, '');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const n = await main(['--glb', glb, '--out', out, '--fps']);
    expect(n['today.0.silhouetteCm2']).toBeGreaterThan(0);
    expect(n['long-40cm.90.volumeMm']).toBeGreaterThan(0);
    expect(n['fps.low.long']).toBe(60);
    expect(Object.keys(JSON.parse(fs.readFileSync(path.join(out, 'longhair.json'), 'utf8'))).length).toBeGreaterThan(CASES.length * 4);
    process.env.FAKE_PAGE_ERROR = '1';
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await main(['--glb', glb, '--out', out]);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    delete process.env.FAKE_PAGE_ERROR;
    log.mockRestore();
    err.mockRestore();
    fs.rmSync(out, { recursive: true });
  }, 30_000); // 40 cases plus a second error-path pass, all measuring decoded images
});
