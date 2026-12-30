// Serves the built client. Versioned assets (shared/assets.ts) and Vite's hashed /assets/ are immutable; everything
// else is revalidated with ETag / Last-Modified. Brotli copies made at build time are used when the browser takes them.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ASSET_MANIFEST_FILE, type AssetManifest } from '../../shared/assets.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.hdr': 'image/vnd.radiance',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
};

const IMMUTABLE = 'public, max-age=31536000, immutable';
/** an unversioned request: an old page or a hand-typed URL */
const SHORT = 'public, max-age=300';

export function loadManifest(dir: string): AssetManifest {
  try {
    return JSON.parse(readFileSync(join(dir, ASSET_MANIFEST_FILE), 'utf8')) as AssetManifest;
  } catch {
    return {}; // not a built client: nothing is immutable but /assets/
  }
}

async function find(dir: string, decoded: string) {
  const path = normalize(decoded).replace(/^(\.\.[/\\])+/, '');
  // only extensionless paths (client routes) fall back to index.html; a missing asset is a 404
  const candidates = [join(dir, path)];
  if (!extname(path)) candidates.push(join(dir, 'index.html'));
  for (const candidate of candidates) {
    if (!candidate.startsWith(dir)) continue;
    const s = await stat(candidate).catch(() => null);
    if (s?.isFile()) return { path: candidate, stat: s };
  }
  return null;
}

const takesBrotli = (header: string | undefined) => !!header?.split(',').some((e) => /^\s*br\s*(;(?!\s*q=0(\.0*)?\s*$).*)?$/i.test(e));

function fresh(req: IncomingMessage, etag: string, modified: number) {
  const match = req.headers['if-none-match'];
  // Cloudflare turns a strong ETag weak when it re-encodes, so compare without the W/
  if (match) return match.split(',').some((t) => t.trim() === '*' || t.trim().replace(/^W\//, '') === etag);
  const since = Date.parse(req.headers['if-modified-since'] ?? '');
  return Math.floor(modified / 1000) * 1000 <= since;
}

/** `decoded`: the request's path, percent-decoded. */
export async function serveStatic(req: IncomingMessage, res: ServerResponse, decoded: string, dir: string, manifest: AssetManifest) {
  const file = await find(dir, decoded);
  if (!file) {
    res.writeHead(404).end();
    return;
  }
  const name = `/${relative(dir, file.path).split(sep).join('/')}`;
  const hash = manifest[name];
  const v = new URLSearchParams((req.url ?? '').split('?')[1] ?? '').get('v');
  const type = TYPES[extname(file.path)] ?? 'application/octet-stream';
  // a hash that isn't this file's (a page from before or after a deploy) must not be kept under that URL
  const cache =
    name.startsWith('/assets/') || (v && v === hash)
      ? IMMUTABLE
      : v || name === '/sw.js' || name === `/${ASSET_MANIFEST_FILE}` || extname(name) === '.html'
        ? 'no-cache'
        : SHORT;
  const br = await stat(`${file.path}.br`).catch(() => null);
  const encoded = br && br.mtimeMs >= file.stat.mtimeMs && takesBrotli(String(req.headers['accept-encoding'] ?? '')) ? br : null;
  const etag = `"${hash ?? `${file.stat.size.toString(16)}-${Math.floor(file.stat.mtimeMs).toString(16)}`}${encoded ? '-br' : ''}"`;
  const headers = {
    'cache-control': cache,
    etag,
    'last-modified': file.stat.mtime.toUTCString(),
    ...(br ? { vary: 'accept-encoding' } : {}),
  };
  if (fresh(req, etag, file.stat.mtimeMs)) {
    res.writeHead(304, headers).end();
    return;
  }
  const full = { ...headers, 'content-type': type, 'content-length': (encoded ?? file.stat).size, ...(encoded ? { 'content-encoding': 'br' } : {}) };
  // link-preview fetchers ask with HEAD first
  if (req.method === 'HEAD') {
    res.writeHead(200, full).end();
    return;
  }
  // streamed, so slow or stalled downloads don't each hold a whole file in memory
  const body = createReadStream(encoded ? `${file.path}.br` : file.path);
  res.writeHead(200, full);
  await pipeline(body, res).catch((err) => {
    if (err?.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw err; // else the visitor went away
  });
}
