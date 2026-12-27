// Bakes each room's plate (config/rooms.json) from its HDRI's 4k original into public/scenes/rooms/<id>.webp.
//   npm run rooms:bake [-- id ...] [--originals <dir>] [--out <dir>]
// A retouched part (tools/rooms/patches/<id>.webp, RGBA; needs `dwebp`) is painted over the result.
// Originals (Poly Haven, CC0) are downloaded to the NAS share like `npm run hdri:fetch`'s. Needs `cwebp` (brew install webp).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
// @ts-expect-error plain .mjs without types
import { SHARE_ART, SHARE_MOUNT } from '../artpc.mjs';
import { PLATE, PROJECTED } from '../../src/scenedebug/rooms';
import { readHdr } from '../hdri/rgbe';
import { crop, diskBlur, encode, retouch } from './plate';

export const MAX_PLATE_BYTES = 200_000;
const HEADERS = { 'User-Agent': 'owyn.ai-hdri-fetch/1.0 (+https://owyn.ai)' };
const root = fileURLToPath(new URL('../..', import.meta.url));
const hdris = JSON.parse(readFileSync(join(root, 'config/hdris.json'), 'utf8')) as Record<string, { asset: string }>;

async function original(asset: string, dir: string): Promise<Buffer> {
  const files = (await (await fetch(`https://api.polyhaven.com/files/${asset}`, { headers: HEADERS })).json()) as { hdri?: Record<string, { hdr?: { url: string; md5: string } }> };
  const file = files.hdri?.['4k']?.hdr;
  if (!file) throw new Error(`${asset}: no 4k .hdr`);
  const path = join(dir, `${asset}_4k.hdr`);
  const sum = (b: Buffer) => createHash('md5').update(b).digest('hex');
  if (existsSync(path)) {
    const have = readFileSync(path);
    if (sum(have) === file.md5) return have;
  }
  const buf = Buffer.from(await (await fetch(file.url, { headers: HEADERS })).arrayBuffer());
  if (sum(buf) !== file.md5) throw new Error(`${asset}: checksum mismatch`);
  writeFileSync(path, buf);
  return buf;
}

async function main(argv: string[]) {
  const args = [...argv];
  const option = (name: string) => {
    const at = args.indexOf(name);
    return at < 0 ? undefined : args.splice(at, 2)[1];
  };
  const given = option('--originals');
  const out = option('--out') ?? join(root, 'public/scenes/rooms');
  const unknown = args.filter((id) => !(id in PROJECTED));
  if (unknown.length) throw new Error(`unknown room: ${unknown.join(', ')} (config/rooms.json)`);
  if (!given && !existsSync(SHARE_MOUNT)) throw new Error(`share not found at ${SHARE_MOUNT}; mount it or pass --originals <dir>`);
  const dir = given ?? join(SHARE_ART, 'hdri');
  mkdirSync(dir, { recursive: true });
  mkdirSync(out, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), 'rooms-'));
  try {
    for (const id of args.length ? args : Object.keys(PROJECTED)) {
      const room = PROJECTED[id]!;
      const src = readHdr(await original(hdris[room.hdri]!.asset, dir));
      const radius = (room.blur * PLATE.width) / (2 * PLATE.yaw);
      const plate = diskBlur(crop(src, room), radius);
      const png = new PNG({ width: plate.width, height: plate.height });
      png.data = encode(plate, room.exposure);
      const patch = join(root, 'tools/rooms/patches', `${id}.webp`);
      if (existsSync(patch)) {
        execFileSync('dwebp', ['-quiet', patch, '-o', join(tmp, `${id}-patch.png`)]);
        const p = PNG.sync.read(readFileSync(join(tmp, `${id}-patch.png`)));
        if (p.width !== plate.width || p.height !== plate.height) throw new Error(`${id}: the patch must be ${plate.width}x${plate.height}`);
        png.data = retouch(png.data, p.data, plate.width, plate.height, radius);
      }
      writeFileSync(join(tmp, `${id}.png`), PNG.sync.write(png));
      const file = join(out, `${id}.webp`);
      execFileSync('cwebp', ['-quiet', '-q', '84', join(tmp, `${id}.png`), '-o', file]);
      const bytes = statSync(file).size;
      if (bytes > MAX_PLATE_BYTES) throw new Error(`${id}: ${bytes} bytes, over the ${MAX_PLATE_BYTES} budget`);
      console.log(`${id}: ${Math.round(bytes / 1024)} KB`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

await main(process.argv.slice(2)).catch((e: Error) => {
  console.error(`rooms:bake: ${e.message}`);
  process.exitCode = 1;
});
