// Covering: one flat colour over an area, with a soft rim outside it. Not a blur: no original pixel inside the area
// survives, and the rim (where some would show through) starts only beyond it.
import type { Box } from './boxes';

/** Width of the soft rim, as a share of the area's half size. */
export const RIM = 0.12;

/** Distance from the centre of a rounded box: up to 1 is inside. */
export const reach = (b: Box, x: number, y: number) => {
  const dx = (x - (b.x + b.w / 2)) / (b.w / 2);
  const dy = (y - (b.y + b.h / 2)) / (b.h / 2);
  return (dx ** 4 + dy ** 4) ** 0.25;
};

export type Pixels = { data: Uint8ClampedArray; width: number; height: number };

/** Covers `area` (picture pixels) in place. The colour is the average of what was there. */
export function cover(p: Pixels, area: Box): void {
  const x0 = Math.max(0, Math.floor(area.x - area.w * RIM));
  const y0 = Math.max(0, Math.floor(area.y - area.h * RIM));
  const x1 = Math.min(p.width, Math.ceil(area.x + area.w * (1 + RIM)));
  const y1 = Math.min(p.height, Math.ceil(area.y + area.h * (1 + RIM)));
  // how far each row lies inside a rounded box `by` times the area's size, about: the columns next to it are checked one by one
  const mid = area.x + area.w / 2;
  const half = (y: number, by: number) => {
    const dy = (y + 0.5 - (area.y + area.h / 2)) / ((area.h / 2) * by);
    return dy ** 4 < 1 ? (1 - dy ** 4) ** 0.25 * (area.w / 2) * by : 0;
  };
  /** First column of a row that is inside the area, and the one after the last. */
  const inside = (y: number): [number, number] => {
    const r = half(y, 1);
    // both within the picture, also where the middle isn't
    let from = Math.min(x1, Math.max(x0, Math.floor(mid - r) - 2));
    let to = Math.max(from, Math.min(x1, Math.ceil(mid + r) + 2));
    while (from < to && reach(area, from + 0.5, y + 0.5) > 1) from++;
    while (to > from && reach(area, to - 0.5, y + 0.5) > 1) to--;
    return [from, to];
  };
  const { data } = p;
  const colour = [0, 0, 0];
  let n = 0;
  const rows: Array<[number, number]> = [];
  for (let y = y0; y < y1; y++) {
    const [from, to] = inside(y);
    rows.push([from, to]);
    n += to - from;
    let [r, g, b] = [0, 0, 0];
    for (let i = (y * p.width + from) * 4, end = (y * p.width + to) * 4; i < end; i += 4) {
      r += data[i]!;
      g += data[i + 1]!;
      b += data[i + 2]!;
    }
    colour[0]! += r;
    colour[1]! += g;
    colour[2]! += b;
  }
  if (!n) return;
  for (let k = 0; k < 3; k++) colour[k] = Math.round(colour[k]! / n);
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  const flat = new Uint32Array(new Uint8Array([...colour, 255]).buffer)[0]!;
  const rim = (y: number, from: number, to: number) => {
    for (let x = from; x < to; x++) {
      const r = reach(area, x + 0.5, y + 0.5);
      if (r >= 1 + RIM) continue;
      const a = (1 + RIM - r) / RIM;
      const i = (y * p.width + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = data[i + k]! + (colour[k]! - data[i + k]!) * a;
      data[i + 3] = 255;
    }
  };
  for (let y = y0; y < y1; y++) {
    const [from, to] = rows[y - y0]!;
    const r = half(y, 1 + RIM) + 2;
    const [left, right] = [Math.max(x0, Math.floor(mid - r)), Math.min(x1, Math.ceil(mid + r))];
    if (from >= to) rim(y, left, right);
    else {
      rim(y, left, from);
      pixels.fill(flat, y * p.width + from, y * p.width + to);
      rim(y, to, right);
    }
  }
}
