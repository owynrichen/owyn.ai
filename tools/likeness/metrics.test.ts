import { describe, expect, it } from 'vitest';
import {
  aggregate, applySim, eyesInView, realismScores, enclosedKeyPx, colorScores, hairScores, compare, discMask, edgeScore, gradient, iou, landmarkScores, lightness,
  mouthScores, polygonMask, srgbToLab, ssimMasked, umeyama2, type Img, type Pt,
} from './metrics';
import { APERTURE, COLOR_PATCHES, FACE_OVAL, LOWER_LIP_INNER, LOWER_LIP_OUTER, UPPER_LIP_INNER, UPPER_LIP_OUTER } from './regions';

// synthetic 478-point "face": landmarks on a jittered grid, with the eye/oval points placed sensibly
function fakeFace(): Pt[] {
  const lm: Pt[] = [];
  for (let i = 0; i < 478; i++) lm.push([200 + 10 * (i % 20) + ((i * 7) % 3), 150 + 10 * Math.floor(i / 20) + ((i * 5) % 4)]);
  FACE_OVAL.forEach((idx, k) => {
    const a = (2 * Math.PI * k) / FACE_OVAL.length - Math.PI / 2;
    lm[idx] = [300 + 120 * Math.cos(a), 280 + 160 * Math.sin(a)];
  });
  const eye = (s: readonly number[], cx: number) => {
    lm[s[2]!] = [cx - 20, 250]; lm[s[3]!] = [cx + 20, 250]; lm[s[0]!] = [cx, 242]; lm[s[1]!] = [cx, 258];
  };
  eye(APERTURE.R, 250);
  eye(APERTURE.L, 350);
  lm[33] = [230, 250]; lm[263] = [370, 250];
  return lm;
}
const sim = (p: Pt): Pt => [0.8 * (Math.cos(0.3) * p[0] - Math.sin(0.3) * p[1]) + 40, 0.8 * (Math.sin(0.3) * p[0] + Math.cos(0.3) * p[1]) - 25];

function solid(w: number, h: number, rgb: number[]): Img {
  const data = new Uint8Array(w * h * 4);
  for (let k = 0; k < w * h; k++) data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], 4 * k);
  return { w, h, data };
}

describe('landmarks', () => {
  it('umeyama recovers a similarity', () => {
    const src = fakeFace();
    const T = umeyama2(src, src.map(sim));
    expect(T.s).toBeCloseTo(0.8, 6);
    const q = applySim(T, src[5]!), want = sim(src[5]!);
    expect(q[0]).toBeCloseTo(want[0], 6);
    expect(q[1]).toBeCloseTo(want[1], 6);
  });

  it('a similarity-transformed copy scores zero; a moved eye shows up in the eye region only', () => {
    const photo = fakeFace();
    expect(landmarkScores(photo, photo.map(sim)).nme).toBeLessThan(1e-9);
    const render = photo.map((p) => [...p] as Pt);
    render[159] = [render[159]![0], render[159]![1] + 6]; // drop the upper lid: smaller aperture
    const s = landmarkScores(photo, render);
    expect(s.regions.eyes!).toBeGreaterThan(s.regions.nose!);
    expect(s.regions.upperLids!).toBeGreaterThan(0);
    expect(s.apertureRatio!).toBeLessThan(1);
    expect(landmarkScores(photo, render, { skipEyes: true }).apertureErr).toBeNull();
  });
});

describe('masks', () => {
  it('leaves out an eye the head has turned away', () => {
    const lm = Array.from({ length: 468 }, () => [0, 0]);
    const eye = ([u, l, a, b]: readonly number[], x: number, w: number, open: number) => { lm[u!] = [x, -open / 2]; lm[l!] = [x, open / 2]; lm[a!] = [x - w / 2, 0]; lm[b!] = [x + w / 2, 0]; };
    eye(APERTURE.R, 0, 30, 9); eye(APERTURE.L, 60, 28, 9);
    expect(eyesInView(lm as never)).toEqual(['R', 'L']);
    eye(APERTURE.L, 60, 4, 9);
    expect(eyesInView(lm as never)).toEqual(['R']);
  });
  it('fills polygons and computes IoU', () => {
    const a = polygonMask(10, 10, [[0, 0], [5, 0], [5, 10], [0, 10]]);
    const b = polygonMask(10, 10, [[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(a.reduce((s, v) => s + v, 0)).toBe(50);
    expect(iou(a, b)).toBeCloseTo(0.5);
    expect(iou(b, b)).toBe(1);
    expect(discMask(21, 21, [10.5, 10.5], 5).reduce((s, v) => s + v, 0)).toBeGreaterThan(70);
  });
});

describe('colour', () => {
  it('Lab of white and mid grey', () => {
    expect(srgbToLab(255, 255, 255)[0]).toBeCloseTo(100, 1);
    expect(srgbToLab(119, 119, 119)[0]).toBeCloseTo(50, 0);
  });

  it('white balance removes a global cast but keeps regional tone differences', () => {
    const lm = fakeFace();
    const photo = solid(600, 600, [200, 160, 140]);
    const tinted = solid(600, 600, [150, 160, 190]); // globally different light
    const c = colorScores(photo, lm, tinted, lm)!;
    expect(c.globalDE).toBeGreaterThan(10);
    for (const v of Object.values(c.regions)) expect(v).toBeLessThan(0.5);
    // a dark upper-lip patch in the render only
    const [ci] = COLOR_PATCHES.upperLip![0]!;
    const lip = solid(600, 600, [200, 160, 140]);
    const m = discMask(600, 600, lm[ci]!, 8);
    m.forEach((v, k) => v && lip.data.set([90, 70, 60], 4 * k));
    const d = colorScores(photo, lm, lip, lm)!;
    expect(d.regions.upperLip!).toBeGreaterThan(5);
    expect(d.regions.forehead!).toBeLessThan(2);
  });
});

describe('edges', () => {
  const ramp = (hard: boolean): Img => {
    const img = solid(40, 40, [0, 0, 0]);
    for (let y = 0; y < 40; y++)
      for (let x = 0; x < 40; x++) {
        const v = hard ? (y < 20 ? 200 : 80) : Math.round(200 - (120 * Math.min(1, Math.max(0, (y - 10) / 20))));
        img.data.set([v, v, v, 255], 4 * (y * 40 + x));
      }
    return img;
  };
  it('a hard line scores as harder than a soft blend; equal images score 0', () => {
    const mask = polygonMask(40, 40, [[5, 5], [35, 5], [35, 35], [5, 35]]);
    const L = (img: Img) => lightness(img);
    const e = (a: Img, b: Img) => edgeScore(L(a), mask, 0, L(b), mask, 0, 40);
    expect(e(ramp(true), ramp(false)).hardEdge).toBeGreaterThan(1.5);
    expect(e(ramp(false), ramp(false)).hardEdge).toBe(0);
    expect(e(ramp(false), ramp(true)).hardEdge).toBe(0); // softer than the photo: no penalty
    // strong pixel noise (pores, stubble) on a soft photo does not count as a line; the render's seam does
    const noisy = ramp(false);
    for (let k = 0; k < 1600; k++) { const v = Math.max(0, Math.min(255, noisy.data[4 * k]! + ((k * 7919) % 61) - 30)); noisy.data.set([v, v, v], 4 * k); }
    expect(e(ramp(true), noisy).hardEdge).toBeGreaterThan(1);
    expect(gradient(L(noisy), 40, 40).some((g) => g > 5)).toBe(true);
  });

  it('SSIM is 1 for identical images and lower for a different one', () => {
    const a = lightness(ramp(true)), b = lightness(ramp(false));
    const m = new Uint8Array(1600).fill(1);
    expect(ssimMasked(a, a, 40, 40, m)).toBeCloseTo(1, 6);
    expect(ssimMasked(a, b, 40, 40, m)).toBeLessThan(0.9);
  });
});

describe('aggregate and compare', () => {
  it('means rows and flags regressions by metric direction', () => {
    const a = aggregate([{ nme: 0.1, ovalIou: 0.8 }, { nme: 0.2, ovalIou: 0.9, ssim: 0.5 }]);
    expect(a.nme).toBeCloseTo(0.15);
    expect(a.ssim).toBe(0.5);
    const d = Object.fromEntries(compare({ nme: 0.1, ovalIou: 0.8, 'edge.upperLip': 1 }, { nme: 0.12, ovalIou: 0.9, 'edge.upperLip': 0.5 }).map((x) => [x.key, x.status]));
    expect(d).toEqual({ nme: 'REGRESSION', ovalIou: 'better', 'edge.upperLip': 'better' });
  });
});

describe('open mouth', () => {
  // lips as two horizontal strips around an opening at y 300..320; the band just inside the opening is what the
  // inner lip / mouth shows when the jaw opens
  const lm = fakeFace();
  const row = (idx: number[], y: number) => idx.forEach((i, k) => (lm[i] = [250 + (100 * k) / (idx.length - 1), y]));
  row(UPPER_LIP_OUTER, 285); row(UPPER_LIP_INNER, 300); row(LOWER_LIP_INNER, 320); row(LOWER_LIP_OUTER, 335);
  const paint = (inner: number[]) => {
    const img = solid(600, 600, [210, 170, 150]);
    for (let y = 285; y < 335; y++) for (let x = 250; x < 350; x++) img.data.set([170, 100, 100], 4 * (y * 600 + x));
    for (let y = 300; y < 320; y++) for (let x = 250; x < 350; x++) img.data.set(inner, 4 * (y * 600 + x));
    return img;
  };
  it('flags a skin-coloured inner lip, not a dark mouth or lip-coloured roll', () => {
    expect(mouthScores(paint([210, 170, 150]), lm)!.innerLift).toBeGreaterThan(10);
    expect(mouthScores(paint([170, 100, 100]), lm)!.innerLift).toBe(0);
    expect(mouthScores(paint([20, 5, 5]), lm)!.innerLift).toBe(0);
  });
});

describe('hairScores', () => {
  const h = (hl: number, top: number, chin: number) => ({ hairline: { '0.0': hl, '0.3': hl, '0.6': null }, top: { '0.0': top, '0.3': top, '0.6': 1 }, beard: { chin, jaw: chin } });
  it('is zero for identical numbers', () => {
    expect(hairScores(h(0.6, 1.2, 0.5), h(0.6, 1.2, 0.5))).toEqual({ hairlineErr: 0, beardCoverageErr: 0 });
  });
  it('compares hairline as a fraction of the head top (scale/pose robust)', () => {
    expect(hairScores(h(0.6, 1.2, 0.5), h(0.3, 0.6, 0.5))!.hairlineErr).toBeCloseTo(0);
    expect(hairScores(h(0.6, 1.2, 0.5), h(0.9, 1.2, 0.5))!.hairlineErr).toBeCloseTo(0.25);
  });
  it('skips offsets missing on either side and measures beard coverage', () => {
    const s = hairScores(h(0.6, 1.2, 0.8), h(0.6, 1.2, 0.2))!;
    expect(s.beardCoverageErr).toBeCloseTo(0.6);
    expect(hairScores(null, h(0.6, 1.2, 0.2))).toBeNull();
  });
});

describe('enclosedKeyPx', () => {
  it('counts background enclosed by the head inside the box, not background reaching the border', () => {
    const img = solid(40, 40, [255, 0, 255]);
    for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) if (!(y >= 15 && y < 20 && x >= 15 && x < 25)) img.data.set([180, 160, 150, 255], 4 * (y * 40 + x));
    expect(enclosedKeyPx(img, [0, 0, 40, 40])).toBe(50); // the 10 x 5 hole
    expect(enclosedKeyPx(img, [0, 0, 20, 40])).toBe(25);
    img.data.set([180, 160, 150, 255], 0);
    for (let x = 15; x < 25; x++) img.data.set([255, 0, 255, 255], 4 * (12 * 40 + x)); // still enclosed
    for (let y = 10; y < 15; y++) img.data.set([255, 0, 255, 255], 4 * (y * 40 + 20)); // opened to the outside
    expect(enclosedKeyPx(img, [0, 0, 40, 40])).toBe(0);
  });
});

describe('realismScores', () => {
  const st = (coh: number, ori0: number, hi: number) => ({ coh, ori: [ori0, 1 - ori0, 0, 0, 0, 0, 0, 0], bands: [0.4, 0.3, 0.2, 0.1], lbp: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1], cv: 0.2, hiFrag: hi });
  it('is zero for identical statistics and grows with differences', () => {
    const a = { scalp: st(0.5, 1, 1), beardEdgeWidth: 0.05 };
    const z = realismScores(a, a);
    expect(z.realism).toBeCloseTo(0);
    expect(z.beardEdge).toBeCloseTo(0);
    const d = realismScores(a, { scalp: st(0.3, 0, 2), beardEdgeWidth: 0.1 });
    expect(d['scalp.coh']).toBeCloseTo(0.2);
    expect(d['scalp.ori']).toBeCloseTo(1);
    expect(d['scalp.hi']).toBeCloseTo(1, 2);
    expect(d.beardEdge).toBeCloseTo(1);
    expect(realismScores(undefined, a)).toEqual({});
  });
  it('compares highlight energy with the photo outside the realism sum', () => {
    const p = { scalp: { ...st(0.5, 1, 1), hiRatio: 2, hiFrac2x: 0.01 } };
    const d = realismScores(p, { scalp: { ...st(0.5, 1, 1), hiRatio: 8, hiFrac2x: 0.06 } });
    expect(d['scalp.hiEnergy']).toBeCloseTo(2);
    expect(d['scalp.hiExcess']).toBeCloseTo(0.05);
    expect(d.realism).toBeCloseTo(0);
  });
});

describe('hair colour', () => {
  it('is the delta E of the median hair colours', () => {
    const h = (L: number) => ({ hairline: {}, top: {}, beard: {}, colors: { scalp: { lab: [L, 10, 20] } } });
    expect(hairScores(h(40), h(43))!['colorDE.scalp']).toBeCloseTo(3);
  });
});
