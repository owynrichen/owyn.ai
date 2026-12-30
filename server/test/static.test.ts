// Asset versioning and static serving: the build's manifest and brotli copies (asset-build.ts), then the headers
// (static.ts) on a real HTTP server.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { brotliDecompressSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ASSET_MANIFEST_FILE, type AssetManifest } from '../../shared/assets.ts';
import { assetHash, hashAssets, precompress } from '../src/asset-build.ts';
import { loadManifest, serveStatic } from '../src/static.ts';

const root = mkdtempSync(join(tmpdir(), 'owyn-assets-'));
const pub = join(root, 'public');
const dist = join(root, 'dist');
const GLB = 'head '.repeat(1000);
const NOISE = randomBytes(4096);
let manifest: AssetManifest;
let server: Server;
let port: number;

const put = (dir: string, path: string, data: string | Buffer) => {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), data);
};

beforeAll(async () => {
  for (const dir of [pub, dist]) {
    put(dir, 'models/head.glb', GLB);
    put(dir, 'scenes/hdri/x.hdr', NOISE);
    put(dir, 'scenes/rooms/new-room.webp', 'room');
  }
  put(pub, 'models/.DS_Store', 'x');
  put(root, 'extra.wasm', 'wasm');
  put(dist, 'index.html', '<h1>owyn</h1>');
  put(dist, 'sw.js', 'sw');
  put(dist, 'assets/app-abc.js', 'js');
  manifest = hashAssets(pub, { '/camera/wasm/x.wasm': join(root, 'extra.wasm') });
  put(dist, ASSET_MANIFEST_FILE, JSON.stringify(manifest));
  await precompress(dist);
  server = createServer((req, res) => void serveStatic(req, res, decodeURIComponent(req.url!.split('?')[0]!), dist, loadManifest(dist)));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});

const get = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    request({ port, path, headers, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
    })
      .on('error', reject)
      .end();
  });

describe('asset manifest', () => {
  it('hashes every public file, whatever its folder, plus the extra ones', () => {
    expect(Object.keys(manifest)).toEqual(['/camera/wasm/x.wasm', '/models/head.glb', '/scenes/hdri/x.hdr', '/scenes/rooms/new-room.webp']);
    expect(manifest['/models/head.glb']).toBe(assetHash(GLB));
    expect(manifest['/models/head.glb']).toMatch(/^[0-9a-f]{16}$/);
  });
  it('changes with the content', () => expect(assetHash('head a')).not.toBe(assetHash('head b')));
  it('is empty for a folder that is not a built client', () => expect(loadManifest(pub)).toEqual({}));
  it('brotli-copies only what shrinks', () => {
    expect(brotliDecompressSync(readFileSync(join(dist, 'models/head.glb.br'))).toString()).toBe(GLB);
    expect(existsSync(join(dist, 'scenes/hdri/x.hdr.br'))).toBe(false);
  });
});

describe('static headers', () => {
  const hash = () => manifest['/models/head.glb']!;
  const IMMUTABLE = 'public, max-age=31536000, immutable';

  it('marks a versioned asset immutable only when the hash is the file’s', async () => {
    const r = await get(`/models/head.glb?v=${hash()}`);
    expect(r.headers).toMatchObject({ 'cache-control': IMMUTABLE, 'content-type': 'model/gltf-binary', etag: `"${hash()}"`, vary: 'accept-encoding' });
    expect(r.headers['content-encoding']).toBeUndefined();
    expect(r.body.toString()).toBe(GLB);
    expect((await get('/models/head.glb?v=0000000000000000')).headers['cache-control']).toBe('no-cache');
    expect((await get('/assets/app-abc.js')).headers['cache-control']).toBe(IMMUTABLE);
  });

  it('keeps old URLs working, briefly cached', async () => {
    const r = await get('/models/head.glb');
    expect([r.status, r.headers['cache-control']]).toEqual([200, 'public, max-age=300']);
    for (const path of ['/', '/sw.js', `/${ASSET_MANIFEST_FILE}`]) expect((await get(path)).headers['cache-control']).toBe('no-cache');
    expect((await get('/scenes/hdri/x.hdr')).headers['content-type']).toBe('image/vnd.radiance');
    expect((await get('/models/nope.glb')).status).toBe(404);
  });

  it('serves brotli to browsers that take it', async () => {
    for (const accept of ['br', 'gzip, deflate, br, zstd', 'br;q=0.5']) {
      const r = await get('/models/head.glb', { 'accept-encoding': accept });
      expect(r.headers).toMatchObject({ 'content-encoding': 'br', etag: `"${hash()}-br"`, 'content-length': String(r.body.length) });
      expect(brotliDecompressSync(r.body).toString()).toBe(GLB);
    }
    for (const accept of ['gzip', 'br;q=0', 'br; q=0.0']) expect((await get('/models/head.glb', { 'accept-encoding': accept })).headers['content-encoding']).toBeUndefined();
  });

  it('answers 304 to a matching ETag or date', async () => {
    const first = await get('/models/head.glb');
    const etag = first.headers.etag!;
    for (const h of [{ 'if-none-match': etag }, { 'if-none-match': `"other", W/${etag}` }, { 'if-none-match': '*' }, { 'if-modified-since': first.headers['last-modified']! }]) {
      const r = await get('/models/head.glb', h as Record<string, string>);
      expect([r.status, r.body.length, r.headers.etag]).toEqual([304, 0, etag]);
    }
    for (const h of [{ 'if-none-match': '"other"' }, { 'if-modified-since': 'Thu, 01 Jan 1970 00:00:00 GMT' }, { 'if-modified-since': 'junk' }]) {
      expect((await get('/models/head.glb', h as Record<string, string>)).status).toBe(200);
    }
  });

  it('answers HEAD with the headers and no body', async () => {
    const r = await get('/models/head.glb', {}, 'HEAD');
    expect([r.status, r.body.length, r.headers['content-length']]).toEqual([200, 0, String(GLB.length)]);
  });

  it('ignores a brotli copy older than its file, and tags a file outside the manifest by size and date', async () => {
    utimesSync(join(dist, 'models/head.glb.br'), new Date(0), new Date(0));
    expect((await get('/models/head.glb', { 'accept-encoding': 'br' })).headers['content-encoding']).toBeUndefined();
    expect((await get('/sw.js')).headers.etag).toMatch(/^"2-[0-9a-f]+"$/);
  });
});
