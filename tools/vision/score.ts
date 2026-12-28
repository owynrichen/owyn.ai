// Scoring for the face-covering evaluation (scripts/check-cover.ts): which frames to try, when a face counts as
// missed, and miss rates with their uncertainty. Pure.
import type { Box } from '../../src/vision/boxes';
import { covers } from '../../src/vision/fill';

/** `skin`: outlines of the face's skin, where a set has them drawn by hand. */
export type Truth = { skin?: Array<Array<[number, number]>>; w: number; h: number; face: Box | null; /** eyes, nose, mouth corners */ points: number[]; score: number; agreed: boolean };
export const EFFECTS = ['none', 'dark', 'backlit', 'blur', 'mask', 'sunglasses', 'object'] as const;
export type Effect = (typeof EFFECTS)[number];
/** Made-up bad light: everything times `gain`, plus noise; `flare` 0..1 is a bright window at `at` (0..1), `haze` its glow over everything. */
export type Light = { gain: number; noise: number; flare: number; haze: number; at: [number, number] };
/**
 * `size`: face width in the 1280 px frame, or 0 for the picture as it was taken. `at`: where in the frame, -1..1. `turn`:
 * degrees. `room`: which background, 0..1.
 */
export type Case = { size: number; effect: Effect; turn: number; at: [number, number]; room: number; light?: Light; /** a second person: at the other side of the frame, or shorter and right in front */ second?: 'beside' | 'in front' };
export type Picture = { set: string; file: string; person: string; split: string; truth?: Truth; groups?: Record<string, string[]> } & Partial<Record<'mst' | 'pose' | 'light' | 'mask' | 'age' | 'sex' | 'region' | 'headwear' | 'hair' | 'glasses', string | number | boolean>>;

/** The sent picture is 512 px of a 1280 px frame. From 16 px across there, someone who knows you may recognise you. */
export const BIG_ENOUGH = 40;
export const bigEnough = (k: Case) => !k.size || k.size >= BIG_ENOUGH;
export const SIZES = [400, 200, 100, 64, 48, 40, 32, 24, 16];

/** A repeatable random source (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The cases for one picture: as taken, plain at every size, then each effect and turn at one near and one far size. */
export function casesFor(next: () => number): Case[] {
  const at = (): [number, number] => [next() * 2 - 1, next() * 2 - 1];
  const out: Case[] = [0, ...SIZES].map((size) => ({ size, effect: 'none', turn: 0, at: at(), room: next() }));
  for (const size of [200, 64]) {
    for (const effect of EFFECTS.slice(1)) out.push({ size, effect, turn: 0, at: at(), room: next() });
    for (const turn of [30, 60, 90]) out.push({ size, effect: 'none', turn: next() < 0.5 ? turn : -turn, at: at(), room: next() });
  }
  return out;
}

/** Bad light from slight to near dark, dimmed and backlit, `n` of each: for the too-dark check. With a `second` person, both are far enough back to fit. */
export function lightCases(next: () => number, n: number, second?: Case['second']): Case[] {
  const between = (a: number, b: number) => a + (b - a) * next();
  return Array.from({ length: 2 * n }, (_, i): Case => {
    const effect = i % 2 ? 'backlit' : 'dark';
    const light: Light = effect === 'dark'
      ? { gain: 0.04 * 12 ** next(), noise: between(2, 10), flare: 0, haze: 0, at: [0, 0] }
      : { gain: 0.08 * 7 ** next(), noise: between(2, 6), flare: between(0.5, 1), haze: between(0.05, 0.35), at: [next(), between(0, 0.5)] };
    if (second) return { size: Math.round(56 * 2.2 ** next()), effect, turn: 0, at: [between(-1, 1), between(-1, 1)], room: next(), light, second };
    return { size: [0, 0, 200, 64][Math.floor(next() * 4)]!, effect, turn: 0, at: [between(-1, 1), between(-1, 1)], room: next(), light };
  });
}

const within = (b: Box | null, x: number, y: number) => !!b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

const inOutline = (outline: ReadonlyArray<[number, number]>, x: number, y: number) => {
  let inside = false;
  for (let i = 0; i < outline.length; i++) {
    const [ax, ay] = outline[i]!;
    const [bx, by] = outline.at(i - 1)!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
};

/** Share of a face that solid cover hides. What is `behind` something held up doesn't show anyway, so it isn't counted. */
export function hidden(face: Box, areas: readonly Box[], behind: Box | null = null, skin?: Truth['skin'], keep: readonly Box[] | null = null): number {
  let [n, all] = [0, 0];
  for (let i = 0; i < 400; i++) {
    const x = face.x + (((i % 20) + 0.5) / 20) * face.w;
    const y = face.y + ((Math.floor(i / 20) + 0.5) / 20) * face.h;
    if (within(behind, x, y) || (skin && !skin.some((o) => inOutline(o, x, y)))) continue;
    all++;
    if (covers(areas, keep, x, y)) n++;
  }
  return all ? n / all : 1;
}

/** Missed: an eye, the nose or a mouth corner shows, or more than a fifth of the face does. */
export function missed(face: Box, points: readonly number[], areas: readonly Box[], behind: Box | null = null, skin?: Truth['skin'], keep: readonly Box[] | null = null): boolean {
  for (let i = 0; i < points.length; i += 2) {
    const [x, y] = [points[i]!, points[i + 1]!];
    if (!within(behind, x, y) && !covers(areas, keep, x, y)) return true;
  }
  return hidden(face, areas, behind, skin, keep) < 0.8;
}

/** 95% Wilson interval for `k` of `n`. */
export function interval(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96;
  const p = k / n;
  const mid = p + (z * z) / (2 * n);
  const half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const d = 1 + (z * z) / n;
  return [Math.max(0, (mid - half) / d), Math.min(1, (mid + half) / d)];
}

/** `poor`: too little contrast to trust an empty result (refused, all of them, before owyn-5v7.40). `taken`: not refused. `partly`: only clothes shown. `missed`: of those taken. */
export type Row = { group: string; n: number; people: number; poor: number; taken: number; partly: number; missed: number };
export type Scored = { missed: boolean; refused: boolean; partly: boolean; poor: boolean; person: string };
/** Miss rate per value of `by` (several: counts for each), in order of value. */
export function rates<T extends Scored>(results: readonly T[], by: (r: T) => string | readonly string[] | null): Row[] {
  const rows = new Map<string, Row & { who: Set<string> }>();
  for (const r of results) {
    for (const group of [by(r) ?? []].flat()) {
      let row = rows.get(group);
      if (!row) rows.set(group, (row = { group, n: 0, people: 0, poor: 0, taken: 0, partly: 0, missed: 0, who: new Set() }));
      row.n++;
      row.poor += +r.poor;
      row.taken += +!r.refused;
      row.partly += +r.partly;
      row.missed += +(r.missed && !r.refused);
      row.who.add(r.person);
    }
  }
  return [...rows.values()].map(({ who, ...r }) => ({ ...r, people: who.size })).sort((a, b) => a.group.localeCompare(b.group, 'en', { numeric: true }));
}

/** Release threshold: the most that may be missed of the faces big enough to recognise. */
export const LIMIT = 0.01;
/** Groups clearly over the limit: even the low end of their interval is above it. */
export const clearlyOver = (rows: readonly Row[], limit = LIMIT) => rows.filter((r) => r.taken && interval(r.missed, r.taken)[0] > limit);

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const rate = (k: number, n: number) => (n ? `${pct(k / n)} (${interval(k, n).map(pct).join(' to ')})` : 'none');
export function table(title: string, rows: readonly Row[]): string {
  return [`| ${title} | People | Frames | Poor light | Refused (95%) | Only clothes shown | Missed | Rate (95%) |`, '| --- | --- | --- | --- | --- | --- | --- | --- |', ...rows.map((r) => `| ${r.group} | ${r.people} | ${r.n} | ${rate(r.poor, r.n)} | ${rate(r.n - r.taken, r.n)} | ${rate(r.partly, r.n)} | ${r.missed} of ${r.taken} | ${rate(r.missed, r.taken)} |`)].join('\n');
}
