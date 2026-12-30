// Whether there is enough light to trust the detectors, and where there isn't (docs/architecture/vision-spec.md, "Too dark to
// check"). Finding one face, or a person's outline, says nothing about someone else in the picture, so both go by the light
// alone. How bright or how plain a picture is isn't used: dark skin or an empty wall isn't bad light.
import type { Box } from './boxes';

/** Both look at a copy this big (long side, px). A face someone could recognise is 10 px wide there. */
export const LIGHT_SIDE = 320;
/** The clearest spots of a picture (the best hundredth) have at least this much contrast, or everything in it is too faint. */
const CLEAR = 18;
/** and at least this many times the grain: brightening a dark picture brings both up. */
const GRAIN = 4;
const TILE = 8;
/** Spots with anything brighter don't count: the edge of a lamp or a window is clear in any light. */
const GLARE = 235;

/** A shape in front of something burnt out: how bright that is, and how much of the picture it takes for this to matter. */
const BURNT = 225;
const BURNT_SHARE = 0.01;
/** The shape itself: no brighter than this, that much darker than what is behind it, with less contrast than that inside. */
const SHADE = 200;
const DARKER = 50;
const PLAIN = 5;
/** Nearly black shapes count in front of anything that much brighter. */
const BLACK = 20;
/** How far from the bright part, how thin a line may be to be left out (a window's bars), and how far to go beyond the shape, px */
const NEAR = 24;
const THIN = 1;
/** Where someone is clearly seen, the light is good, and only a much darker, thicker shape may hide a face (share of what is behind it, px). */
const SHADE_LIT = 0.45;
const THIN_LIT = 3;
const BEYOND = 6;
const CELL = 8;

type Grey = { v: Float32Array; w: number; h: number };
export type Pixels = { data: Uint8ClampedArray; width: number; height: number };

export function greyOf({ data, width, height }: Pixels): Grey {
  const v = new Float32Array(width * height);
  for (let i = 0; i < v.length; i++) v[i] = data[i * 4]! * 0.3 + data[i * 4 + 1]! * 0.59 + data[i * 4 + 2]! * 0.11;
  return { v, w: width, h: height };
}

/** Contrast (standard deviation of brightness) in the clearest hundredth of the picture's spots without glare. */
export function clearest({ v, w, h }: Grey): number {
  const spreads: number[] = [];
  for (let y = 0; y + TILE <= h; y += TILE / 2) {
    for (let x = 0; x + TILE <= w; x += TILE / 2) {
      let [sum, squares, most] = [0, 0, 0];
      for (let j = y; j < y + TILE; j++) {
        for (let i = j * w + x; i < j * w + x + TILE; i++) {
          const b = v[i]!;
          sum += b;
          squares += b * b;
          if (b > most) most = b;
        }
      }
      if (most <= GLARE) spreads.push(Math.sqrt(Math.max(0, squares / TILE ** 2 - (sum / TILE ** 2) ** 2)));
    }
  }
  return spreads.sort((a, b) => a - b)[Math.floor(spreads.length * 0.99)] ?? 0;
}

/**
 * Contrast within a face, without what is burnt out: the edge of a window is clear in any light. None if most of it is
 * nearly black: then it is only a shape, and what contrast there is comes from behind it.
 */
export function contrastIn({ v, w, h }: Grey, b: Box): number {
  let [n, sum, squares, black] = [0, 0, 0, 0];
  for (let y = Math.max(0, Math.floor(b.y)); y < Math.min(h, b.y + b.h); y++) {
    for (let x = Math.max(0, Math.floor(b.x)); x < Math.min(w, b.x + b.w); x++) {
      const at = v[y * w + x]!;
      if (at > BURNT) continue;
      n++;
      sum += at;
      squares += at * at;
      if (at < BLACK) black++;
    }
  }
  return n && black <= n / 2 ? Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)) : 0;
}

/** Grain: how much single pixels differ from what their neighbours suggest, in the smoothest fifth of the picture. */
export function noise({ v, w, h }: Grey): number {
  const grain: number[] = [];
  for (let i = w; i < w * (h - 1); i += 5) {
    const x = i % w;
    if (!x || x === w - 1) continue;
    grain.push(Math.abs(4 * v[i]! - 2 * (v[i - 1]! + v[i + 1]! + v[i - w]! + v[i + w]!) + v[i - w - 1]! + v[i - w + 1]! + v[i + w - 1]! + v[i + w + 1]!));
  }
  return grain.sort((a, b) => a - b)[Math.floor(grain.length * 0.2)] ?? 0;
}

export function tooDark(small: Pixels): boolean {
  const g = greyOf(small);
  return !(clearest(g) >= Math.max(CLEAR, GRAIN * (noise(g) + 1)));
}

/** For each cell, the most (or with `least`, the least) of the cells up to `r` away in both directions. */
function around({ v, w, h }: Grey, r: number, least = false): Grey {
  const sign = least ? -1 : 1;
  const pass = (from: Float32Array, step: number, across: number, lines: number, next: number) => {
    const to = new Float32Array(from.length);
    // the cells of the window that may still be the most, the most first
    const queue = new Int32Array(across);
    for (let l = 0; l < lines; l++) {
      const at = (i: number) => sign * from[l * next + i * step]!;
      let [head, tail] = [0, 0];
      for (let j = 0; j < across + r; j++) {
        if (j < across) {
          while (tail > head && at(queue[tail - 1]!) <= at(j)) tail--;
          queue[tail++] = j;
        }
        const i = j - r;
        if (i < 0) continue;
        while (queue[head]! < i - r) head++;
        to[l * next + i * step] = sign * at(queue[head]!);
      }
    }
    return to;
  };
  return { v: pass(pass(v, 1, w, h, w), w, h, w, 1), w, h };
}

/** Mean of each cell and its neighbours, five by five. */
function mean({ v, w, h }: Grey): Float32Array {
  const rows = new Float64Array(v.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) for (let i = Math.max(0, x - 2); i <= Math.min(w - 1, x + 2); i++) rows[y * w + x]! += v[y * w + i]!;
  }
  const to = new Float32Array(v.length);
  for (let y = 0; y < h; y++) {
    const [y0, y1] = [Math.max(0, y - 2), Math.min(h - 1, y + 2)];
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let j = y0; j <= y1; j++) sum += rows[j * w + x]!;
      to[y * w + x] = sum / ((y1 - y0 + 1) * (Math.min(w - 1, x + 2) - Math.max(0, x - 2) + 1));
    }
  }
  return to;
}

/**
 * Dark shapes without detail in front of something burnt out, in pixels of the small copy: someone against a window may be
 * just that, and no detector finds a face in it. Whole rows of cells, so a shape is a few boxes. `lit`: someone is clearly
 * seen in this light; `except`: the heads and bodies of those who are.
 */
export function shades(small: Pixels, lit = false, except: readonly Box[] = []): Box[] {
  const g = greyOf(small);
  const { v, w, h } = g;
  if (v.reduce((n, b) => n + +(b > BURNT), 0) < BURNT_SHARE * v.length) return [];
  const m = mean(g);
  const squares = mean({ v: v.map((b) => b * b), w, h });
  const bright = around({ v: m, w, h }, NEAR).v;
  const shape = m.map((b, i) => +(b < SHADE && (!lit || b < SHADE_LIT * bright[i]!) && (bright[i]! > BURNT - 25 || b < BLACK) && bright[i]! - b > DARKER && Math.sqrt(Math.max(0, squares[i]! - b * b)) < PLAIN));
  for (const b of except) for (let y = Math.max(0, Math.floor(b.y)); y < Math.min(h, b.y + b.h); y++) shape.fill(0, y * w + Math.max(0, Math.floor(b.x)), y * w + Math.max(0, Math.min(w, Math.ceil(b.x + b.w))));
  const thin = lit ? THIN_LIT : THIN;
  const solid = around(around({ v: shape, w, h }, thin, true), thin + BEYOND).v;
  const boxes: Box[] = [];
  let above: Box[] = [];
  for (let y = 0; y < h; y += CELL) {
    const row: Box[] = [];
    let run: Box | null = null;
    for (let x = 0; x < w; x += CELL) {
      let any = false;
      for (let j = y; j < Math.min(h, y + CELL); j++) for (let i = x; i < Math.min(w, x + CELL); i++) any ||= solid[j * w + i]! > 0;
      if (!any) run = null;
      else if (run) run.w += CELL;
      else row.push((run = { x, y, w: CELL, h: CELL }));
    }
    above = row.map((r) => {
      const same = above.find((a) => a.x === r.x && a.w === r.w);
      if (!same) return boxes.push(r), r;
      same.h += CELL;
      return same;
    });
  }
  return boxes;
}
