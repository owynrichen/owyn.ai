// Build side of asset caching (docs/architecture/client.md, "Asset caching"), used by vite.config.ts: a content hash for
// every file under public/ (plus the files emitted from node_modules), and brotli copies of what shrinks.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import type { AssetManifest } from '../../shared/assets.ts';

export const assetHash = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex').slice(0, 16);

const walk = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => join(e.parentPath, e.name));

/** URL path to content hash for every file in `publicDir`; `extra` adds files served from elsewhere (URL path to file). */
export function hashAssets(publicDir: string, extra: Record<string, string> = {}): AssetManifest {
  const files = walk(publicDir).map((f) => [`/${relative(publicDir, f).split(sep).join('/')}`, f] as const);
  return Object.fromEntries([...files, ...Object.entries(extra)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([url, f]) => [url, assetHash(readFileSync(f))]));
}

// images and audio are compressed already
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.txt', '.svg', '.wasm', '.glb', '.hdr', '.onnx', '.tflite', '.task']);
const brotli = promisify(brotliCompress);

/** Writes `file.br` beside every file in `dir` that brotli shrinks by 5% or more; returns how many. */
export async function precompress(dir: string): Promise<number> {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile() && COMPRESSIBLE.has(extname(e.name)))
    .map((e) => join(e.parentPath, e.name));
  let written = 0;
  await Promise.all(
    files.map(async (f) => {
      const data = await readFile(f);
      if (data.length < 1024) return;
      // quality 5: within 1% of 9 on the models, and fast enough for the build
      const br = await brotli(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } });
      if (br.length > data.length * 0.95) return;
      await writeFile(`${f}.br`, br);
      written++;
    }),
  );
  return written;
}
