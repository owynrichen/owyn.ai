/*
 * The adjustable look of hair and beard (owyn-9ah.87 / .80; docs/architecture/client.md § Hair): length, density and
 * colour as plain numbers, and the maths that turns them into per-hair values. No three.js here: the settings registry
 * reads its defaults from HAIR_LOOK, src/hair.ts applies them to strands, shells and cards while the page runs.
 *
 * Places on the head are given on the head unrolled around its vertical axis, in mm: `u` around the head from the
 * midline (+ = his left), `v` up from the eyes. tools/likeness/haircolor.py measures photos and videos in the same
 * coordinates, so its numbers go straight into the defaults and GREY_PATCHES.
 */

export interface HairLook {
  /** length factors: 1 = as the head was built (scalp cards; beard 8.5 mm at its fullest); hair past CARD_MAX grows long strands */
  hairLength: number;
  /** x hairLength by place on the scalp: the top, the sides, the back and nape */
  hairTop: number;
  hairSides: number;
  hairBack: number;
  beardLength: number;
  beardMoustache: number;
  beardChin: number;
  beardCheeks: number;
  beardNeck: number;
  /** share of the grown hairs that show; above 1 the hairs get thicker instead */
  beardDensity: number;
  /** mm the beard's upper edge on the cheeks sits below the painted one */
  beardCheekLine: number;
  /** mm the neck's hair is kept, back from the jawline (more = less trimmed) */
  beardNeckline: number;
  /** mm the moustache hangs further down than the head was built, toward the lip */
  moustacheReach: number;
  /** two small bare spots under the lower lip: their radius (mm; 0 = none), distance from the midline and height */
  beardPatchSize: number;
  beardPatchSpread: number;
  beardPatchHeight: number;
  /** pigment factor: more = darker */
  hairDark: number;
  beardDark: number;
  /** colour strength: 0 = ash (no hue), 1 = measured */
  hairWarm: number;
  beardWarm: number;
  /** tips lighter (+) or darker (-) than the roots */
  hairTips: number;
  beardTips: number;
  /** brightness differences from hair to hair (0 = none, 1 = as built) */
  hairVary: number;
  beardVary: number;
  /** how grey the middle of a grey patch is (0..1) and how light that grey is (1 = measured) */
  grey: number;
  greyTone: number;
  /** size of the patches (1 = measured) and how much neighbouring hairs differ inside one (0 = evenly grey) */
  greySize: number;
  greySpeckle: number;
  /** where: the chin pair's distance from the midline and height (mm), then the strength of each patch */
  greySpread: number;
  greyHeight: number;
  greyChin: number;
  greyMoustache: number;
  greyJaw: number;
  greySides: number;
  greyTemples: number;
  /** brows and lashes: length factor, share of the grown hairs that show (above 1: thicker), pigment factor */
  browLength: number;
  browDensity: number;
  browDark: number;
  /** curls (long hair only, src/longhair.ts): where they start and are complete (cm of strand length) */
  curlOnset: number;
  curlFull: number;
  /** mm across a coil and mm of length per turn */
  curlSize: number;
  curlPitch: number;
  /** how strongly hairs gather into locks, how much the curls lift off the head, stray waves, nape and sides vs top */
  curlClump: number;
  curlPoof: number;
  curlFrizz: number;
  curlNape: number;
  lashLength: number;
  lashDark: number;
}

/** Owyn's own slider values (2026-12-25); docs/art/likeness-tests.md § Hair colour has the measured starting point. */
export const HAIR_LOOK: Readonly<HairLook> = {
  hairLength: 2.5, hairTop: 1.3, hairSides: 0.65, hairBack: 0.6, beardLength: 0.65, beardMoustache: 0.65, beardChin: 1.2, beardCheeks: 0.9, beardNeck: 0.45,
  beardDensity: 0.45, beardCheekLine: 11, beardNeckline: 14, moustacheReach: 3, beardPatchSize: 9, beardPatchSpread: 13.5, beardPatchHeight: -81,
  hairDark: 2.35, beardDark: 0.75, hairWarm: 0.35, beardWarm: 0.9, hairTips: -0.2, beardTips: -0.25, hairVary: 1.35, beardVary: 1.45,
  grey: 0.15, greyTone: 0.3, greySize: 1.45, greySpeckle: 0.2, greySpread: 19, greyHeight: -96,
  greyChin: 0.85, greyMoustache: 0.35, greyJaw: 0.25, greySides: 0.25, greyTemples: 0.35,
  browLength: 0.85, browDensity: 1.2, browDark: 1.75, lashLength: 1.05, lashDark: 3.1,
  // tuned by Owyn by eye (not measured yet: owyn-9ah.43)
  curlOnset: 4, curlFull: 15, curlSize: 5, curlPitch: 34, curlClump: 0, curlPoof: 1.8, curlFrizz: 0.15, curlNape: 0,
};

export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const hash2 = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
/** Smooth value noise, 0..1, one feature per unit. */
export function noise2(x: number, y: number) {
  const i = Math.floor(x), j = Math.floor(y);
  const fx = smooth(0, 1, x - i), fy = smooth(0, 1, y - j);
  return mix(mix(hash2(i, j), hash2(i + 1, j), fx), mix(hash2(i, j + 1), hash2(i + 1, j + 1), fx), fy);
}

// ---- places ------------------------------------------------------------------------------------------------------

/** Longest length factor the hair cards reach; only hair longer than this grows long strands (src/longhair.ts). */
export const CARD_MAX = 3.5;
/** The length factor the cards were reviewed at: past it they also stand off the scalp. */
export const CARD_BUILT = 1.5;
const CROWN_Y = 0.03, CROWN_Z = -0.085; // m from between the eyes: the point the top is measured around
const TOP_FULL = (20 * Math.PI) / 180, TOP_NONE = (70 * Math.PI) / 180;
/**
 * How much of the top, the back and the sides a scalp place is (they add up to 1); metres from between the eyes.
 * The top fades out with the angle from straight up, toward the sides and the back of the crown, over ~7 cm of
 * scalp, so different lengths taper into each other.
 */
export function scalpRegion(x: number, y: number, z: number): { top: number; back: number; side: number } {
  const top = 1 - smooth(TOP_FULL, TOP_NONE, Math.atan2(Math.hypot(x, Math.max(CROWN_Z - z, 0)), y - CROWN_Y));
  const back = smooth(-0.07, -0.13, z) * (1 - top);
  return { top, back, side: 1 - top - back };
}
/** The hair-length factor at a place: hairLength, times what the top, sides and back add. */
export function hairLengthAt(L: HairLook, x: number, y: number, z: number): number {
  const r = scalpRegion(x, y, z);
  return L.hairLength * (r.top * L.hairTop + r.side * L.hairSides + r.back * L.hairBack);
}
export const longestHair = (L: HairLook) => L.hairLength * Math.max(L.hairTop, L.hairSides, L.hairBack);

/** Values per place: u, v (mm), under the jaw 0..1, mm below the cheeks' painted beard edge (NO_EDGE elsewhere), mm back
 * from the jawline toward the neck (0 on the face). */
export const PLACE = 5;
export const NO_EDGE = 99;
const RADIUS = 0.075; // m, of the unrolled head
const AXIS = 0.0577; // m from the eyeballs' centres back to the head's axis
const LIDS = 0.0026; // m from the eyeballs' centres down to the lid corners, where the measurements start

/** u, v (mm) of a point given in metres relative to the midpoint between the eyeballs. */
export function unroll(x: number, y: number, z: number): [number, number] {
  return [1000 * RADIUS * Math.atan2(x, z + AXIS), 1000 * (y + LIDS)];
}

/**
 * Places of all head vertices. `pos` and `nrm`: head-local, `unit` metres per local unit, `eye` the eyes' midpoint
 * (local), `beard` / `scalp` densities per vertex.
 */
export function placeVertices(pos: ArrayLike<number>, nrm: ArrayLike<number>, unit: number, eye: readonly number[], beard: ArrayLike<number>, scalp: ArrayLike<number>): Float32Array {
  const n = beard.length, out = new Float32Array(PLACE * n);
  // the painted upper edge of the beard per side, every 4 mm around the head, then smoothed: single vertices would
  // leave tufts standing above a lowered edge
  const BIN = 4, BINS = 30;
  // the jawline per side: how far forward the underside of the jaw begins
  const JAW_BIN = 10, JAW_BINS = 14;
  const jaw = [new Float32Array(JAW_BINS).fill(-1e9), new Float32Array(JAW_BINS).fill(-1e9)];
  const zMm = (i: number) => 1000 * (pos[3 * i + 2]! - eye[2]!) * unit;
  const top = [new Float32Array(BINS).fill(-200), new Float32Array(BINS).fill(-200)];
  for (let i = 0; i < n; i++) {
    const [u, v] = unroll((pos[3 * i]! - eye[0]!) * unit, (pos[3 * i + 1]! - eye[1]!) * unit, (pos[3 * i + 2]! - eye[2]!) * unit);
    const down = -nrm[3 * i + 1]! / (Math.hypot(nrm[3 * i]!, nrm[3 * i + 1]!, nrm[3 * i + 2]!) || 1);
    // under the jaw, or (the throat faces forward again) low enough to be neck anyway
    const under = Math.max(smooth(0.45, 0.75, down) * smooth(-85, -95, v), smooth(-112, -122, v));
    out.set([u, v, smooth(0.35, 0.7, down) * smooth(-80, -92, v), NO_EDGE, under], PLACE * i);
    const k = Math.floor(Math.abs(u) / JAW_BIN);
    if (down >= 0.7 && v < -85 && beard[i]! >= 0.25 && k < JAW_BINS) jaw[u < 0 ? 0 : 1]![k] = Math.max(jaw[u < 0 ? 0 : 1]![k]!, zMm(i));
    if (beard[i]! < 0.25 || scalp[i]! > 0) continue;
    const t = top[u < 0 ? 0 : 1]!;
    for (let b = Math.max(Math.ceil((Math.abs(u) - 5) / BIN), 0); b < BINS && b * BIN <= Math.abs(u) + 5; b++) t[b] = Math.max(t[b]!, Math.min(v, -42));
  }
  const edge = top.map((t) => t.map((_, b) => {
    let sum = 0, w = 0;
    for (let k = -3; k <= 3; k++) {
      const x = t[b + k];
      if (x === undefined || x <= -200) continue;
      sum += x * (4 - Math.abs(k));
      w += 4 - Math.abs(k);
    }
    return w ? sum / w : NO_EDGE;
  }));
  // smoothed over the neighbouring stretches of jaw, so one vertex can't notch it
  const line = jaw.map((t) => t.map((_, b) => {
    let sum = 0, w = 0;
    for (let k = -2; k <= 2; k++) {
      const x = t[b + k];
      if (x === undefined || x < -1e8) continue;
      sum += x * (3 - Math.abs(k));
      w += 3 - Math.abs(k);
    }
    return w ? sum / w : -1e9;
  }));
  for (let i = 0; i < n; i++) {
    const under = out[PLACE * i + 4]!, a = Math.abs(out[PLACE * i]!) / JAW_BIN - 0.5, b = Math.max(Math.floor(a), 0);
    const side = line[out[PLACE * i]! < 0 ? 0 : 1]!;
    const z0 = side[Math.min(b, JAW_BINS - 1)]!, z1 = side[Math.min(b + 1, JAW_BINS - 1)]!;
    const edge = z0 < -1e8 ? z1 : z1 < -1e8 ? z0 : mix(z0, z1, Math.min(Math.max(a - b, 0), 1));
    out[PLACE * i + 4] = edge < -1e8 ? 0 : under * Math.max(edge - zMm(i), 0);
  }
  for (let i = 0; i < n; i++) {
    const u = out[PLACE * i]!, a = Math.abs(u) / BIN, b = Math.floor(a);
    const e0 = edge[u < 0 ? 0 : 1]![b], e1 = edge[u < 0 ? 0 : 1]![b + 1];
    if (e0 === undefined || e1 === undefined || e0 === NO_EDGE || e1 === NO_EDGE) continue;
    out[PLACE * i + 3] = Math.min(mix(e0, e1, a - b) - out[PLACE * i + 1]!, NO_EDGE);
  }
  return out;
}

/** beardLength at which a grown beard is as full as it gets (the top voice step over the default) */
const FULL_AT = 1.8;
/** 0 at the reviewed length and below, 1 at its longest: a beard grown out is also fuller, not just longer. */
export const beardFullness = (L: HairLook) => smooth(HAIR_LOOK.beardLength, FULL_AT, L.beardLength);
/** how much a full beard adds: share of hairs shown, their thickness, the cheeks' length, the lift off the skin */
export const FULLER = { density: 0.9, width: 0.3, cheeks: 0.3, lift: 0.35 };

/** What a hair at this place gets: how much of the grown density stays (0..1+) and its length factor. */
export function beardAt(L: HairLook, u: number, v: number, neck: number, edge: number, moustache: boolean, back = 0): { density: number; length: number } {
  const full = beardFullness(L);
  const thick = L.beardDensity * (1 + FULLER.density * full);
  if (moustache) return { density: thick, length: L.beardLength * L.beardMoustache };
  const side = smooth(-46, -34, v);
  const chin = (1 - side) * (1 - neck) * (1 - smooth(28, 42, Math.abs(u)));
  const cheeks = 1 - side - chin - (1 - side) * neck;
  let length = chin * L.beardChin + (1 - side) * neck * L.beardNeck + (side + cheeks) * L.beardCheeks;
  // a wider outline: the cheeks come out further (not the sideburns, which would cover the ears)
  length *= 1 + FULLER.cheeks * full * cheeks;
  let density = thick;
  if (L.beardCheekLine > 0 && edge < NO_EDGE) {
    // thinning over 15-20 mm and shorter toward the edge, not a shaved line
    // the edge drops across the cheek and stays put at the moustache's corners and the sideburns
    const c = L.beardCheekLine * smooth(28, 50, Math.abs(u)) * (1 - smooth(76, 94, Math.abs(u)));
    const m = mix(1, smooth(c - 14, c + 5, edge) ** 1.5, cheeks * Math.min(c / 2, 1));
    density *= m;
    length *= mix(0.5, 1, m);
  }
  // the neck is trimmed toward the jaw, with an uneven edge
  if (back > 0) density *= 1 - smooth(L.beardNeckline - 4, L.beardNeckline + 4, back + 5 * (noise2(u / 9, v / 9) - 0.5));
  // the two spots under the lower lip where nothing grows
  if (L.beardPatchSize > 0) {
    const d = Math.hypot(Math.abs(u) - L.beardPatchSpread, v - L.beardPatchHeight) / L.beardPatchSize;
    density *= smooth(0.6, 1.2, d + 0.6 * (noise2(u / 2.5, v / 2.5) - 0.5));
  }
  return { density, length: L.beardLength * length };
}

// ---- grey --------------------------------------------------------------------------------------------------------

type Patch = { w: 'greyChin' | 'greyMoustache' | 'greyJaw' | 'greySides' | 'greyTemples'; u: number; v: number; ru: number; rv: number };
/** Where grey can grow, mirrored left and right (mm); the chin pair sits at greySpread / greyHeight. */
export const GREY_PATCHES: readonly Patch[] = [
  { w: 'greyChin', u: 0, v: 0, ru: 13, rv: 12 },
  { w: 'greyMoustache', u: 18, v: -55, ru: 14, rv: 8 },
  { w: 'greyJaw', u: 62, v: -88, ru: 22, rv: 13 },
  { w: 'greySides', u: 86, v: -20, ru: 12, rv: 22 },
  { w: 'greyTemples', u: 88, v: 20, ru: 18, rv: 20 },
];

/** Share of grey 0..1 at a place: a few smooth patches with uneven outlines, so neighbouring hairs agree. */
export function greyAt(L: HairLook, u: number, v: number): number {
  let m = 0;
  for (const p of GREY_PATCHES) {
    const w = L[p.w];
    if (w <= 0) continue;
    const pu = p.w === 'greyChin' ? L.greySpread : p.u, pv = p.w === 'greyChin' ? L.greyHeight : p.v;
    const s = Math.max(L.greySize, 0.05);
    const d = Math.hypot((Math.abs(u) - pu) / (p.ru * s), (v - pv) / (p.rv * s));
    if (d > 1.8) continue;
    // 8 mm noise bends the outline; the sides differ because u is signed
    const n = noise2(u / 8 + 31.7, v / 8 + 5.3);
    m = Math.max(m, w * (1 - smooth(0.35, 1.25, d + 0.7 * (n - 0.5))));
  }
  return Math.min(m * L.grey, 1);
}

/** The grey of one hair in a patch of grey `m`; `h` is that hair's own random number (0..1). */
export const greyHair = (L: HairLook, m: number, h: number) => Math.min(Math.max(m * (1 + L.greySpeckle * (2 * h - 1) * 1.5), 0), 1);
