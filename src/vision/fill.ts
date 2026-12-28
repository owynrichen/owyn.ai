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

/** Whether `keep` leaves this point out, or an area covers it. Without `keep`, only areas cover. */
export const covers = (areas: readonly Box[], keep: readonly Box[] | null, x: number, y: number) =>
  (!!keep && !keep.some((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)) || areas.some((a) => reach(a, x, y) <= 1);

export type Pixels = { data: Uint8ClampedArray; width: number; height: number };

/** Covers `area` (picture pixels) in place. The colour is the average of what was there. */
export function cover(p: Pixels, area: Box): void {
  const x0 = Math.max(0, Math.floor(area.x - area.w * RIM));
  const y0 = Math.max(0, Math.floor(area.y - area.h * RIM));
  const x1 = Math.min(p.width, Math.ceil(area.x + area.w * (1 + RIM)));
  const y1 = Math.min(p.height, Math.ceil(area.y + area.h * (1 + RIM)));
  const colour = [0, 0, 0];
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (reach(area, x + 0.5, y + 0.5) > 1) continue;
      const i = (y * p.width + x) * 4;
      for (let k = 0; k < 3; k++) colour[k]! += p.data[i + k]!;
      n++;
    }
  }
  if (!n) return;
  for (let k = 0; k < 3; k++) colour[k] = Math.round(colour[k]! / n);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const r = reach(area, x + 0.5, y + 0.5);
      if (r >= 1 + RIM) continue;
      const a = r <= 1 ? 1 : (1 + RIM - r) / RIM;
      const i = (y * p.width + x) * 4;
      for (let k = 0; k < 3; k++) p.data[i + k] = p.data[i + k]! + (colour[k]! - p.data[i + k]!) * a;
      p.data[i + 3] = 255;
    }
  }
}

/** Covers everything outside `keep` in place, in one colour: the average of it all. */
export function coverOutside(p: Pixels, keep: readonly Box[]): void {
  const spots: number[] = [];
  const colour = [0, 0, 0];
  for (let y = 0, i = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++, i += 4) {
      if (!covers([], keep, x + 0.5, y + 0.5)) continue;
      spots.push(i);
      for (let k = 0; k < 3; k++) colour[k]! += p.data[i + k]!;
    }
  }
  for (const i of spots) {
    for (let k = 0; k < 3; k++) p.data[i + k] = Math.round(colour[k]! / spots.length);
    p.data[i + 3] = 255;
  }
}
