import { describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/script';

const h = vi.hoisted(() => ({ launch: [] as any[], urls: [] as string[], shots: [] as string[], viewports: [] as any[], broken: false }));
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const api = { ...real, mkdirSync: () => {} };
  return { ...api, default: api };
});
vi.mock('playwright-core', () => ({
  chromium: {
    launch: async (o: unknown) => {
      h.launch.push(o);
      return {
        close: async () => {},
        newPage: async (o: unknown) => {
          h.viewports.push(o);
          let onConsole: (m: unknown) => void = () => {};
          return {
            on: (_e: string, f: typeof onConsole) => (onConsole = f),
            goto: async (u: string) => {
              h.urls.push(u);
              for (const t of ['skin bake 12 ms', 'quality tier high', 'other']) onConsole({ text: () => t });
            },
            waitForFunction: async (f: () => unknown) => {
              (globalThis as any).document = { querySelector: () => ({ textContent: 'head glb ok' }) };
              f();
              delete (globalThis as any).document;
              if (h.broken) throw new Error('timeout');
            },
            waitForTimeout: async () => {},
            locator: () => ({
              textContent: async () => {
                if (h.broken) throw new Error('no overlay');
                return 'fps 58\nshading v2 high';
              },
              first: () => ({ screenshot: async ({ path }: { path: string }) => void h.shots.push(path) }),
            }),
            close: async () => {},
          };
        },
      };
    },
  },
}));
const run = (...args: string[]) => runScript(() => import('./bench.mjs' as string), args);

describe('skin bench', () => {
  it('loads each query, reports fps, shading and tier, and screenshots it', async () => {
    const r = await run('--base', 'http://b', '--out', '/out', '--settle', '1', '--viewport', '390x844', '--gpu', 'debug=1&skin=v1');
    const line = JSON.parse(r.out);
    expect(line).toMatchObject({ fps: 58, shading: 'v2 high', viewport: '390x844', bake: 'skin bake 12 ms', tier: ['quality tier high'] });
    expect(line.file).toBe('/out/debug=1_skin=v1_390x844.png');
    expect(h.urls).toEqual(['http://b/?debug=1&skin=v1']);
    expect(h.viewports[0]).toMatchObject({ deviceScaleFactor: 2 });
    expect(h.launch[0].args).toContain('--enable-gpu');
  });

  it('still screenshots when the overlay never appears, using SwiftShader by default', async () => {
    h.broken = true;
    const r = await run('clay=1');
    expect(JSON.parse(r.out)).toMatchObject({ fps: null, viewport: '1280x800' });
    expect(h.launch[1].args).toContain('--use-angle=swiftshader');
    expect(h.viewports[1]).toMatchObject({ deviceScaleFactor: 1 });
  });
});
