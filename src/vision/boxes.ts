// Geometry for covering faces: areas in picture pixels. No DOM, no models.

export type Box = { x: number; y: number; w: number; h: number };
export type Found = Box & { score: number };

export const clampBox = (b: Box, W: number, H: number): Box => {
  const x = Math.max(0, b.x);
  const y = Math.max(0, b.y);
  return { x, y, w: Math.min(W, b.x + b.w) - x, h: Math.min(H, b.y + b.h) - y };
};

/** Grows a box about its centre: 0.4 makes it 40% wider and taller. */
export const grow = (b: Box, by: number): Box => ({ x: b.x - (b.w * by) / 2, y: b.y - (b.h * by) / 2, w: b.w * (1 + by), h: b.h * (1 + by) });

export function iou(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
}

/** Drops boxes that mostly repeat a better one. */
export function nms<T extends Found>(boxes: T[], overlap: number): T[] {
  const out: T[] = [];
  for (const b of [...boxes].sort((p, q) => q.score - p.score)) if (out.every((o) => iou(o, b) < overlap)) out.push(b);
  return out;
}

/**
 * One box round every two that overlap by at least `share` of the smaller and are much the same size, where that adds
 * something: two finds may be halves of one head, with a gap in between.
 */
export function joined(boxes: readonly Box[], share: number, ratio = 2.2): Box[] {
  const out: Box[] = [];
  const holds = (o: Box, b: Box) => {
    const w = Math.min(o.x + o.w, b.x + b.w) - Math.max(o.x, b.x);
    const h = Math.min(o.y + o.h, b.y + b.h) - Math.max(o.y, b.y);
    return w > 0 && h > 0 && w * h > 0.95 * b.w * b.h;
  };
  boxes.forEach((a, i) => {
    for (const b of boxes.slice(0, i)) {
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (w <= 0 || h <= 0 || w * h < share * Math.min(a.w * a.h, b.w * b.h) || Math.max(a.w, b.w) > ratio * Math.min(a.w, b.w)) continue;
      const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
      const both = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
      if (both.w * both.h > 1.25 * Math.max(a.w * a.h, b.w * b.h) && !out.some((o) => holds(o, both))) out.push(both);
    }
  });
  return out;
}

/** Overlapping squares over the picture, `side` px each, so small faces reach a detector with a small input. */
export function tiles(W: number, H: number, side: number, overlap = 0.25): Box[] {
  const s = Math.min(side, W, H);
  const starts = (len: number) => {
    const n = Math.max(1, Math.ceil((len - s * overlap) / (s * (1 - overlap))));
    return Array.from({ length: n }, (_, i) => (n === 1 ? (len - s) / 2 : ((len - s) * i) / (n - 1)));
  };
  return starts(H).flatMap((y) => starts(W).map((x) => ({ x, y, w: s, h: s })));
}
