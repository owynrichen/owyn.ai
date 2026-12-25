import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/run';
import { downscale, readHdr, writeHdr } from './rgbe';

const h = vi.hoisted(() => ({ mount: '', art: '' }));
vi.mock('../artpc.mjs', () => ({
  get SHARE_MOUNT() { return h.mount; },
  get SHARE_ART() { return h.art; },
}));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-hdri-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());

const source = writeHdr({ width: 1024, height: 512, rgb: new Float32Array(1024 * 512 * 3).fill(0.5) });
let md5 = '';
let calls: { url: string; agent: string }[] = [];
let n = 0;
let out = '';
beforeEach(() => {
  calls = [];
  md5 = createHash('md5').update(source).digest('hex');
  const dir = path.join(tmp, String(n++));
  h.mount = dir;
  fs.mkdirSync(dir);
  h.art = path.join(dir, 'assets');
  out = path.join(dir, 'web');
  vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string> }) => {
    calls.push({ url, agent: init.headers['User-Agent']! });
    if (url.includes('/files/')) return new Response(JSON.stringify({ hdri: { '1k': { hdr: { url: 'https://dl.test/a.hdr', md5 } } } }));
    if (url.includes('/info/')) return new Response(JSON.stringify({ authors: { 'Greg Zaal': 'All' } }));
    return new Response(new Uint8Array(source));
  });
});
const run = (...args: string[]) => runScript(() => import('./fetch'), args);

describe('hdri:fetch', () => {
  it('keeps the original on the share, writes the web version and a credit, and does not download twice', async () => {
    const r = await run('--out', out, 'study');
    expect(r.err).toBe('');
    expect(fs.readFileSync(path.join(h.art, 'hdri/wooden_lounge_1k.hdr'))).toEqual(source);
    const web = readHdr(fs.readFileSync(path.join(out, 'study.hdr')));
    expect([web.width, web.height, web.rgb[0]]).toEqual([1024, 512, 0.5]);
    expect(fs.readFileSync(path.join(out, 'NOTICE'), 'utf8')).toMatch(/polyhaven\.com\/a\/wooden_lounge\s+Greg Zaal/);
    expect(calls.every((c) => c.agent.startsWith('owyn.ai-hdri-fetch/'))).toBe(true);
    calls = [];
    await run('--out', out, 'study');
    expect(calls.some((c) => c.url.startsWith('https://dl.test'))).toBe(false);
  });

  it('takes another originals folder, and refetches a damaged original', async () => {
    const originals = path.join(tmp, 'elsewhere');
    fs.mkdirSync(originals, { recursive: true });
    fs.writeFileSync(path.join(originals, 'lebombo_1k.hdr'), 'junk');
    h.mount = '/nowhere';
    const r = await run('lebombo', '--originals', originals, '--out', out);
    expect(r.out).toContain('512x256');
    expect(fs.readFileSync(path.join(originals, 'lebombo_1k.hdr'))).toEqual(source);
  });

  it('fails on an unknown id, a missing share, a bad checksum or a failed request', async () => {
    expect((await run('nope', '--out', out)).err).toContain('unknown id: nope');
    md5 = 'wrong';
    expect((await run('study', '--out', out)).err).toContain('checksum mismatch');
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }));
    expect((await run('study', '--out', out)).err).toContain('HTTP 500');
    vi.stubGlobal('fetch', async () => new Response('{}'));
    expect((await run('study', '--out', out)).err).toContain('no 1k .hdr');
    h.mount = '/nowhere';
    const r = await run('study', '--out', out);
    expect([r.code, r.err]).toEqual([1, expect.stringContaining('share not found')]);
  });

  it('keeps every committed web HDRI inside the budget, one per config entry', () => {
    const list = JSON.parse(fs.readFileSync(new URL('../../config/hdris.json', import.meta.url), 'utf8')) as Record<string, { width: number }>;
    const dir = new URL('../../public/scenes/hdri/', import.meta.url);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.hdr')).sort()).toEqual(Object.keys(list).map((id) => `${id}.hdr`).sort());
    let total = 0;
    for (const [id, e] of Object.entries(list)) {
      const b = fs.readFileSync(new URL(`${id}.hdr`, dir));
      expect(b.length, id).toBeLessThanOrEqual(2_000_000);
      expect(b.subarray(0, 100).toString(), id).toContain(`+X ${e.width}`);
      total += b.length;
    }
    expect(total).toBeLessThanOrEqual(12_000_000);
  });
});

describe('rgbe', () => {
  it('reads flat pixels, box-filters them and round-trips through RLE', () => {
    const header = Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 16 +X 32\n');
    const pixels = Buffer.alloc(32 * 16 * 4);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) pixels.set([128, 64, 32, 129], 4 * (y * 32 + x));
    const d = readHdr(writeHdr(downscale(readHdr(Buffer.concat([header, pixels])), 16)));
    expect([d.width, d.height]).toEqual([16, 8]);
    expect([...d.rgb.slice(0, 3)]).toEqual([1, 0.5, 0.25]);
    expect([...d.rgb.slice(15 * 3, 16 * 3)]).toEqual([0, 0, 0]);
  });

  it('writes literal and run bytes', () => {
    const rgb = new Float32Array(16 * 8 * 3);
    for (let i = 0; i < 16 * 8; i++) rgb.fill(i % 16 < 8 ? 0.25 + (i % 16) / 16 : 0.5, i * 3, i * 3 + 3);
    expect([...readHdr(writeHdr({ width: 16, height: 8, rgb })).rgb]).toEqual([...rgb]);
  });

  it('refuses what it cannot read or scale', () => {
    expect(() => readHdr(Buffer.from('nothing'))).toThrow('not a Radiance');
    expect(() => readHdr(Buffer.from('x\n\n+X 2 +Y 2\n'))).toThrow('orientation');
    expect(() => downscale({ width: 8, height: 4, rgb: new Float32Array(96) }, 3)).toThrow('cannot downscale');
  });
});
