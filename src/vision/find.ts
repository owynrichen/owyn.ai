// Where to cover: every face either detector finds, faces the camera tracked in the last second, and the head of anyone
// whose face wasn't clearly found. Missing a face is far worse than finding too much, so the scores are low; only where
// someone is clearly seen, in good light, does what looks a little like a face need more. Tuned and measured with tools/vision (docs/architecture/vision-spec.md, "Miss rate").
import { clampBox, grow, iou, joined, nms, tiles, type Box, type Found } from './boxes';
import type { Detectors, Mask, Scores } from './detectors';
import { contrastIn, greyOf, LIGHT_SIDE, noise, shades, type Pixels } from './light';

/** The lowest score each detector reports. */
export const SCORES: Scores = { blaze: 0.3, yunet: 0.4, faint: 0.1 };
/** Some passes need more, because their false finds hide clothes and held things without finding more faces. */
const BLAZE_WHOLE = 0.5;
const BLAZE_PARTS = 0.4;
const SIDEWAYS = 0.6;
/** A face this certain accounts for the person around it; anyone else gets their whole head covered. */
const CERTAIN = 0.7;
/** How much wider and taller than the found face the cover is. */
export const GROW = 0.4;
/** Extra height above that, as a share of the face: with a mask on, the found box sits low. */
export const GROW_UP = 0.2;
/** the same for a face that isn't clearly seen: it may sit lower still */
const GROW_UP_UNSURE = 0.35;
/** YuNet sees faces of about 10 to 300 px, so it looks at the picture in several sizes (long side, px). */
export const YUNET_SIDES = [320, 1280];
const EVEN_SIDE = 640;
const SIDEWAYS_SIDE = 480;
const PERSON = 0.5;
/** a person smaller than this share of the picture is left to the face detectors */
const MIN_PERSON = 0.01;
/** the top of a person this many times as tall as it is wide holds the head */
const HEAD_TALL = 1.25;
/** a face narrower than this share of the head it is in may be a false find, or one of several people */
const FACE_WIDE = 0.3;

/** A place this much like a face is covered too, when looked at up close with its brightness stretched. */
const FAINT = 0.25;
const FAINT_SIDE = 1280;
/** Closer still under a certain face, where someone shorter may stand in front. */
const NEAR = 0.2;
/** Covers that overlap this much of the smaller are joined, so nothing shows between two finds of one head. */
const JOIN = 0.1;
/** What is searched there: squares this many face widths wide, down to this many face heights below its top. */
const NEAR_WIDE = 3.2;
const NEAR_TALL = 6.2;
const NEAR_SIDE = 256;
/** and covered at least this many times as wide as the face above: someone in front is no smaller, but may be half found */
const NEAR_LEAST = 0.85;

/** Several close looks agree on a face when this many score it this high. */
const AGREE = 0.6;
const AGREE_TIMES = 3;
/** It is clearly seen when it also has this much contrast (of 255), and this many times the grain. In good light nearly all have over 30, whatever their skin; in bad light most don't. */
const LIT = 22;
const LIT_GRAIN = 8;
/** Then finds need more: anywhere, on the body of someone clearly seen (less for a clear find), and again on the same head. */
const FAINT_LIT = 0.35;
const ON_BODY = 0.6;
const ON_BODY_CLEAR = 0.5;
const SAME_HEAD = 0.5;
/** and a face over this share of the picture isn't seen by one or two looks only, unless it scores this high. */
const LARGE = 0.03;
const LARGE_ALONE = 0.65;
const LARGE_TIMES = 3;
/** how many face widths to each side the arms of someone several looks agree on reach; of anyone else, one */
const ARMS = 1.7;

/** One look at part of the picture, in plain data, so another worker can do it. `least`: how wide a find is taken to be at least. */
export type Job =
  | { kind: 'blaze' }
  | { kind: 'yunet'; side: number }
  | { kind: 'even'; by: 'blaze' | 'yunet' }
  | { kind: 'sideways'; clockwise: boolean }
  | { kind: 'faint'; part: Box }
  | { kind: 'near'; part: Box; least: number };
export type Search = (jobs: readonly Job[], first?: boolean) => Promise<Found[]>;

export type Area = Box & { by: 'face' | 'recent' | 'person' | 'faint' | 'shade' | 'tap' };

/** Copies part of a picture (all of it by default) onto a new canvas, `side` px on the long side at most. */
export function shrink(src: OffscreenCanvas, side: number, from: Box = { x: 0, y: 0, w: src.width, h: src.height }): OffscreenCanvas {
  const k = Math.min(1, side / Math.max(from.w, from.h));
  const c = new OffscreenCanvas(Math.max(1, Math.round(from.w * k)), Math.max(1, Math.round(from.h * k)));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, from.x, from.y, from.w, from.h, 0, 0, c.width, c.height);
  return c;
}

const place = <T extends Found>(b: T, k: number, at = { x: 0, y: 0 }): Found => ({ x: at.x + b.x * k, y: at.y + b.y * k, w: b.w * k, h: b.h * k, score: b.score });

/** BlazeFace's box stops at the eyebrows; this one reaches the hairline, as YuNet's does. */
const withForehead = (b: Found): Found => ({ ...b, y: b.y - b.h * 0.25, h: b.h * 1.25 });

/**
 * Evens out light in place: each spot is compared with its surroundings, so a face in shadow or against a window has
 * as much contrast as one in good light.
 */
export function evenLight(p: { data: Uint8ClampedArray; width: number; height: number }): void {
  const { data, width: w, height: h } = p;
  const r = Math.max(4, Math.round(Math.max(w, h) / 16));
  // running sums of brightness and its square, for the mean and spread of any box in constant time
  const W = w + 1;
  const sum = new Float64Array(W * (h + 1));
  const squares = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let [a, b] = [0, 0];
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = data[i]! * 0.3 + data[i + 1]! * 0.59 + data[i + 2]! * 0.11;
      a += v;
      b += v * v;
      sum[(y + 1) * W + x + 1] = sum[y * W + x + 1]! + a;
      squares[(y + 1) * W + x + 1] = squares[y * W + x + 1]! + b;
    }
  }
  const box = (s: Float64Array, x0: number, y0: number, x1: number, y1: number) => s[y1 * W + x1]! - s[y0 * W + x1]! - s[y1 * W + x0]! + s[y0 * W + x0]!;
  for (let y = 0; y < h; y++) {
    const [y0, y1] = [Math.max(0, y - r), Math.min(h, y + r + 1)];
    for (let x = 0; x < w; x++) {
      const [x0, x1] = [Math.max(0, x - r), Math.min(w, x + r + 1)];
      const n = (x1 - x0) * (y1 - y0);
      const mean = box(sum, x0, y0, x1, y1) / n;
      const spread = Math.sqrt(Math.max(0, box(squares, x0, y0, x1, y1) / n - mean * mean));
      const gain = 50 / Math.max(6, spread);
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = 120 + (data[i + k]! - mean) * gain;
    }
  }
}

/** Stretches the brightness of a picture over the whole range, in place. */
export function stretchLight(p: { data: Uint8ClampedArray }): void {
  const { data } = p;
  const counts = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) counts[Math.round(data[i]! * 0.3 + data[i + 1]! * 0.59 + data[i + 2]! * 0.11)]!++;
  const at = (share: number) => {
    let n = 0;
    return counts.findIndex((c) => (n += c) > (share * data.length) / 4);
  };
  const [low, high] = [at(0.01), at(0.99)];
  const gain = 255 / Math.max(4, high - low);
  for (let i = 0; i < data.length; i++) if (i % 4 !== 3) data[i] = (data[i]! - low) * gain;
}

function stretched(c: OffscreenCanvas): OffscreenCanvas {
  const g = c.getContext('2d')!;
  const p = g.getImageData(0, 0, c.width, c.height);
  stretchLight(p);
  g.putImageData(p, 0, 0);
  return c;
}

/** Where to look for anything a little like a face: everywhere. Seen from the side, from below or with a mask, far back, they score low. */
function faintJobs({ width, height }: OffscreenCanvas): Job[] {
  const k = Math.min(1, FAINT_SIDE / Math.max(width, height));
  const [w, h] = [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
  const short = Math.min(w, h);
  return [short / 2, short].flatMap((side) => tiles(w, h, side)).map((part): Job => ({ kind: 'faint', part }));
}

/** Where to look up close for someone shorter: under and beside each of these faces. */
function nearJobs(frame: OffscreenCanvas, faces: Found[]): Job[] {
  const jobs: Job[] = [];
  for (const f of nms(faces, 0.3)) {
    const side = NEAR_WIDE * f.w;
    for (let y = f.y + 0.95 * f.h; y < Math.min(frame.height, f.y + NEAR_TALL * f.h) - 0.4 * f.w; y += side * 0.45) {
      const part = clampBox({ x: f.x + f.w / 2 - side / 2, y, w: side, h: side }, frame.width, frame.height);
      if (part.w >= 8 && part.h >= 8) jobs.push({ kind: 'near', part, least: NEAR_LEAST * f.w });
    }
  }
  return jobs;
}

/** The picture turned a quarter, clockwise or not, and boxes found in it turned back. */
function quarterTurn(c: OffscreenCanvas, clockwise: boolean) {
  const r = new OffscreenCanvas(c.height, c.width);
  const g = r.getContext('2d', { willReadFrequently: true })!;
  g.setTransform(0, clockwise ? 1 : -1, clockwise ? -1 : 1, 0, clockwise ? c.height : 0, clockwise ? 0 : c.width);
  g.drawImage(c, 0, 0);
  const back = (b: Found): Found => ({ x: clockwise ? b.y : c.width - b.y - b.h, y: clockwise ? c.height - b.x - b.w : b.x, w: b.h, h: b.w, score: b.score });
  return { turned: r, back };
}

/** Every look for clear faces. */
const FACE_JOBS: Job[] = [
  { kind: 'blaze' },
  ...YUNET_SIDES.map((side): Job => ({ kind: 'yunet', side })),
  { kind: 'even', by: 'yunet' },
  { kind: 'even', by: 'blaze' },
  { kind: 'sideways', clockwise: true },
  { kind: 'sideways', clockwise: false },
];

/** Does the searches of one picture. Copies several of them need are made once. */
export function searcher(frame: OffscreenCanvas, d: Detectors): (job: Job) => Promise<Found[]> {
  const W = frame.width;
  // BlazeFace's input is 128 px: the whole picture for near faces, then overlapping parts of it for far ones
  const blaze = (src: OffscreenCanvas, part: Box, min: number) => {
    const c = shrink(src, 256, part);
    const k = W / src.width;
    return d.blaze(c).filter((b) => b.score >= min).map((b) => withForehead(place(b, (part.w / c.width) * k, { x: part.x * k, y: part.y * k })));
  };
  const whole = (c: OffscreenCanvas): Box => ({ x: 0, y: 0, w: c.width, h: c.height });
  const once = (make: () => OffscreenCanvas) => {
    let c: OffscreenCanvas | null = null;
    return () => (c ??= make());
  };
  const even = once(() => {
    const c = shrink(frame, EVEN_SIDE);
    const g = c.getContext('2d')!;
    const p = g.getImageData(0, 0, c.width, c.height);
    evenLight(p);
    g.putImageData(p, 0, 0);
    return c;
  });
  const bright = once(() => stretched(shrink(frame, FAINT_SIDE)));
  const small = once(() => shrink(frame, SIDEWAYS_SIDE));

  return async (job) => {
    if (job.kind === 'blaze') return blaze(frame, whole(frame), BLAZE_WHOLE);
    if (job.kind === 'yunet') {
      const c = shrink(frame, job.side);
      return (await d.yunet(c)).map((b) => place(b, W / c.width));
    }
    if (job.kind === 'even') {
      // with the light evened out, for shadow, backlight and dark rooms
      const c = even();
      if (job.by === 'yunet') return (await d.yunet(c)).map((b) => place(b, W / c.width));
      return [...blaze(c, whole(c), SCORES.blaze), ...tiles(c.width, c.height, Math.min(c.width, c.height) / 2).flatMap((t) => blaze(c, t, BLAZE_PARTS))];
    }
    if (job.kind === 'sideways') {
      // someone lying down, or a phone held sideways
      const { turned, back } = quarterTurn(small(), job.clockwise);
      return (await d.yunet(turned)).filter((b) => b.score >= SIDEWAYS).map((b) => place(back(b), W / small().width));
    }
    const { part } = job;
    if (job.kind === 'faint') {
      const c = bright();
      const q = shrink(c, 256, part);
      const { blaze: a, yunet } = await d.faint(q);
      const k = W / c.width;
      return [...a.map(withForehead), ...yunet].filter((b) => b.score >= FAINT).map((b) => place(b, (part.w / q.width) * k, { x: part.x * k, y: part.y * k }));
    }
    const k = NEAR_SIDE / Math.max(part.w, part.h);
    const c = new OffscreenCanvas(Math.max(1, Math.round(part.w * k)), Math.max(1, Math.round(part.h * k)));
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(frame, part.x, part.y, part.w, part.h, 0, 0, c.width, c.height);
    const { blaze: a, yunet } = await d.faint(stretched(c));
    return [...a.map(withForehead), ...yunet].filter((b) => b.score >= NEAR).map((b) => {
      const at = place(b, 1 / k, part);
      const w = Math.max(at.w, job.least);
      const h = Math.max(at.h, w * 1.25);
      return { x: at.x + (at.w - w) / 2, y: at.y + (at.h - h) / 2, w, h, score: b.score };
    });
  };
}

/**
 * Shares searches among several who each hold the picture. Answers come back in the order asked, whoever did which, so the
 * number of workers can't change what is found. `first`: before what is still waiting. One failure fails the search.
 */
export function pool(workers: ReadonlyArray<(job: Job) => Promise<Found[]>>): Search {
  type Task = { job: Job; done(f: Found[]): void; fail(e: unknown): void };
  const waiting: Task[] = [];
  const idle = [...workers];
  const next = () => {
    while (idle.length && waiting.length) {
      const [run, t] = [idle.shift()!, waiting.shift()!];
      void run(t.job).then(t.done, t.fail).then(() => {
        idle.push(run);
        next();
      });
    }
  };
  return async (jobs, first = false) => {
    const all = jobs.map((job) => new Promise<Found[]>((done, fail) => waiting.splice(first ? 0 : waiting.length, 0, { job, done, fail })));
    next();
    return (await Promise.all(all)).flat();
  };
}

export const findFaces = async (search: Search): Promise<Found[]> => nms(await search(FACE_JOBS), 0.7);

/** The value `share` of the way up the sorted list. */
const quantile = (list: number[], share: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(share * list.length))]!;

/**
 * The head at the top of one outline, hair included, given where each of its rows starts and ends: down to HEAD_TALL
 * times the usual width of the rows so far, so it works for someone filling the picture and for someone far back.
 */
function headOf(rows: Array<[number, number]>, top: number): Box {
  const widths: number[] = [];
  for (const [x0, x1] of rows) {
    widths.push(x1 - x0);
    if (widths.length >= 4 && widths.length >= HEAD_TALL * quantile(widths, 0.5)) break;
  }
  const head = rows.slice(0, widths.length);
  const x = quantile(head.map((r) => r[0]), 0.1);
  return { x, y: top, w: quantile(head.map((r) => r[1]), 0.9) - x, h: head.length };
}

/**
 * The heads of the people in the outline who aren't accounted for by `faces` (in mask cells). People whose outlines
 * touch are one shape: a face takes only its own body out of it, and what is left counts as someone else. A face that
 * several looks `agreed` on always does, however wide the shape.
 */
export function headsWithoutFaces(mask: Mask, faces: Box[], agreed: Box[] = []): Box[] {
  const { w, h } = mask;
  const on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) {
    if (Number.isNaN(mask.data[i]!)) throw new Error('people: bad output');
    on[i] = mask.data[i]! > PERSON ? 1 : 0;
  }
  const all = headsIn(on.slice(), w, h);
  const known = faces.filter((f) => {
    const [x, y] = [f.x + f.w / 2, f.y + f.h / 2];
    return all.some((b) => f.w >= FACE_WIDE * b.w && x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h);
  });
  known.push(...agreed);
  if (!known.length) return all;
  // a found face accounts for the body under and around it
  for (const f of known) {
    const reach = agreed.includes(f) ? ARMS : 1;
    const x0 = Math.max(0, Math.floor(f.x - f.w * reach));
    const x1 = Math.min(w, Math.ceil(f.x + f.w * (1 + reach)));
    for (let y = Math.max(0, Math.floor(f.y - f.h * 0.5)); y < h; y++) on.fill(0, y * w + x0, y * w + Math.max(x0, x1));
  }
  return headsIn(on, w, h);
}

/** The head of every shape in the outline. Clears `on`. */
function headsIn(on: Uint8Array, w: number, h: number): Box[] {
  const heads: Box[] = [];
  const stack: number[] = [];
  for (let s = 0; s < on.length; s++) {
    if (!on[s]) continue;
    const rows = Array.from({ length: h }, (): [number, number] => [w, 0]);
    let [n, y0, y1] = [0, h, 0];
    on[s] = 0;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      n++;
      const row = rows[y]!;
      row[0] = Math.min(row[0], x);
      row[1] = Math.max(row[1], x + 1);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < on.length && on[j]) {
          on[j] = 0;
          stack.push(j);
        }
      }
    }
    if (n < MIN_PERSON * w * h) continue;
    heads.push(headOf(rows.slice(y0, y1 + 1), y0));
  }
  return heads;
}

/** The small copy of a picture that light.ts looks at. */
export function lightOf(frame: OffscreenCanvas): ImageData {
  const c = shrink(frame, LIGHT_SIDE);
  return c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
}

export const findPeople = (frame: OffscreenCanvas, d: Detectors): Mask => d.people(shrink(frame, 256));

/** What was found in a picture, before deciding what to cover. All in picture pixels but the mask and `light`. */
export type Finds = { w: number; h: number; faces: Found[]; near: Found[]; faint: Found[]; recent: Box[]; mask: Mask; light: Pixels };

/** Everything the detectors see in a picture. `recent`: faces tracked in the last second. */
export async function lookFor(frame: OffscreenCanvas, d: Detectors, recent: Box[] = [], search = pool([searcher(frame, d)]), light: Pixels = lightOf(frame)): Promise<Finds> {
  const clear = findFaces(search);
  const faint = search(faintJobs(frame));
  for (const p of [clear, faint]) p.catch(() => {}); // reported where they are awaited, below
  const mask = findPeople(frame, d);
  const faces = await clear;
  const near = await search(nearJobs(frame, faces.filter((f) => f.score >= CERTAIN)), true);
  return { w: frame.width, h: frame.height, faces, near, faint: await faint, recent, mask, light };
}

const centre = (b: Box): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];
const holds = (b: Box, [x, y]: readonly [number, number]) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h;

/**
 * The faces that are well lit: enough contrast between eyes and cheeks, more than grain explains. That holds for dark and
 * light skin alike; brightness wouldn't.
 */
function clearlySeen({ w, light }: Finds, agreed: readonly Found[]): Found[] {
  const g = greyOf(light);
  const k = light.width / w;
  const least = Math.max(LIT, LIT_GRAIN * (noise(g) + 1));
  return agreed.filter((f) => {
    // without its edge: a face that is only a dark shape has a bright one
    const m = grow(f, -0.3);
    return contrastIn(g, { x: m.x * k, y: m.y * k, w: m.w * k, h: m.h * k }) >= least;
  });
}

/**
 * Everything to cover, already grown. Areas may reach past the edge: cut off there first, their round corners would show
 * part of a face at the edge.
 *
 * Someone clearly seen means the light is good. Then a real face scores well and is found by several looks, so what only
 * looks a little like one, most of all on that person's own body, stays visible. With nobody clearly seen, anything a
 * little like a face is covered. Pure, so scripts/tune-cover.ts can try it on finds it kept.
 */
export function areasOf(finds: Finds): Area[] {
  const { w: W, h: H, faces, near, faint, recent, mask, light } = finds;
  const [kx, ky] = [W / mask.w, H / mask.h];
  const k = W / light.width;
  const certain = faces.filter((f) => f.score >= CERTAIN);
  const agreed = nms(certain, 0.3).filter((f) => faint.filter((b) => b.score >= AGREE && iou(b, f) > 0.4).length >= AGREE_TIMES);
  const seen = clearlySeen(finds, agreed);
  const heads = seen.map((f) => ({ x: f.x - f.w * 0.3, y: f.y - f.h * 0.4, w: f.w * 1.6, h: f.h * 1.6 }));
  const bodies = seen.map((f) => ({ x: f.x - f.w * 1.3, y: f.y + f.h * 1.2, w: f.w * 3.6, h: f.h * 7 }));

  const all = [...faces, ...near, ...faint];
  const atEdge = (b: Box) => b.x < 2 || b.y < 2 || b.x + b.w > W - 2 || b.y + b.h > H - 2;
  const lonely = (b: Found) => b.w * b.h > LARGE * W * H && b.score < LARGE_ALONE && !atEdge(b) && all.filter((o) => o !== b && o.score >= 0.3 && iou(o, b) > 0.3).length < LARGE_TIMES;
  const worth = (b: Found, least: number) => {
    if (!seen.length) return true;
    if (seen.includes(b)) return true;
    if (lonely(b)) return false;
    const c = centre(b);
    if (heads.some((o) => holds(o, c))) return b.score >= SAME_HEAD;
    if (bodies.some((o) => holds(o, c))) return b.score >= (faces.includes(b) ? ON_BODY_CLEAR : ON_BODY);
    return b.score >= least;
  };
  const clear = faces.filter((f) => worth(f, 0));
  const weak = [...near.filter((b) => worth(b, 0)), ...faint.filter((b) => worth(b, FAINT_LIT))];

  const area = (by: Area['by'], by2: number) => (b: Box): Area => ({ ...grow(b, by2), by });
  const faceArea = (by: Area['by']) => (b: Found) => {
    const up = seen.includes(b) ? GROW_UP : GROW_UP_UNSURE;
    return area(by, GROW)({ ...b, y: b.y - b.h * up, h: b.h * (1 + up) });
  };
  const found = [...clear.map(faceArea('face')), ...weak.map(faceArea('faint'))];
  // a head clearly seen has no gap to close
  const loose = [...clear, ...weak].flatMap((b, i) => (heads.some((o) => holds(o, centre(b))) ? [] : [found[i]!]));
  const between = joined(loose, JOIN).map((b): Area => ({ ...b, by: 'faint' }));
  const small = (b: Box): Box => ({ x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k });
  // wide and flat boxes have round corners, so they reach a little further
  const dark = shades(light, seen.length > 0, [...heads, ...bodies].map(small)).map((b): Area => ({ x: (b.x - 3) * k, y: (b.y - 3) * k, w: (b.w + 6) * k, h: (b.h + 6) * k, by: 'shade' }));
  const inMask = (b: Box) => ({ x: b.x / kx, y: b.y / ky, w: b.w / kx, h: b.h / ky });
  const faceless = headsWithoutFaces(mask, [...certain, ...recent].map(inMask), agreed.map(inMask)).map((b) => ({ x: b.x * kx, y: b.y * ky, w: b.w * kx, h: b.h * ky }));
  return [...found, ...between, ...dark, ...recent.map(area('recent', GROW)), ...faceless.map(area('person', 0.15))].filter((a) => {
    const inside = clampBox(a, W, H);
    return inside.w > 0 && inside.h > 0;
  });
}

export const findAreas = async (...a: Parameters<typeof lookFor>): Promise<Area[]> => areasOf(await lookFor(...a));
