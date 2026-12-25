// Fetches the HDRIs listed in config/hdris.json from Poly Haven (CC0) and writes the web versions to
// public/scenes/hdri/. The downloaded originals stay on the NAS share (owyn.ai-assets/hdri/), not in git.
//   npm run hdri:fetch [-- id ...] [--originals <dir>] [--out <dir>]
// Poly Haven's API terms ask for a User-Agent naming the app and visible credit (NOTICE there, the About panel).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error plain .mjs without types
import { SHARE_ART, SHARE_MOUNT } from '../artpc.mjs';
import { downscale, readHdr, writeHdr } from './rgbe';

const API = 'https://api.polyhaven.com';
const HEADERS = { 'User-Agent': 'owyn.ai-hdri-fetch/1.0 (+https://owyn.ai)' };
export const MAX_FILE_BYTES = 2_000_000;
export const MAX_TOTAL_BYTES = 12_000_000;

export type HdriEntry = { asset: string; label: string; width: number; res?: '1k' | '2k' };

const root = fileURLToPath(new URL('../..', import.meta.url));
const list = JSON.parse(readFileSync(join(root, 'config/hdris.json'), 'utf8')) as Record<string, HdriEntry>;

async function get(url: string) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}
const md5 = (b: Buffer) => createHash('md5').update(b).digest('hex');

async function original(e: HdriEntry, dir: string): Promise<Buffer> {
  const res = e.res ?? '1k';
  const files = (await (await get(`${API}/files/${e.asset}`)).json()) as { hdri?: Record<string, { hdr?: { url: string; md5: string } }> };
  const file = files.hdri?.[res]?.hdr;
  if (!file) throw new Error(`${e.asset}: no ${res} .hdr`);
  const path = join(dir, `${e.asset}_${res}.hdr`);
  if (existsSync(path)) {
    const have = readFileSync(path);
    if (md5(have) === file.md5) return have;
  }
  const buf = Buffer.from(await (await get(file.url)).arrayBuffer());
  if (md5(buf) !== file.md5) throw new Error(`${e.asset}: checksum mismatch`);
  writeFileSync(path, buf);
  return buf;
}

async function notice(outDir: string) {
  const lines = [
    'HDRIs for the lighting environments (src/scenedebug/). All from Poly Haven (https://polyhaven.com), licensed',
    'CC0 1.0 (public domain): no attribution required, credited here anyway. Written by `npm run hdri:fetch` from',
    'config/hdris.json (box-filtered from the .hdr originals to RGBE, RLE).',
    '',
  ];
  for (const [id, e] of Object.entries(list)) {
    const info = (await (await get(`${API}/info/${e.asset}`)).json()) as { authors?: Record<string, string> };
    lines.push(`${`${id}.hdr`.padEnd(27)}  https://polyhaven.com/a/${e.asset.padEnd(22)}  ${Object.keys(info.authors ?? {}).join(', ')}`);
  }
  writeFileSync(join(outDir, 'NOTICE'), `${lines.join('\n')}\n`);
}

async function main(argv: string[]) {
  const args = [...argv];
  const option = (name: string) => {
    const at = args.indexOf(name);
    return at < 0 ? undefined : args.splice(at, 2)[1];
  };
  const given = option('--originals');
  const outDir = option('--out') ?? join(root, 'public/scenes/hdri');
  const ids = args;
  const unknown = ids.filter((id) => !(id in list));
  if (unknown.length) throw new Error(`unknown id: ${unknown.join(', ')} (config/hdris.json)`);
  if (!given && !existsSync(SHARE_MOUNT)) throw new Error(`share not found at ${SHARE_MOUNT}; mount it or pass --originals <dir>`);
  const dir = given ?? join(SHARE_ART, 'hdri');
  mkdirSync(dir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  for (const id of ids.length ? ids : Object.keys(list)) {
    const e = list[id]!;
    const web = writeHdr(downscale(readHdr(await original(e, dir)), e.width));
    if (web.length > MAX_FILE_BYTES) throw new Error(`${id}: ${web.length} bytes, over the ${MAX_FILE_BYTES} budget (lower its width)`);
    writeFileSync(join(outDir, `${id}.hdr`), web);
    console.log(`${id}: ${e.asset} -> ${e.width}x${e.width / 2}, ${Math.round(web.length / 1024)} KB`);
  }
  await notice(outDir);
  const total = readdirSync(outDir).filter((f) => f.endsWith('.hdr')).reduce((s, f) => s + statSync(join(outDir, f)).size, 0);
  console.log(`total ${(total / 1e6).toFixed(1)} MB`);
  if (total > MAX_TOTAL_BYTES) throw new Error(`total ${total} bytes, over the ${MAX_TOTAL_BYTES} budget`);
}

await main(process.argv.slice(2)).catch((e: Error) => {
  console.error(`hdri:fetch: ${e.message}`);
  process.exitCode = 1;
});
