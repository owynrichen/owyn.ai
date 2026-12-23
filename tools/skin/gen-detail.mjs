// Generates the tileable skin micro-detail texture (public/textures/skin-detail.webp): procedural pores and fine
// wrinkles, never derived from photos. Channels: RG = tangent-space normal xy (0.5 = flat), B = roughness offset
// (0.5 = none), A = cavity (1 = open skin, darker in pores and creases). Seeded, so reruns are identical.
// Usage: node tools/skin/gen-detail.mjs   (needs `cwebp` on PATH; writes a PNG next to it if cwebp is missing)
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { PNG } from 'pngjs';

const N = 512;
let seed = 0x5eed1234;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const wrap = (i) => ((i % N) + N) % N;

const h = new Float32Array(N * N); // height, 0 = surface
const rough = new Float32Array(N * N);

// tileable value noise (period N at every octave)
function valueNoise(cells) {
  const g = new Float32Array(cells * cells).map(() => rnd() * 2 - 1);
  const out = new Float32Array(N * N);
  const s = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const fx = (x / N) * cells, fy = (y / N) * cells;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = s(fx - x0), ty = s(fy - y0);
      const at = (i, j) => g[(j % cells) * cells + (i % cells)];
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
      const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
      out[y * N + x] = a + (b - a) * ty;
    }
  return out;
}

// 1) soft low-frequency undulation
for (const [cells, amp] of [[8, 0.08], [16, 0.06], [32, 0.08]]) {
  const n = valueNoise(cells);
  for (let i = 0; i < h.length; i++) h[i] += n[i] * amp;
}

// 2) fine wrinkles: two crossing families of thin, wavy grooves (the skin's diamond micro-relief)
for (const [angle, count, depth] of [[0.5, 30, 0.35], [-0.75, 24, 0.3], [1.4, 12, 0.2]]) {
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const warp = valueNoise(8);
  const along = valueNoise(16);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      // projected coordinate across the grooves; integer multiples keep it tileable
      const kx = Math.round(ca * count), ky = Math.round(sa * count);
      const p = (kx * x + ky * y) / N + warp[i] * 1.2;
      const f = p - Math.floor(p);
      const groove = Math.exp(-((f - 0.5) ** 2) / 0.0025); // thin gaussian groove
      h[i] -= groove * depth * Math.max(0, 0.3 + along[i]);
    }
}

// 3) pores: small gaussian pits, wrapped across the tile edges
const PORES = 1400;
for (let k = 0; k < PORES; k++) {
  const cx = rnd() * N, cy = rnd() * N;
  const r = 1.1 + rnd() * 1.6;
  const d = 0.9 + rnd() * 0.9;
  const R = Math.ceil(r * 3);
  for (let dy = -R; dy <= R; dy++)
    for (let dx = -R; dx <= R; dx++) {
      const x = Math.floor(cx) + dx, y = Math.floor(cy) + dy;
      const q = ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / (r * r);
      if (q > 9) continue;
      const i = wrap(y) * N + wrap(x);
      h[i] -= d * Math.exp(-q);
      rough[i] += 0.5 * Math.exp(-q); // pores read slightly rougher (they don't hold a clean highlight)
    }
}

// normals from the wrapped height field; cavity from local concavity
const STRENGTH = 0.9;
const png = new PNG({ width: N, height: N });
const rn = valueNoise(24);
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++) {
    const H = (xx, yy) => h[wrap(yy) * N + wrap(xx)];
    const dx = (H(x + 1, y) - H(x - 1, y)) * STRENGTH;
    const dy = (H(x, y + 1) - H(x, y - 1)) * STRENGTH;
    const len = Math.hypot(dx, dy, 1);
    const nx = -dx / len, ny = -dy / len;
    const lap = (H(x + 1, y) + H(x - 1, y) + H(x, y + 1) + H(x, y - 1)) / 4 - H(x, y);
    const cavity = Math.max(0, Math.min(1, 1 - Math.max(0, lap) * 1.6 - Math.max(0, -H(x, y) - 0.6) * 0.25));
    const r = Math.max(0, Math.min(1, 0.5 + rough[y * N + x] * 0.5 + rn[y * N + x] * 0.12));
    const o = (y * N + x) * 4;
    png.data[o] = Math.round((nx * 0.5 + 0.5) * 255);
    png.data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    png.data[o + 2] = Math.round(r * 255);
    png.data[o + 3] = Math.round(cavity * 255);
  }

mkdirSync('public/textures', { recursive: true });
const pngPath = 'public/textures/skin-detail.png';
writeFileSync(pngPath, PNG.sync.write(png));
try {
  execFileSync('cwebp', ['-quiet', '-q', '85', '-alpha_q', '100', '-exact', pngPath, '-o', 'public/textures/skin-detail.webp']);
  rmSync(pngPath);
  console.log('wrote public/textures/skin-detail.webp');
} catch {
  console.log('cwebp not found: wrote', pngPath);
}
