// Comparison sheet: photo | render | 50/50 overlay | clay render | landmark-error heatmap (on the render).
// Heatmap dots: green = 0, red >= 0.1 interocular distances; photo landmarks as small white dots.
import { PNG } from 'pngjs';
import type { Img, Pt } from './metrics';

export function heatColor(e: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, e / 0.1));
  return [Math.round(255 * Math.min(1, 2 * t)), Math.round(255 * Math.min(1, 2 * (1 - t))), 0];
}

export function makeSheet(photo: Img, render: Img, clay: Img, rLm: Pt[], err: number[], pLm: Pt[]): Buffer {
  const { w, h } = photo;
  const png = new PNG({ width: w * 5, height: h });
  const put = (panel: number, x: number, y: number, c: number[]) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const k = 4 * (y * w * 5 + panel * w + x);
    png.data[k] = c[0]!; png.data[k + 1] = c[1]!; png.data[k + 2] = c[2]!; png.data[k + 3] = 255;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = 4 * (y * w + x);
      const p = [photo.data[k]!, photo.data[k + 1]!, photo.data[k + 2]!];
      const r = [render.data[k]!, render.data[k + 1]!, render.data[k + 2]!];
      put(0, x, y, p);
      put(1, x, y, r);
      put(2, x, y, p.map((v, i) => (v + r[i]!) >> 1));
      put(3, x, y, [clay.data[k]!, clay.data[k + 1]!, clay.data[k + 2]!]);
      const g = (r[0]! + r[1]! + r[2]!) / 6;
      put(4, x, y, [g, g, g]);
    }
  const dot = (c: Pt, rad: number, col: number[]) => {
    for (let dy = -rad; dy <= rad; dy++)
      for (let dx = -rad; dx <= rad; dx++) if (dx * dx + dy * dy <= rad * rad) put(4, Math.round(c[0]) + dx, Math.round(c[1]) + dy, col);
  };
  for (const p of pLm.slice(0, 468)) dot(p, 1, [255, 255, 255]);
  rLm.slice(0, 468).forEach((p, i) => dot(p, 2, heatColor(err[i] ?? 0)));
  return PNG.sync.write(png);
}
