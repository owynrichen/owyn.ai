import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeHdr } from '../hdri/rgbe';
import { runScript } from '../test/run';

const h = vi.hoisted(() => ({ mount: '', art: '', bytes: 100 }));
vi.mock('../artpc.mjs', () => ({
  get SHARE_MOUNT() { return h.mount; },
  get SHARE_ART() { return h.art; },
}));
// cwebp isn't on every machine
vi.mock('node:child_process', () => ({
  execFileSync: (_: string, args: string[]) => fs.writeFileSync(args.at(-1)!, Buffer.alloc(h.bytes)),
}));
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
  downloads = 0;
  md5 = createHash('md5').update(source).digest('hex');
  const dir = path.join(tmp, String(n++));
  h.mount = dir;
  h.art = path.join(dir, 'assets');
  out = path.join(dir, 'web');
  fs.mkdirSync(dir);
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('/files/')) return new Response(JSON.stringify(url.includes('small_hangar') ? {} : { hdri: { '4k': { hdr: { url: 'https://dl.test/a.hdr', md5 } } } }));
    downloads++;
    return new Response(new Uint8Array(source));
  });
});
const run = (...args: string[]) => runScript(() => import('./bake'), args);

describe('rooms:bake', () => {
  it('writes a picture per room, keeping the original on the share', async () => {
    const r = await run('--out', out, 'study');
    expect(r.err).toBe('');
    expect(fs.existsSync(path.join(out, 'study.webp'))).toBe(true);
    expect(fs.existsSync(path.join(h.art, 'hdri/wooden_lounge_4k.hdr'))).toBe(true);
    await run('--out', out, 'study');
    expect(downloads).toBe(1);
  });

  it('refuses unknown rooms, a missing share, a bad download, no 4k and an oversize picture', async () => {
    expect((await run('attic')).err).toMatch(/unknown room: attic/);
    expect((await run('--out', out, 'hangar')).err).toMatch(/no 4k/);
    h.bytes = 1e6;
    expect((await run('--out', out, 'musichall')).err).toMatch(/budget/);
    md5 = 'bad';
    expect((await run('--out', out, '--originals', path.join(h.mount, 'o'), 'study')).err).toMatch(/checksum/);
    h.mount = path.join(tmp, 'none');
    expect((await run('study')).err).toMatch(/share not found/);
  });
});
