import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from './test/script';

const h = vi.hoisted(() => ({ mount: '', copied: [] as string[][], made: [] as string[], existing: new Map<string, string>() }));
vi.mock('./artpc.mjs', () => ({
  get SHARE_MOUNT() {
    return h.mount;
  },
}));
// nothing is ever written into the repo: copies are recorded, and "already there" files are faked
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const fake = (f: any) => (String(f).includes('public/models') ? (h.existing.get(path.basename(String(f))) ?? null) : undefined);
  const api = {
    ...real,
    copyFileSync: (a: any, b: any) => void h.copied.push([String(a), String(b)]),
    mkdirSync: ((d: any) => void h.made.push(String(d))) as any,
    existsSync: (f: any) => (fake(f) === undefined ? real.existsSync(f) : fake(f) !== null),
    statSync: ((f: any) => (fake(f) === undefined ? real.statSync(f) : { size: fake(f)!.length })) as any,
    readFileSync: ((f: any, o: any) => (fake(f) === undefined ? real.readFileSync(f, o) : Buffer.from(fake(f)!))) as any,
  };
  return { ...api, default: api };
});

let real: typeof import('node:fs');
let tmp: string;
beforeAll(async () => {
  real = await vi.importActual<typeof import('node:fs')>('node:fs');
  tmp = real.mkdtempSync(path.join(os.tmpdir(), 'owyn-share-'));
  const models = path.join(tmp, 'owyn.ai-assets/export/models');
  real.mkdirSync(path.join(models, 'sub'), { recursive: true });
  for (const [f, text] of Object.entries({ 'a.glb': 'aaa', 'b.glb': 'bbbb', 'c.glb': 'cc', 'c.raw.glb': 'x', 'n.txt': 'x', '.d.glb': 'x', 'sub/e.GLB': 'e' }))
    real.writeFileSync(path.join(models, f), text);
});
afterAll(() => {
  real.rmSync(tmp, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
beforeEach(() => {
  h.mount = tmp;
  h.copied.length = h.made.length = 0;
  h.existing = new Map([['b.glb', 'bbbb'], ['c.glb', 'cX']]);
});
const run = (...args: string[]) => runScript(() => import('./art-share.mjs' as string), args);

describe('art-share', () => {
  it('prints both sides of the share, with the Blender root overridable', async () => {
    vi.stubEnv('OWYN_ART_SHARE_BLENDER', 'Z:\\');
    const r = await run('paths');
    const p = JSON.parse(r.out);
    expect(p.blender.models).toBe('Z:/owyn.ai-assets/export/models');
    expect(p.dev.review).toBe(path.join(tmp, 'owyn.ai-assets/review'));
    vi.unstubAllEnvs();
    expect(JSON.parse((await run()).out).blender.root).toBe('Y:/owyn.ai-assets');
  });

  it('copies only new or changed models, skipping raw and hidden files', async () => {
    const r = await run('sync');
    expect(r.code).toBe(0);
    expect(h.copied.map(([src]) => path.basename(src!)).sort()).toEqual(['a.glb', 'c.glb', 'e.GLB']);
    expect(h.copied.every(([, dst]) => dst!.includes('public/models'))).toBe(true);
    expect(r.out).toContain('✓ 3 file(s) copied');
  });

  it('only lists with --dry-run', async () => {
    const r = await run('sync', 'models', '--dry-run');
    expect(h.copied).toEqual([]);
    expect(h.made).toEqual([]);
    expect(r.out).toContain('(dry run) models: a.glb → public/models/');
    expect(r.out).toContain('3 file(s) would be copied');
  });

  it('copies nothing when the share has no such folder', async () => {
    h.mount = path.join(tmp, 'empty');
    real.mkdirSync(path.join(h.mount, 'owyn.ai-assets'), { recursive: true });
    expect((await run('sync')).out).toContain('0 file(s)');
  });

  it.each([[['sync'], 'share not found', '/nowhere'], [['sync', 'photos'], 'unknown kind "photos"', ''], [['push'], 'unknown command "push"', '']])('fails %j', async (args, message, mount) => {
    if (mount) h.mount = mount;
    const r = await run(...args);
    expect(r.code).toBe(1);
    expect(r.err).toContain(message);
  });
});
