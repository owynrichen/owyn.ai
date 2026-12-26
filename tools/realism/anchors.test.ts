import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/run';

const h = vi.hoisted(() => ({ dir: '', faces: true, missing: false, apart: 0, python: [] as string[][], views: [] as any[], closed: 0 }));

vi.mock('node:child_process', async () => {
  const fsReal = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    execFileSync: (cmd: string, a: string[]) => {
      h.python.push([cmd, ...a]);
      const files: string[] = JSON.parse(fsReal.readFileSync(a[2]!, 'utf8'));
      // the last view finds no face
      fsReal.writeFileSync(a[3]!, JSON.stringify(Object.fromEntries(files.map((f, i) => [f, h.faces && i < 2 ? Array.from({ length: 478 }, () => [1, 1]) : null]))));
    },
  };
});
vi.mock('playwright-core', () => ({ chromium: { launch: async () => ({ close: async () => void h.closed++ }) } }));
vi.mock('./glb', () => ({ stripPhotoTextures: (b: Buffer) => b }));
vi.mock('./smoke', () => ({
  get ANCHORS() {
    return path.join(h.dir, 'anchors.json');
  },
  serve: async (glb: () => Buffer) => ({ server: { close: async () => void h.closed++ }, url: `http://x/${glb()}` }),
  renderPage: async () => {
    const likeness = {
      skinPoints: (_v: unknown, px: unknown[]) => px.map((_, i) => (i === 0 && h.missing ? null : [i, 0, 0])),
      nearestVertices: (p: Array<number[] | null>) => p.map((x, i) => (x ? 100 + i : -1)),
      vertices: (ids: number[]) => ({ count: 9000, points: ids.map((i) => [i - 100 + h.apart, 0, 0]) }),
    };
    (globalThis as any).window = { likeness };
    return {
      page: { evaluate: async (f: (a: unknown) => unknown, a?: unknown) => f(a) },
      render: async (v: object) => void h.views.push(v),
      info: { min: [-0.1, -0.2, -0.1], max: [0.1, 0.2, 0.1] },
    };
  },
}));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-anchor-test-'));
const glb = path.join(tmp, 'h.glb');
fs.writeFileSync(glb, 'G');
h.dir = tmp;
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  delete (globalThis as any).window;
});
beforeEach(() => {
  Object.assign(h, { faces: true, missing: false, apart: 0, closed: 0 });
  fs.rmSync(path.join(tmp, 'anchors.json'), { force: true });
  h.views.length = h.python.length = 0;
});
const run = (...args: string[]) => runScript(() => import('./anchors'), [...args, glb]);

describe('anchors', () => {
  it('writes the nearest vertex per landmark from three clay views', async () => {
    const r = await run('--landmarks');
    expect(r.error).toBeUndefined();
    const out = JSON.parse(fs.readFileSync(path.join(tmp, 'anchors.json'), 'utf8'));
    expect(out.vertexCount).toBe(9000);
    expect(out.vertex['0']).toBe(100);
    expect(out.at['1']).toEqual([1, 0, 0]);
    expect(Object.keys(out.vertex).length).toBeGreaterThan(30);
    expect(h.views).toHaveLength(3);
    expect(h.views.every((v) => v.clayHair)).toBe(true);
    expect(h.python[0]).toContain('detect');
    expect(h.closed).toBe(2);
  });

  it('fails, cleaning up, when a landmark has no vertex', async () => {
    h.faces = false;
    expect((await run('--landmarks')).error?.message).toContain('no vertex found for landmarks 0, 1, 6');
    expect(h.closed).toBe(2);
  });

  it('keeps the places it has on a head cut differently, without looking for a face', async () => {
    await run('--landmarks');
    h.views.length = h.python.length = 0;
    h.apart = 0.001;
    expect((await run()).error).toBeUndefined();
    expect(h.views).toHaveLength(0);
    expect(h.python).toHaveLength(0);
    expect(JSON.parse(fs.readFileSync(path.join(tmp, 'anchors.json'), 'utf8')).at['1']).toEqual([1.001, 0, 0]);
  });

  it('refuses another template', async () => {
    await run('--landmarks');
    h.apart = 0.02;
    expect((await run()).error?.message).toContain('20.0 mm away');
  });
});
