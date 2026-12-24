// Downscales a Radiance .hdr (RGBE) equirect by an integer box filter and writes it RLE-compressed.
//   node tools/scenedebug/hdr-downscale.mjs in.hdr out.hdr [width=512]
// Used for the scene debug HDRIs in public/scenes/hdri/ (Poly Haven 1k originals, CC0; see NOTICE there).
import { readFileSync, writeFileSync } from 'node:fs';

const [inPath, outPath, wArg] = process.argv.slice(2);
const buf = readFileSync(inPath);

let p = 0;
const line = () => {
  let s = '';
  while (buf[p] !== 0x0a) s += String.fromCharCode(buf[p++]);
  p++;
  return s;
};
while (line() !== '');
const res = line().match(/-Y (\d+) \+X (\d+)/);
const H = +res[1];
const W = +res[2];

const px = new Float32Array(W * H * 3);
const scan = new Uint8Array(W * 4);
for (let y = 0; y < H; y++) {
  if (buf[p] === 2 && buf[p + 1] === 2 && !(buf[p + 2] & 0x80)) {
    p += 4;
    for (let c = 0; c < 4; c++) {
      let x = 0;
      while (x < W) {
        let n = buf[p++];
        if (n > 128) {
          n -= 128;
          const v = buf[p++];
          while (n--) scan[x++ * 4 + c] = v;
        } else while (n--) scan[x++ * 4 + c] = buf[p++];
      }
    }
  } else {
    scan.set(buf.subarray(p, p + W * 4));
    p += W * 4;
  }
  for (let x = 0; x < W; x++) {
    const e = scan[x * 4 + 3];
    const f = e ? Math.pow(2, e - 136) : 0;
    for (let c = 0; c < 3; c++) px[(y * W + x) * 3 + c] = scan[x * 4 + c] * f;
  }
}

const w = +(wArg ?? 512);
const k = W / w;
const h = H / k;
const out = [Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`)];
for (let y = 0; y < h; y++) {
  const rgbe = new Uint8Array(w * 4);
  for (let x = 0; x < w; x++) {
    const s = [0, 0, 0];
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) for (let c = 0; c < 3; c++) s[c] += px[((y * k + j) * W + x * k + i) * 3 + c];
    const v = s.map((a) => a / (k * k));
    const m = Math.max(...v);
    if (m < 1e-32) continue;
    const e = Math.ceil(Math.log2(m) + 1e-9);
    const sc = 256 / Math.pow(2, e);
    for (let c = 0; c < 3; c++) rgbe[x * 4 + c] = Math.min(255, Math.floor(v[c] * sc));
    rgbe[x * 4 + 3] = e + 128;
  }
  const bytes = [2, 2, w >> 8, w & 255];
  for (let c = 0; c < 4; c++) {
    let x = 0;
    while (x < w) {
      let run = 1;
      while (x + run < w && run < 127 && rgbe[(x + run) * 4 + c] === rgbe[x * 4 + c]) run++;
      if (run > 2) {
        bytes.push(128 + run, rgbe[x * 4 + c]);
        x += run;
        continue;
      }
      let n = 0;
      const start = x;
      while (x < w && n < 128) {
        if (x + 2 < w && rgbe[x * 4 + c] === rgbe[(x + 1) * 4 + c] && rgbe[x * 4 + c] === rgbe[(x + 2) * 4 + c]) break;
        x++;
        n++;
      }
      bytes.push(n);
      for (let i = start; i < start + n; i++) bytes.push(rgbe[i * 4 + c]);
    }
  }
  out.push(Buffer.from(bytes));
}
writeFileSync(outPath, Buffer.concat(out));
console.log(`${inPath} ${W}x${H} -> ${outPath} ${w}x${h} ${Buffer.concat(out).length} bytes`);
