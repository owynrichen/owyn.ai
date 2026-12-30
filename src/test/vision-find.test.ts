import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clampBox, grow, iou, joined, nms, tiles, type Found } from '../vision/boxes';
import type { Detectors, Mask } from '../vision/detectors';
import { cover, reach, RIM } from '../vision/fill';
import { areasOf, evenLight, findAreas, findFaces, headsWithoutFaces, pool, searcher, type Finds, type Job } from '../vision/find';
import { contrastIn, greyOf, shades, tooDark } from '../vision/light';
import { bareJpeg } from '../vision/jpeg';
import { yunetFaces, yunetInput } from '../vision/yunet';
import { FakeCanvas, jpegOf, picture } from './fake-canvas';

beforeEach(() => vi.stubGlobal('OffscreenCanvas', FakeCanvas));

const maskOf = (w: number, h: number, ...people: Array<[number, number, number, number]>): Mask => {
  const data = new Float32Array(w * h);
  for (const [x, y, pw, ph] of people) for (let r = y; r < y + ph; r++) data.fill(0.9, r * w + x, r * w + x + pw);
  return { data, w, h };
};
const inside = (areas: Array<{ x: number; y: number; w: number; h: number }>, x: number, y: number) => areas.some((a) => reach(a, x, y) <= 1);

describe('boxes', () => {
  it('grows, clamps, compares and drops repeats', () => {
    expect(grow({ x: 10, y: 10, w: 10, h: 20 }, 0.4)).toEqual({ x: 8, y: 6, w: 14, h: 28 });
    expect(clampBox({ x: -5, y: 5, w: 20, h: 100 }, 12, 50)).toEqual({ x: 0, y: 5, w: 12, h: 45 });
    expect(iou({ x: 0, y: 0, w: 2, h: 2 }, { x: 5, y: 0, w: 2, h: 2 })).toBe(0);
    expect(iou({ x: 0, y: 0, w: 2, h: 2 }, { x: 0, y: 0, w: 2, h: 1 })).toBe(0.5);
    const b = { x: 0, y: 0, w: 10, h: 10 };
    expect(nms([{ ...b, score: 0.5 }, { ...b, x: 1, score: 0.9 }, { ...b, x: 50, score: 0.4 }], 0.5).map((f) => f.score)).toEqual([0.9, 0.4]);
  });

  it('joins two halves of one head, but not neighbours, sizes apart or repeats', () => {
    const a = { x: 0, y: 0, w: 100, h: 100 };
    expect(joined([a, { x: 60, y: 50, w: 90, h: 100 }], 0.1)).toEqual([{ x: 0, y: 0, w: 150, h: 150 }]);
    expect(joined([a, { x: 95, y: 0, w: 100, h: 100 }], 0.1)).toEqual([]);
    expect(joined([a, { x: 50, y: 0, w: 300, h: 300 }], 0.1)).toEqual([]);
    expect(joined([a, { x: 2, y: 2, w: 100, h: 100 }], 0.1)).toEqual([]);
  });

  it('tiles cover the whole picture and overlap', () => {
    for (const [W, H, side] of [[1280, 720, 360], [720, 1280, 360], [640, 480, 240], [100, 100, 400]] as const) {
      const t = tiles(W, H, side);
      expect(Math.min(...t.map((b) => b.x))).toBe(0);
      expect(Math.max(...t.map((b) => b.x + b.w))).toBeCloseTo(W);
      expect(Math.max(...t.map((b) => b.y + b.h))).toBeCloseTo(H);
      const xs = [...new Set(t.map((b) => b.x))];
      for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeLessThanOrEqual(t[0]!.w * 0.75 + 1e-6);
    }
    expect(tiles(1000, 200, 200).every((b) => b.w === 200)).toBe(true);
  });
});

describe('yunet', () => {
  it('turns RGBA into padded planar BGR', () => {
    const r = yunetInput(new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]), 2, 1);
    expect([r.W, r.H]).toEqual([32, 32]);
    expect([r.data[0], r.data[1], r.data[2], r.data[1024], r.data[2048]]).toEqual([3, 6, 0, 2, 1]);
  });

  const outputs = (cls = 0.9) => {
    const out: Record<string, { data: Float32Array }> = {};
    for (const s of [8, 16, 32]) {
      const n = (64 / s) ** 2;
      for (const [k, d] of [['cls', 1], ['obj', 1], ['bbox', 4], ['kps', 10]] as const) out[`${k}_${s}`] = { data: new Float32Array(n * d) };
    }
    out.cls_16!.data[5] = cls;
    out.obj_16!.data[5] = 0.9;
    out.bbox_16!.data.set([0.5, 0.5, Math.log(2), Math.log(3)], 20);
    return out;
  };

  it('decodes a face at its grid cell', () => {
    const [f, ...rest] = yunetFaces(outputs(), 64, 0.5);
    expect(rest).toEqual([]);
    expect([f!.x, f!.y, f!.w, f!.h].map((v) => Math.round(v) + 0)).toEqual([8, 0, 32, 48]);
    expect(f!.score).toBeCloseTo(0.9);
    expect(f!.points.slice(0, 2)).toEqual([16, 16]);
    expect(yunetFaces(outputs(0.1), 64, 0.5)).toEqual([]);
  });

  it('treats broken numbers as an error, not as an empty room', () => {
    expect(() => yunetFaces(outputs(NaN), 64, 0.5)).toThrow('bad output');
  });
});

describe('cover', () => {
  it('leaves one flat colour inside the area, nothing of the original, and does not touch the rest', () => {
    const p = picture(200, 200, { x: 60, y: 60, w: 80, h: 80 });
    const before = p.data.slice();
    const area = { x: 50, y: 50, w: 100, h: 100 };
    cover(p, area);
    const colours = new Set<string>();
    for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) {
      const i = (y * 200 + x) * 4;
      const r = reach(area, x + 0.5, y + 0.5);
      if (r <= 1) colours.add(p.data.slice(i, i + 3).join());
      else if (r >= 1 + RIM) expect(p.data.slice(i, i + 4)).toEqual(before.slice(i, i + 4));
    }
    expect(colours.size).toBe(1);
  });

  it('two different faces with the same average give the same result: nothing can be recovered', () => {
    const paint = (flip: boolean) => {
      const p = picture(100, 100);
      for (let y = 30; y < 70; y++) for (let x = 30; x < 70; x++) p.data.fill((x + y + +flip) % 2 ? 200 : 50, (y * 100 + x) * 4, (y * 100 + x) * 4 + 3);
      cover(p, { x: 20, y: 20, w: 60, h: 60 });
      return p.data;
    };
    expect(paint(true)).toEqual(paint(false));
  });

  it('copes with areas at and past the edge', () => {
    const p = picture(50, 50);
    cover(p, { x: -20, y: -20, w: 30, h: 30 });
    const before = p.data.slice();
    cover(p, { x: 90, y: 90, w: 10, h: 10 });
    expect(p.data).toEqual(before);
    // its middle is outside: what is inside is covered all the same, in the colour of just that part
    const q = picture(50, 50, { x: 40, y: 0, w: 10, h: 50 });
    const part = q.data.filter((_, i) => i % 4 === 0 && reach({ x: 40, y: -10, w: 60, h: 70 }, ((i / 4) % 50) + 0.5, Math.floor(i / 200) + 0.5) <= 1);
    cover(q, { x: 40, y: -10, w: 60, h: 70 });
    expect(q.data[(25 * 50 + 49) * 4]).toBe(Math.round(part.reduce((n, v) => n + v, 0) / part.length));
    for (let y = 5; y < 45; y++) for (let x = 42; x < 50; x++) expect(q.data[(y * 50 + x) * 4 + 1]).toBe(q.data[(25 * 50 + 49) * 4 + 1]);
  });
});

const none = (): Detectors => ({ blaze: () => [], yunet: async () => [], faint: async () => ({ blaze: [], yunet: [] }), people: (c) => maskOf(c.width, c.height), close() {} });
const frame = () => new FakeCanvas(1280, 720) as unknown as OffscreenCanvas;

describe('people without a face', () => {
  it('covers the head of someone whose face was not found, and nobody twice', () => {
    const m = maskOf(100, 60, [10, 10, 20, 50], [60, 5, 30, 55]);
    expect(headsWithoutFaces(m, [])).toEqual([{ x: 60, y: 5, w: 30, h: 38 }, { x: 10, y: 10, w: 20, h: 25 }]);
    expect(headsWithoutFaces(m, [{ x: 16, y: 12, w: 8, h: 10 }]).map((b) => b.x)).toEqual([60]);
    expect(headsWithoutFaces(m, [{ x: 16, y: 12, w: 8, h: 10 }, { x: 69, y: 7, w: 12, h: 12 }])).toEqual([]);
  });

  it('takes in the whole head of someone with shoulders, and not much below', () => {
    const [head, ...rest] = headsWithoutFaces(maskOf(100, 80, [40, 10, 20, 24], [20, 34, 60, 46]), []);
    expect(rest).toEqual([]);
    expect(head).toMatchObject({ x: 40, y: 10, w: 20, h: 25 });
  });

  it('covers the whole head as well unless the face is a certain one', async () => {
    const seen = (score: number) => findAreas(frame(), { ...none(), people: (c) => maskOf(c.width, c.height, [100, 20, 60, 124]), yunet: async (c) => (c.width === 320 ? [{ x: 145, y: 45, w: 30, h: 40, score, points: [] }] : []) });
    expect((await seen(0.9)).map((a) => a.by)).toEqual(['face']);
    const unsure = await seen(0.5);
    expect(unsure.map((a) => a.by).sort()).toEqual(['face', 'person']);
    expect(inside(unsure, 105 * 5, 60 * 5)).toBe(true);
  });

  it('separates two people whose outlines touch', () => {
    const heads = headsWithoutFaces(maskOf(100, 60, [10, 10, 80, 50]), [{ x: 25, y: 12, w: 10, h: 12 }]);
    expect(heads.some((b) => b.x <= 60 && b.x + b.w >= 80)).toBe(true);
  });

  it('ignores specks and fails on a broken mask', () => {
    expect(headsWithoutFaces(maskOf(100, 100, [5, 5, 3, 3]), [])).toEqual([]);
    const bad = maskOf(10, 10);
    bad.data[4] = NaN;
    expect(() => headsWithoutFaces(bad, [])).toThrow('bad output');
  });
});

describe('finding areas', () => {
  it('either detector alone is enough, and the cover is bigger than the face', async () => {
    const blaze = await findAreas(frame(), { ...none(), blaze: (c) => (c.width > c.height ? [{ x: 100, y: 50, w: 40, h: 40, score: 0.8 }] : []) });
    // 256 px wide canvas of a 1280 px frame: five times larger
    expect(inside(blaze, 600, 350)).toBe(true);
    expect(inside(blaze, 600, 205)).toBe(true); // the forehead BlazeFace leaves out
    const yunet = await findAreas(frame(), { ...none(), yunet: async (c) => (c.width === 320 ? [{ x: 100, y: 50, w: 20, h: 30, score: 0.8, points: [] }] : []) });
    expect(yunet).toHaveLength(1);
    expect(yunet[0]).toMatchObject({ by: 'face', w: 20 * 4 * 1.4 });
  });

  it('small faces in a part of the picture land in the right place', async () => {
    const seen: number[] = [];
    const d = { ...none(), blaze: (c: OffscreenCanvas) => (seen.push(c.width), c.width === c.height ? [{ x: 0, y: 0, w: c.width, h: c.width, score: 0.9 }] : []) };
    const found = await findFaces(pool([searcher(frame(), d)]));
    expect(seen.length).toBeGreaterThan(8);
    expect(Math.max(...found.map((f) => f.x + f.w))).toBeCloseTo(1280);
    expect(Math.max(...found.map((f) => f.y + f.h))).toBeCloseTo(720);
  });

  it('finds a face lying on its side, either way round, in the right place', async () => {
    // a mark in the frame; the "detector" only reports a mark in turned pictures, where it really is
    for (const [x, y] of [[200, 100], [1000, 500]] as const) {
      const c = frame();
      (c as unknown as FakeCanvas).data.set(picture(1280, 720, { x, y, w: 80, h: 40 }).data);
      const seen = async (t: OffscreenCanvas) => {
        const { data, width, height } = t as unknown as FakeCanvas;
        if (width > height) return [];
        const at: Array<[number, number]> = [];
        for (let i = 0; i < width * height; i++) if (data[i * 4] === 250) at.push([i % width, Math.floor(i / width)]);
        const [x0, y0] = [Math.min(...at.map((p) => p[0])), Math.min(...at.map((p) => p[1]))];
        return [{ x: x0, y: y0, w: Math.max(...at.map((p) => p[0])) - x0 + 1, h: Math.max(...at.map((p) => p[1])) - y0 + 1, score: 0.9, points: [] }];
      };
      const [found, ...rest] = await findFaces(pool([searcher(c, { ...none(), yunet: seen })]));
      expect(rest).toEqual([]);
      expect(iou(found!, { x, y, w: 80, h: 40 })).toBeGreaterThan(0.8);
    }
  });

  it('covers faces the camera just tracked, and people without a face', async () => {
    const d = { ...none(), people: (c: OffscreenCanvas) => maskOf(c.width, c.height, [150, 20, 60, 124]) };
    const areas = await findAreas(frame(), d, [{ x: 100, y: 100, w: 50, h: 50 }]);
    expect(areas.map((a) => a.by).sort()).toEqual(['person', 'recent']);
    expect(inside(areas, 125, 125)).toBe(true);
    expect(inside(areas, 180 * 5, 40 * 5)).toBe(true);
  });

  const certain = async (c: OffscreenCanvas) => (c.width === 320 ? [{ x: 145, y: 30, w: 30, h: 40, score: 0.9, points: [] }] : []);
  it('covers anything a little like a face, and looks closer under a certain one', async () => {
    const middle = (score: number) => vi.fn(async (c: OffscreenCanvas) => ({ blaze: [{ x: c.width / 2 - 5, y: c.height / 2 - 5, w: 10, h: 10, score }], yunet: [] }));
    const anywhere = middle(0.26);
    const all = await findAreas(frame(), { ...none(), faint: anywhere });
    expect(all.map((a) => a.by)).toEqual(anywhere.mock.calls.map(() => 'faint'));
    expect(all.length).toBeGreaterThan(5);
    // lower scores count only under the certain face, and are covered about as wide as it: 120 px here
    const under = (await findAreas(frame(), { ...none(), yunet: certain, faint: middle(0.22) })).filter((a) => a.by === 'faint');
    expect(under.length).toBeGreaterThan(2);
    expect(under.every((a) => a.w > 120 && a.x < 640 && a.x + a.w > 640 && a.y + a.h > 280)).toBe(true);
    const unsure = async (c: OffscreenCanvas) => (await certain(c)).map((f) => ({ ...f, score: 0.5 }));
    expect((await findAreas(frame(), { ...none(), yunet: unsure, faint: middle(0.22) })).map((a) => a.by)).toEqual(['face']);
  });

  it('covers a second person who only looks a little like a face, however sure it is of the first', async () => {
    // beside the first: 100 px wide at (1000, 200), found only in the tiles that hold it whole
    const other = { x: 1000, y: 200, w: 100, h: 120 };
    let job: Job;
    const faint = async () => {
      if (job.kind !== 'faint') return { blaze: [], yunet: [] };
      const { part } = job;
      const k = 256 / part.w;
      const b = { x: (other.x - part.x) * k, y: (other.y - part.y) * k, w: other.w * k, h: other.h * k, score: 0.26 };
      return { blaze: [], yunet: b.x >= 0 && b.y >= 0 && b.x + b.w <= 256 && b.y + b.h <= 256 ? [b] : [] };
    };
    const d = { ...none(), yunet: certain, faint };
    const look = searcher(frame(), d);
    const areas = await findAreas(frame(), d, [], pool([(j) => look((job = j))]));
    expect(areas.map((a) => a.by)).toContain('faint');
    for (const [x, y] of [[1000, 200], [1100, 200], [1050, 260], [1000, 320], [1100, 320]] as const) expect(inside(areas, x, y)).toBe(true);
    expect(inside(areas, 640, 200)).toBe(true);
  });

  it('covers a face cut off by the edge right up to the corners', async () => {
    const areas = await findAreas(frame(), { ...none(), yunet: async (c) => (c.width === 320 ? [{ x: 290, y: 150, w: 30, h: 40, score: 0.6, points: [] }] : []) });
    expect(inside(areas, 1279, 719)).toBe(true);
    expect(inside(areas, 1165, 719)).toBe(true);
  });

  it('finds nothing in an empty room', async () => expect(await findAreas(frame(), none())).toEqual([]));
});

describe('covering less where someone is clearly seen', () => {
  const face = { x: 600, y: 100, w: 100, h: 120 };
  const at = (x: number, y: number, w: number, score: number): Found => ({ x, y, w, h: w * 1.2, score });
  /** one certain face in a 1280x720 picture that three close looks agree on, its small copy striped by `contrast` */
  const finds = (contrast: number, more: Partial<Finds> = {}): Finds => {
    const light = picture(320, 180);
    for (let i = 0; i < 320 * 180; i++) light.data.fill((i >> 2) % 2 ? 100 + contrast : 100, i * 4, i * 4 + 3);
    return { w: 1280, h: 720, faces: [{ ...face, score: 0.9 }, ...(more.faces ?? [])], near: more.near ?? [], faint: [...[0, 2, 4].map((d) => ({ ...face, x: face.x + d, score: 0.8 })), ...(more.faint ?? [])], recent: [], mask: more.mask ?? maskOf(256, 144), light };
  };
  const covers = (f: Finds, x: number, y: number) => inside(areasOf(f), x, y);

  it('leaves their body visible, unless something there really looks like a face', () => {
    const onBody = (score: number) => ({ near: [at(610, 350, 80, score)] });
    expect(covers(finds(60, onBody(0.4)), 650, 400)).toBe(false);
    expect(covers(finds(60, onBody(0.65)), 650, 400)).toBe(true);
    expect(covers(finds(60, { near: [at(610, 350, 80, 0.55)] }), 650, 400)).toBe(false);
    expect(covers(finds(60, { faces: [at(610, 350, 80, 0.55)] }), 650, 400)).toBe(true);
    expect(covers(finds(60, onBody(0.4)), 650, 160)).toBe(true);
    // in poor light, anything a little like a face is covered
    expect(covers(finds(10, onBody(0.25)), 650, 400)).toBe(true);
  });

  it('elsewhere a faint find needs a little more', () => {
    for (const [score, contrast, covered] of [[0.3, 60, false], [0.4, 60, true], [0.3, 10, true]] as const) expect(covers(finds(contrast, { faint: [at(200, 300, 60, score)] }), 230, 336)).toBe(covered);
  });

  it('takes a large find seen by one look for a mistake, but not a sure one, one at the edge or one several looks see', () => {
    const large = at(100, 200, 220, 0.5);
    expect(covers(finds(60, { faces: [large] }), 210, 330)).toBe(false);
    expect(covers(finds(60, { faces: [{ ...large, score: 0.68 }] }), 210, 330)).toBe(true);
    expect(covers(finds(60, { faces: [{ ...large, x: 0 }] }), 110, 330)).toBe(true);
    expect(covers(finds(60, { faces: [large], faint: [1, 2, 3].map((d) => ({ ...large, x: 100 + d, score: 0.4 })) }), 210, 330)).toBe(true);
    expect(covers(finds(10, { faces: [large] }), 210, 330)).toBe(true);
  });

  it('never leaves out a find that is nearly certain', () => {
    for (const [x, y, w] of [[620, 330, 70], [150, 300, 220], [610, 110, 90], [1000, 500, 30]] as const) expect(covers(finds(60, { faces: [at(x, y, w, 0.69)] }), x + w / 2, y + w * 0.6)).toBe(true);
  });

  it('counts the arms as theirs, in a group too, and still covers the head of someone without a face', () => {
    // the certain face is a small part of one wide shape: everyone's outlines touch
    const mask = maskOf(256, 144, [90, 15, 110, 129]);
    expect(covers(finds(60, { mask }), 500, 300)).toBe(false);
    const other = maskOf(256, 144, [110, 15, 45, 129], [10, 40, 40, 104]);
    expect(covers(finds(60, { mask: other }), 150, 260)).toBe(true);
  });

  it('measures contrast inside a part of the picture only', () => {
    const p = picture(40, 40);
    p.data.fill(100);
    for (let y = 0; y < 40; y++) for (let x = 20; x < 40; x++) p.data.fill(x % 2 ? 200 : 100, (y * 40 + x) * 4, (y * 40 + x) * 4 + 4);
    expect(contrastIn(greyOf(p), { x: 0, y: 0, w: 20, h: 40 })).toBeCloseTo(0);
    expect(contrastIn(greyOf(p), { x: 20, y: -5, w: 90, h: 90 })).toBeCloseTo(50);
    expect(contrastIn(greyOf(p), { x: 90, y: 0, w: 5, h: 5 })).toBe(0);
    // neither the window behind someone nor the edge of a black shape is contrast in a face
    for (let y = 0; y < 40; y++) for (let x = 0; x < 20; x++) p.data.fill(x < 8 ? 250 : 100, (y * 40 + x) * 4, (y * 40 + x) * 4 + 4);
    expect(contrastIn(greyOf(p), { x: 0, y: 0, w: 20, h: 40 })).toBeCloseTo(0);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 20; x++) p.data.fill(x < 8 ? 150 : 5, (y * 40 + x) * 4, (y * 40 + x) * 4 + 4);
    expect(contrastIn(greyOf(p), { x: 0, y: 0, w: 20, h: 40 })).toBe(0);
  });
});

describe('sharing the searches', () => {
  const at = (score: number) => ({ x: 0, y: 0, w: 1, h: 1, score });
  const sides = (...n: number[]) => n.map((side): Job => ({ kind: 'yunet', side }));
  it('gives the answers in the order asked, whoever is quicker, and puts urgent ones first', async () => {
    const order: number[] = [];
    const worker = (ms: number) => async (j: Job) => {
      const { side } = j as { side: number };
      order.push(side);
      await new Promise((r) => setTimeout(r, side === 1 ? 20 : ms));
      return [at(side)];
    };
    const search = pool([worker(1), worker(2)]);
    const [a, b] = await Promise.all([search(sides(1, 2, 3, 4)), search(sides(9), true)]);
    expect(a.map((f) => f.score)).toEqual([1, 2, 3, 4]);
    expect(b.map((f) => f.score)).toEqual([9]);
    expect(order).toEqual([1, 2, 9, 3, 4]);
  });

  it('finds the same areas with three workers as with one', async () => {
    const d = { ...none(), blaze: (c: OffscreenCanvas) => [{ x: 3, y: 4, w: c.width / 5, h: c.height / 4, score: 0.8 }], yunet: async (c: OffscreenCanvas) => [{ x: c.width / 2, y: 9, w: 30, h: 40, score: 0.9, points: [] }], faint: async (c: OffscreenCanvas) => ({ blaze: [], yunet: [{ x: 50, y: 60, w: c.height / 6, h: 40, score: 0.3 }] }) };
    const small = () => new FakeCanvas(480, 270) as unknown as OffscreenCanvas;
    const slow = (ms: number) => { const run = searcher(small(), d); return async (j: Job) => (await new Promise((r) => setTimeout(r, ms)), run(j)); };
    const one = await findAreas(small(), d);
    expect(one.length).toBeGreaterThan(10);
    expect(await findAreas(small(), d, [], pool([slow(0), slow(3), slow(1)]))).toEqual(one);
  }, 30_000);

  it('fails when one of the workers does', async () => {
    const search = pool([async () => [], async () => Promise.reject(new Error('gone'))]);
    await expect(search(sides(1, 2, 3))).rejects.toThrow('gone');
    await expect(findAreas(frame(), none(), [], pool([async () => Promise.reject(new Error('gone'))]))).rejects.toThrow('gone');
  });
});

describe('evening out the light', () => {
  it('gives a dim corner as much contrast as a bright one', () => {
    const p = picture(200, 100);
    for (let y = 0; y < 100; y++) for (let x = 0; x < 200; x++) {
      const v = ((x >> 2) + (y >> 2)) % 2 ? 1 : 0;
      p.data.fill(x < 100 ? 10 + v * 16 : 60 + v * 160, (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
    }
    evenLight(p);
    const contrast = (x0: number) => {
      let [lo, hi] = [255, 0];
      for (let x = x0; x < x0 + 20; x++) [lo, hi] = [Math.min(lo, p.data[(50 * 200 + x) * 4]!), Math.max(hi, p.data[(50 * 200 + x) * 4]!)];
      return hi - lo;
    };
    expect(contrast(20)).toBeGreaterThan(80);
    expect(Math.abs(contrast(20) - contrast(160))).toBeLessThan(10);
  });
});

describe('the light', () => {
  /** the small copy of a picture: one grey, and boxes on it, striped from one brightness to another */
  const small = (back: number, ...on: Array<[x: number, y: number, w: number, h: number, low: number, high: number]>) => {
    const p = picture(320, 180);
    p.data.fill(back);
    for (const [x0, y0, w, h, low, high] of on) for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) p.data.fill((x >> 2) % 2 ? high : low, (y * 320 + x) * 4, (y * 320 + x) * 4 + 3);
    return p as unknown as ImageData;
  };
  const everywhere = [0, 0, 320, 180] as const;
  /** grain: every pixel off by up to `n` */
  const grainy = (p: ImageData, n: number) => {
    let seed = 7;
    for (let i = 0; i < p.data.length; i += 4) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      for (let k = 0; k < 3; k++) p.data[i + k] = p.data[i + k]! + ((seed / 0x7fffffff) * 2 - 1) * n;
    }
    return p;
  };

  it('refuses a picture without contrast, dim or washed out, but not a dark one with contrast', () => {
    expect(tooDark(small(0, [...everywhere, 10, 18]))).toBe(true);
    expect(tooDark(small(0, [...everywhere, 220, 230]))).toBe(true);
    expect(tooDark(small(0, [...everywhere, 5, 80]))).toBe(false);
  });

  it('takes someone small in front of a plain wall, light or dark', () => {
    for (const wall of [20, 120, 245]) expect(tooDark(small(wall, [150, 80, 24, 40, 30, 90]))).toBe(false);
    expect(tooDark(small(120))).toBe(true);
  });

  it('does not take the edge of a window for a clear picture', () => {
    expect(tooDark(small(20, [40, 20, 80, 80, 255, 255], [200, 80, 24, 40, 18, 24]))).toBe(true);
  });

  it('goes by contrast against grain: brightening a dark picture brings both up', () => {
    expect(tooDark(grainy(small(0, [...everywhere, 5, 80]), 1))).toBe(false);
    expect(tooDark(grainy(small(60), 60))).toBe(true);
  });

  it('finds dark shapes without detail in front of something burnt out, and nothing else', () => {
    const holds = (p: ImageData, x: number, y: number) => shades(p).some((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
    const window = [40, 20, 200, 140, 250, 250] as const;
    const someone = [100, 60, 20, 60] as const;
    expect(holds(small(80, [...window], [...someone, 20, 24]), 110, 70)).toBe(true);
    expect(holds(small(80, [...window], [...someone, 20, 24]), 180, 70)).toBe(false);
    // nearly black, it may stand beside the window too
    expect(holds(small(80, [...window], [280, 60, 20, 60, 8, 10]), 290, 70)).toBe(true);
    expect(holds(small(80, [...window], [280, 60, 20, 60, 28, 30]), 290, 70)).toBe(false);
    // with detail the detectors do it, a bar is too thin, and without a burnt out part there is nothing to stand out from
    expect(holds(small(80, [...window], [...someone, 20, 90]), 110, 70)).toBe(false);
    expect(shades(small(250, [100, 20, 2, 140, 20, 20]))).toEqual([]);
    expect(shades(small(80, [...someone, 20, 24]))).toEqual([]);
  });

  it('where someone is clearly seen, takes only thick and much darker shapes, and none on that person', () => {
    const holds = (p: ImageData, x: number, y: number, except: Array<{ x: number; y: number; w: number; h: number }> = []) => shades(p, true, except).some((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
    const window = [40, 20, 200, 140, 250, 250] as const;
    expect(holds(small(80, [...window], [100, 60, 20, 60, 20, 24]), 110, 90)).toBe(true);
    expect(holds(small(80, [...window], [100, 60, 20, 60, 150, 154]), 110, 90)).toBe(false);
    expect(shades(small(250, [100, 60, 7, 60, 20, 24]), true)).toEqual([]);
    expect(shades(small(250, [100, 60, 7, 60, 20, 24]))).not.toEqual([]);
    expect(holds(small(80, [...window], [100, 60, 20, 60, 20, 24]), 110, 90, [{ x: 90, y: 50, w: 40, h: 90 }])).toBe(false);
  });

  it('covers those shapes', async () => {
    const c = frame();
    (c as unknown as FakeCanvas).data.fill(250);
    const { data } = c as unknown as FakeCanvas;
    for (let y = 300; y < 500; y++) data.fill(20, (y * 1280 + 600) * 4, (y * 1280 + 700) * 4);
    const areas = await findAreas(c, none());
    expect([...new Set(areas.map((a) => a.by))]).toEqual(['shade']);
    for (const [x, y] of [[602, 302], [698, 302], [650, 400], [602, 498], [698, 498]] as const) expect(inside(areas, x, y)).toBe(true);
    expect(inside(areas, 300, 400)).toBe(false);
  });
});

describe('bareJpeg', () => {
  it('drops Exif, comments, profiles and anything after the end, and keeps what decodes the pixels', () => {
    const plain = jpegOf([1, 0xff, 0, 2, 0xff, 0xd3, 9], false);
    expect(bareJpeg(jpegOf([1, 0xff, 0, 2, 0xff, 0xd3, 9]))).toEqual(plain);
    expect(bareJpeg(plain)).toEqual(plain);
    expect(bareJpeg(new Uint8Array([...plain, 1, 2, 3]))).toEqual(plain);
    const extra = (marker: number) => new Uint8Array([0xff, 0xd8, 0xff, marker, 0, 4, 7, 7, ...plain.slice(2)]);
    for (const m of [0xe0, 0xe2, 0xed, 0xfe]) expect(bareJpeg(extra(m))).toEqual(plain);
  });

  it('refuses anything else', () => {
    const j = jpegOf([1, 2, 3]);
    for (const b of [new Uint8Array(0), new Uint8Array([0x89, 0x50]), j.slice(0, -2), j.slice(0, 8), new Uint8Array([0xff, 0xd8, 1, 2])]) expect(() => bareJpeg(b)).toThrow('not a plain JPEG');
  });
});
