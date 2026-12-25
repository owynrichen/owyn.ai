import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runScript } from '../test/script';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-hdr-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const header = (w: number, h: number) => Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`);
/** decodes the output: RGB radiance per pixel */
function decode(f: string) {
  const b = fs.readFileSync(f);
  const at = b.indexOf('\n\n') + 2;
  const nl = b.indexOf('\n', at);
  const [, h, w] = b.subarray(at, nl).toString().match(/-Y (\d+) \+X (\d+)/)!.map(Number) as [number, number, number];
  let p = nl + 1;
  const out: number[][] = [];
  for (let y = 0; y < h; y++) {
    p += 4;
    const scan = new Uint8Array(w * 4);
    for (let c = 0; c < 4; c++)
      for (let x = 0; x < w; ) {
        let n = b[p++]!;
        if (n > 128) {
          for (const v = b[p++]!; n > 128; n--) scan[x++ * 4 + c] = v;
        } else while (n--) scan[x++ * 4 + c] = b[p++]!;
      }
    for (let x = 0; x < w; x++) {
      const e = scan[4 * x + 3]!;
      out.push([0, 1, 2].map((c) => (e ? scan[4 * x + c]! * 2 ** (e - 136) : 0)));
    }
  }
  return { w, h, out };
}
const run = (...args: string[]) => runScript(() => import('./hdr-downscale.mjs' as string), args);

describe('hdr downscale', () => {
  it('box-filters flat (uncompressed) pixels and writes RLE', async () => {
    const W = 32, H = 16;
    // left half 1.0 (mantissa 128, exponent 129), right half black
    const pixels = Buffer.alloc(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) pixels.set([128, 64, 32, 129], 4 * (y * W + x));
    const input = path.join(tmp, 'in.hdr'), output = path.join(tmp, 'out.hdr');
    fs.writeFileSync(input, Buffer.concat([header(W, H), pixels]));
    const r = await run(input, output, '16');
    expect(r.error).toBeUndefined();
    const d = decode(output);
    expect([d.w, d.h]).toEqual([16, 8]);
    expect(d.out[0]).toEqual([1, 0.5, 0.25]);
    expect(d.out[15]).toEqual([0, 0, 0]);
    expect(r.out).toContain('32x16 ->');
  });

  it('reads RLE scanlines, and mixes literal and run bytes', async () => {
    const W = 16, H = 8;
    const scan: number[] = [2, 2, 0, W];
    // R: 8 literals then a run of 8; G, B: runs; E: runs
    scan.push(8, 10, 200, 30, 90, 50, 130, 70, 255, 128 + 8, 100);
    scan.push(128 + W, 40, 128 + W, 20, 128 + W, 129);
    const input = path.join(tmp, 'rle.hdr'), output = path.join(tmp, 'rle-out.hdr');
    fs.writeFileSync(input, Buffer.concat([header(W, H), ...Array.from({ length: H }, () => Buffer.from(scan))]));
    await run(input, output, '16');
    const d = decode(output);
    expect(d.out.slice(0, 2).map((p) => p[0])).toEqual([10 / 128, 200 / 128]);
    expect(d.out[12]![0]).toBeCloseTo(100 / 128);
  });
});
