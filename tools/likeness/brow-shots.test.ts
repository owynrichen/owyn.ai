import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/script';

const h = vi.hoisted(() => ({ views: [] as any[], mw: null as any, urls: [] as string[], closed: 0 }));
vi.mock('vite', () => ({
  createServer: async (o: any) => {
    o.plugins[0].configureServer({ middlewares: { use: (_p: string, f: unknown) => (h.mw = f) } });
    return { listen: async () => {}, close: async () => void h.closed++ };
  },
}));
vi.mock('playwright-core', () => ({
  chromium: {
    launch: async () => ({
      close: async () => void h.closed++,
      newPage: async () => ({
        on: (e: string, f: (x: any) => void) =>
          e === 'console' ? [{ type: () => 'error', text: () => 'THREE broke' }, { type: () => 'log', text: () => 'quiet' }].forEach(f) : f(new Error('oops')),
        goto: async (u: string) => void h.urls.push(u),
        waitForFunction: async (f: () => unknown) => {
          (globalThis as any).window = {
            likeness: {
              ready: true, load: () => {}, eyes: () => [0, 0.1, 0],
              render: (v: any) => {
                h.views.push(v);
                const p = new PNG({ width: v.w, height: v.h });
                p.data.fill(9);
                return `data:image/png;base64,${PNG.sync.write(p).toString('base64')}`;
              },
            },
          };
          f();
        },
        evaluate: async (f: (a: unknown) => unknown, a?: unknown) => f(a),
      }),
    }),
  },
}));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-brow-'));
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  delete (globalThis as any).window;
});

describe('brow shots', () => {
  it('writes one clay close-up per view and pose into a contact sheet', async () => {
    const glb = path.join(tmp, 'h.glb'), out = path.join(tmp, 'sheet.png');
    fs.writeFileSync(glb, 'GLB');
    const r = await runScript(() => import('./brow-shots'), ['--glb', glb, '--out', out, '--poses', 'rest,blink', '--views', 'front,side', '--size', '40x20']);
    expect(r.error).toBeUndefined();
    const sheet = PNG.sync.read(fs.readFileSync(out));
    expect([sheet.width, sheet.height]).toEqual([80, 40]);
    expect(h.views).toHaveLength(4);
    expect(h.views.every((v) => v.clayHair)).toBe(true);
    expect(h.views[1].morphs).toEqual({ eyeBlinkLeft: 1, eyeBlinkRight: 1 });
    expect(h.urls[0]).toContain('shading=v2&tier=high');
    expect(r.out).toContain('rest blink x front side');
    expect(r.err).toContain('THREE broke');
    expect(r.err).not.toContain('quiet');
    expect(h.closed).toBe(2);
    let served = '';
    h.mw(null, { end: (b: Buffer) => (served = String(b)) });
    expect(served).toBe('GLB');
  });
});
