import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeHdr } from '../hdri/rgbe';
import { runScript } from '../test/run';

const h = vi.hoisted(() => ({ mount: '', art: '', bytes: 100, none: false, patch: 110 }));
vi.mock('../artpc.mjs', () => ({
  get SHARE_MOUNT() { return h.mount; },
  get SHARE_ART() { return h.art; },
}));
// cwebp and dwebp aren't on every machine; the hangar's retouched patch decodes to a clear one
vi.mock('node:child_process', async () => {
  const { PNG } = await import('pngjs');
  return {
    execFileSync: (cmd: string, args: string[]) => fs.writeFileSync(args.at(-1)!, cmd === 'dwebp' ? PNG.sync.write(new PNG({ width: h.patch, height: 70 })) : Buffer.alloc(h.bytes)),
  };
});
vi.mock('../../src/scenedebug/rooms', async (load) => {
  const m = await load<typeof import('../../src/scenedebug/rooms')>();
  return { ...m, PLATE: { ...m.PLATE, width: 110, height: 70 } };
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-rooms-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());

const source = writeHdr({ width: 64, height: 32, rgb: new Float32Array(64 * 32 * 3).fill(0.5) });
let md5 = '';
let downloads = 0;
let n = 0;
let out = '';
beforeEach(() => {
  h.bytes = 100;
  h.none = false;
  h.patch = 110;
  downloads = 0;
  md5 = createHash('md5').update(source).digest('hex');
  const dir = path.join(tmp, String(n++));
  h.mount = dir;
  h.art = path.join(dir, 'assets');
  out = path.join(dir, 'web');
  fs.mkdirSync(dir);
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('/files/')) return new Response(JSON.stringify(h.none ? {} : { hdri: { '4k': { hdr: { url: 'https://dl.test/a.hdr', md5 } } } }));
    downloads++;
    return new Response(new Uint8Array(source));
  });
});
const run = (...args: string[]) => runScript(() => import('./bake'), args);

describe('rooms:bake', () => {
  it('writes a picture per room, keeping the original on the share', async () => {
    const r = await run('--out', out, 'hangar');
    expect(r.err).toBe('');
    expect(fs.existsSync(path.join(out, 'hangar.webp'))).toBe(true);
    expect(fs.existsSync(path.join(h.art, 'hdri/small_hangar_02_4k.hdr'))).toBe(true);
    await run('--out', out, 'hangar');
    expect(downloads).toBe(1);
  });

  it('refuses unknown rooms, a missing share, a bad download, no 4k and an oversize picture', async () => {
    expect((await run('attic')).err).toMatch(/unknown room: attic/);
    h.none = true;
    expect((await run('--out', out, 'hangar')).err).toMatch(/no 4k/);
    h.none = false;
    h.patch = 5;
    expect((await run('--out', out, 'hangar')).err).toMatch(/patch must be/);
    h.patch = 110;
    h.bytes = 1e6;
    expect((await run('--out', out, 'hangar')).err).toMatch(/budget/);
    md5 = 'bad';
    expect((await run('--out', out, '--originals', path.join(h.mount, 'o'), 'hangar')).err).toMatch(/checksum/);
    h.mount = path.join(tmp, 'none');
    expect((await run('hangar')).err).toMatch(/share not found/);
  });
});
