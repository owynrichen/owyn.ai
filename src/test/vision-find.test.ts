import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clampBox, grow, iou, nms, tiles } from '../vision/boxes';
import type { Detectors, Mask } from '../vision/detectors';
import { cover, coverOutside, covers, reach, RIM } from '../vision/fill';
import { evenLight, findCover, findFaces, headsWithoutFaces, stretchLight } from '../vision/find';
import { lightIn } from '../vision/light';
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
  });
});

const none = (): Detectors => ({ blaze: () => [], faint: () => [], yunet: async () => [], people: (c) => maskOf(c.width, c.height), close() {} });
const frame = () => new FakeCanvas(1280, 720) as unknown as OffscreenCanvas;
/** wide stripes: `low` and `high` set the contrast */
const checks = (low: number, high: number, w = 640, h = 360) => {
  const c = new FakeCanvas(w, h);
  for (let i = 0; i < w * h; i++) c.data.fill(((i % w) >> 4) % 2 ? high : low, i * 4, i * 4 + 3);
  return c as unknown as OffscreenCanvas;
};
const lit = () => checks(20, 100, 1280, 720);
/** what is covered in good light */
const findAreas = async (...a: Parameters<typeof findCover>) => {
  const found = await findCover(...a);
  expect(found!.keep).toBeNull();
  return found!.areas;
};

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
    const seen = (score: number) => findAreas(lit(), { ...none(), people: (c) => maskOf(c.width, c.height, [100, 20, 60, 124]), yunet: async (c) => (c.width === 320 ? [{ x: 145, y: 45, w: 30, h: 40, score, points: [] }] : []) });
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
    const blaze = await findAreas(lit(), { ...none(), blaze: (c) => (c.width > c.height ? [{ x: 100, y: 50, w: 40, h: 40, score: 0.8 }] : []) });
    // 256 px wide canvas of a 1280 px frame: five times larger
    expect(inside(blaze, 600, 350)).toBe(true);
    expect(inside(blaze, 600, 205)).toBe(true); // the forehead BlazeFace leaves out
    const yunet = await findAreas(lit(), { ...none(), yunet: async (c) => (c.width === 320 ? [{ x: 100, y: 50, w: 20, h: 30, score: 0.8, points: [] }] : []) });
    expect(yunet).toHaveLength(1);
    expect(yunet[0]).toMatchObject({ by: 'face', w: 20 * 4 * 1.4 });
  });

  it('small faces in a part of the picture land in the right place', async () => {
    const seen: number[] = [];
    const d = { ...none(), blaze: (c: OffscreenCanvas) => (seen.push(c.width), c.width === c.height ? [{ x: 0, y: 0, w: c.width, h: c.width, score: 0.9 }] : []) };
    const found = await findFaces(frame(), d);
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
      const [found, ...rest] = await findFaces(c, { ...none(), yunet: seen });
      expect(rest).toEqual([]);
      expect(iou(found!, { x, y, w: 80, h: 40 })).toBeGreaterThan(0.8);
    }
  });

  it('covers faces the camera just tracked, and people without a face', async () => {
    const d = { ...none(), people: (c: OffscreenCanvas) => maskOf(c.width, c.height, [150, 20, 60, 124]) };
    const areas = await findAreas(lit(), d, [{ x: 100, y: 100, w: 50, h: 50 }]);
    expect(areas.map((a) => a.by).sort()).toEqual(['person', 'recent']);
    expect(inside(areas, 125, 125)).toBe(true);
    expect(inside(areas, 180 * 5, 40 * 5)).toBe(true);
  });

  it('finds nothing in an empty room', async () => expect(await findAreas(lit(), none())).toEqual([]));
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

describe('too dark to check', () => {
  it('goes by contrast, not brightness, and only when there is no outline', () => {
    const nobody = maskOf(64, 36);
    expect(lightIn(checks(10, 18), nobody)).toBe('dark');
    expect(lightIn(checks(225, 235), nobody)).toBe('dark');
    expect(lightIn(checks(10, 31), nobody)).toBe('dim');
    expect(lightIn(checks(5, 80), nobody)).toBe('good');
    expect(lightIn(checks(10, 18), maskOf(64, 36, [20, 10, 20, 26]))).toBe('good');
    expect(lightIn(checks(10, 18), maskOf(64, 36, [20, 10, 4, 4]))).toBe('dark');
  });

  // a face at 560..720 x 80..280 of the frame, in the 320 px picture YuNet gets
  const someone = (score: number, more: Partial<Detectors> = {}): Detectors => ({ ...none(), yunet: async (c) => (c.width === 320 ? [{ x: 140, y: 20, w: 40, h: 50, score, points: [] }] : []), ...more });

  it('refuses without a certain face, however dim', async () => {
    for (const c of [checks(10, 18, 1280, 720), checks(10, 31, 1280, 720)]) {
      expect(await findCover(c, none())).toBeNull();
      expect(await findCover(c, someone(0.6))).toBeNull();
      expect(await findCover(c, none(), [{ x: 100, y: 100, w: 50, h: 50 }])).toBeNull();
    }
  });

  it('covers as in good light when it is only dim and a face is certain', async () => {
    const dim = (await findCover(checks(10, 31, 1280, 720), someone(0.9)))!;
    expect(dim).toEqual(await findCover(lit(), someone(0.9)));
  });

  it('in the dark shows only the body under a certain face', async () => {
    const { areas, keep } = (await findCover(checks(10, 18, 1280, 720), someone(0.9)))!;
    const hides = (x: number, y: number) => covers(areas, keep, x, y);
    expect(hides(640, 180)).toBe(true); // the face
    expect(hides(640, 500)).toBe(false); // the body
    expect(hides(200, 200)).toBe(true); // anyone else
    expect(hides(1000, 500)).toBe(true);
  });

  it('covers what might be a face there too, and refuses when nothing is left to see', async () => {
    const faint = (x: number, w: number) => someone(0.9, { faint: (c) => (c.width > c.height ? [{ x, y: 80, w, h: 40, score: 0.25 }] : []) });
    const { areas, keep } = (await findCover(checks(10, 18, 1280, 720), faint(120, 16)))!;
    expect(areas.some((a) => a.by === 'faint')).toBe(true);
    expect(covers(areas, keep, 640, 480)).toBe(true);
    expect(await findCover(checks(10, 18, 1280, 720), someone(0.9, { faint: (c) => (c.width > c.height ? [{ x: -100, y: 0, w: 456, h: 288, score: 0.25 }] : []) }))).toBeNull();
    const weak = someone(0.9, { faint: () => [{ x: 0, y: 0, w: 256, h: 144, score: 0.15 }] });
    expect((await findCover(checks(10, 18, 1280, 720), weak))!.areas.some((a) => a.by === 'faint')).toBe(false);
  });

  it('leaves no original pixel outside what is kept', () => {
    const p = picture(60, 40, { x: 0, y: 0, w: 60, h: 40 });
    const before = p.data.slice();
    coverOutside(p, [{ x: 20, y: 10, w: 10, h: 10 }]);
    const colours = new Set<string>();
    for (let y = 0; y < 40; y++) for (let x = 0; x < 60; x++) {
      const i = (y * 60 + x) * 4;
      if (x >= 20 && x < 30 && y >= 10 && y < 20) expect(p.data.slice(i, i + 4)).toEqual(before.slice(i, i + 4));
      else colours.add(p.data.slice(i, i + 3).join());
    }
    expect(colours.size).toBe(1);
  });

  it('stretches a hazy picture over the whole range', () => {
    const c = checks(100, 120, 64, 36) as unknown as FakeCanvas;
    stretchLight(c, c.data.slice());
    expect(new Set(c.data.filter((_, i) => i % 4 === 0))).toEqual(new Set([0, 255]));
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
