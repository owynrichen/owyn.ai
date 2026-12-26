import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bands, coherence, edgeQuality, gaussian, outline, parallaxHeight } from './beard';
import { compare } from './compare';
import { stripPhotoTextures } from './glb';

const root = path.resolve(import.meta.dirname, '../..');
const image = (w: number, h: number, f: (x: number, y: number) => number) => {
  const data = new Uint8Array(4 * w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([f(x, y), f(x, y), f(x, y), 255], 4 * (y * w + x));
  return { w, h, data };
};

describe('photo textures', () => {
  it('leaves only the eye and hair images of the published head and blanks the rest', () => {
    const glb = fs.readFileSync(path.join(root, 'public/models/head.glb'));
    const read = (b: Buffer) => {
      const n = b.readUInt32LE(12);
      return { json: JSON.parse(b.subarray(20, 20 + n).toString()), bin: b.subarray(28 + n) };
    };
    const before = read(glb), after = read(stripPhotoTextures(glb));
    for (const m of after.json.materials) {
      const textured = JSON.stringify(m).includes('Texture"');
      expect(textured, m.name).toBe(/-(eye|hair)$/.test(m.name));
    }
    after.json.images.forEach((img: { name: string; bufferView: number }) => {
      const v = after.json.bufferViews[img.bufferView];
      const bytes = (bin: Buffer) => bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
      const blank = bytes(after.bin).every((x) => x === 0);
      expect(blank, img.name).toBe(!/-(eye|hair)$/.test(img.name));
      if (!blank) expect(bytes(after.bin).equals(bytes(before.bin))).toBe(true);
    });
  });
});

describe('beard measures', () => {
  const w = 120, h = 120, all = new Uint8Array(w * h).fill(1);
  const field = (f: (x: number, y: number) => number) => Float32Array.from({ length: w * h }, (_, k) => f(k % w, Math.floor(k / w)));
  const noise = (x: number, y: number) => ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) * 40;

  it('keeps a flat field flat under the blur', () => {
    expect([...gaussian(new Float32Array(100).fill(7), 10, 10, 3)].every((v) => Math.abs(v - 7) < 1e-4)).toBe(true);
  });
  it('separates parallel strands from speckle', () => {
    const strands = coherence(field((x) => 50 + 20 * Math.sin(x)), all, w, h, 0.1)!;
    const speckle = coherence(field(noise), all, w, h, 0.1)!;
    expect(strands).toBeGreaterThan(0.9);
    expect(speckle).toBeLessThan(0.4);
    expect(bands(field(() => 50), all, w, h, 0.5).pore).toBeCloseTo(0);
  });
  it('sees teeth in a jagged beard edge', () => {
    const mask = (edge: (x: number) => number) => Uint8Array.from({ length: 200 * 200 }, (_, k) => (Math.floor(k / 200) > edge(k % 200) ? 1 : 0));
    const straight = edgeQuality(mask(() => 100), 200, 200, 0.2);
    const jagged = edgeQuality(mask((x) => 100 + ((x % 40) < 20 ? 8 : -8)), 200, 200, 0.2);
    expect(jagged.edgeJagMm).toBeGreaterThan(straight.edgeJagMm! + 0.5);
    expect(straight.edgeSpecks).toBe(0);
  });
  it('reads teeth on the cheek, not the step from moustache to cheek at the mouth corner', () => {
    const mask = (edge: (x: number) => number) => Uint8Array.from({ length: 300 * 200 }, (_, k) => (Math.floor(k / 300) > edge(k % 300) ? 1 : 0));
    const lm: Array<number[] | null> = [];
    lm[61] = [80, 100];
    const step = mask((x) => (x < 90 ? 60 : 130));
    expect(edgeQuality(step, 300, 200, 0.2).edgeJagMm).toBeGreaterThan(1.5);
    expect(edgeQuality(step, 300, 200, 0.2, lm).edgeJagMm).toBeLessThan(0.1);
    const teeth = mask((x) => (x < 90 ? 60 : 130 + ((x % 40) < 20 ? 8 : -8)));
    expect(edgeQuality(teeth, 300, 200, 0.2, lm).edgeJagMm).toBeGreaterThan(1);
  });
  it('traces a contour once round', () => {
    const m = new Uint8Array(100);
    for (let y = 2; y < 6; y++) m.fill(1, y * 10 + 2, y * 10 + 6);
    expect(outline(m, 10, 10)).toHaveLength(12);
  });
  it('turns a patch that moves more than the skin into a height', () => {
    const tex = (dx: number) => image(w, h, (x, y) => 128 + noise(x - dx, y) * 2);
    const bald = image(w, h, () => 0);
    const points = Array.from({ length: 12 }, (_, i) => {
      const p = [30 + 5 * i, 60];
      return [p, p, p, [p[0]! + 3, p[1]!]]; // 3 px per mm of height, the skin itself doesn't move
    });
    expect(parallaxHeight([{ a: tex(0), b: tex(6), bald, mmPx: 0.25, points }])['parallax.heightMm']).toBeCloseTo(2, 1);
  });
});

describe('verdict', () => {
  const status = (base: Record<string, number>, now: Record<string, number>) => Object.fromEntries(compare(base, now).map((r) => [r.key, r.status]));
  it('fails only beyond the band and in the bad direction', () => {
    const base = { 'mouth.O.holePx': 0, 'beard.strandCoh': 0.5, 'beard.coverage': 0.9, 'lipsync.aperture r': 0.7, 'hairqa.scalp.cv2': 0.2 };
    expect(status(base, { 'mouth.O.holePx': 20, 'beard.strandCoh': 0.52, 'beard.coverage': 0.8, 'lipsync.aperture r': 0.8, 'hairqa.scalp.cv2': 0.9 }))
      .toEqual({ 'mouth.O.holePx': 'FAIL', 'beard.strandCoh': 'ok', 'beard.coverage': 'FAIL', 'lipsync.aperture r': 'improved', 'hairqa.scalp.cv2': 'info' });
  });
  it('fails a measure that disappeared, and any shader error', () => {
    expect(status({ 'beard.strandCoh': 0.5, 'render.shaderErrors': 0 }, { 'render.shaderErrors': 1 })).toEqual({ 'beard.strandCoh': 'FAIL', 'render.shaderErrors': 'FAIL' });
  });
});
