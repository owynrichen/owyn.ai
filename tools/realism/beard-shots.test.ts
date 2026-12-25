import { describe, expect, it } from 'vitest';
import { bands, chinFront, closeUp, coherence, edgeQuality, parallaxHeight, silhouette } from './beard';

const image = (w: number, h: number, f: (x: number, y: number) => number) => {
  const data = new Uint8Array(4 * w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([f(x, y), f(x, y), f(x, y), 255], 4 * (y * w + x));
  return { w, h, data };
};
const S = 160;
const bald = image(S, S, () => 180);
/** strands over everything below row 40 */
const beard = image(S, S, (x, y) => (y < 40 ? 180 : 40 + 60 * ((x % 4) < 2 ? 1 : 0)));

describe('beard close-up', { timeout: 60_000 }, () => {
  it('reports coverage, relief, coherence and the shadow beside the beard', () => {
    const out = closeUp({ a: beard, b: bald, mmPx: 0.25 });
    expect(out.coverage).toBeGreaterThan(0.9);
    expect(out.lumVsClay).toBeLessThan(-10);
    expect(out['relief.fine']).toBeGreaterThan(1);
    expect(out.strandCoh).toBeGreaterThan(0.8);
    expect(out).toHaveProperty('contactShadowDL');
  });

  it('measures nothing on a bare face', () => {
    expect(closeUp({ a: bald, b: bald, mmPx: 0.25 })).toEqual({});
    const none = new Uint8Array(S * S);
    const L = new Float32Array(S * S);
    expect(bands(L, none, S, S, 0.25)).toEqual({});
    expect(coherence(L, none, S, S, 0.25)).toBeNull();
    expect(edgeQuality(none, S, S, 0.25)).toEqual({});
  });

  it('finds an edge on the top of the beard', () => {
    const m = Uint8Array.from({ length: S * S }, (_, k) => (Math.floor(k / S) > 80 ? 1 : 0));
    const q = edgeQuality(m, S, S, 0.25);
    expect(q.edgeWidthMm).toBeGreaterThan(0);
    expect(q.edgeJagMm).toBeCloseTo(0);
  });
});

describe('chin from the front', { timeout: 60_000 }, () => {
  const lm = () => {
    const l: Array<number[] | null> = new Array(478).fill(null);
    l[17] = [80, 40];
    return l;
  };
  it('measures coherence and relief below the lower lip', () => {
    const out = chinFront({ a: beard, b: bald, mmPx: 0.25, lm: lm() });
    expect(out.strandCoh).toBeGreaterThan(0.8);
    expect(out).toHaveProperty('relief.fine');
  });
  it('needs the lip landmark and some hair', () => {
    expect(chinFront({ a: beard, b: bald, mmPx: 0.25, lm: new Array(478).fill(null) })).toEqual({});
    expect(chinFront({ a: bald, b: bald, mmPx: 0.25, lm: lm() })).toEqual({});
  });
});

describe('chin silhouette', { timeout: 60_000 }, () => {
  // background 0, a round head of 100 grey, and a beard adding a fuzz ring below it
  const disc = (r: (a: number) => number) => image(200, 200, (x, y) => (Math.hypot(x - 100, y - 90) <= r(Math.atan2(y - 90, x - 100)) ? 100 : 0));
  const head = disc(() => 60);
  const full = disc((a) => (a > 0 ? 70 + (Math.round(a * 20) % 2) * 3 : 60));
  const lm = () => {
    const l: Array<number[] | null> = new Array(478).fill(null);
    l[152] = [100, 150];
    l[17] = [100, 120];
    return l;
  };

  it('gives the beard thickness and roughness along the chin', () => {
    const out = silhouette({ a: full, b: head, mmPx: 0.25, lm: lm() }, 'profile');
    expect(out['profile.thickMm']).toBeCloseTo(2.7, 0);
    expect(out['profile.roughMm']).toBeGreaterThan(0);
    expect(silhouette({ a: full, b: head, mmPx: 0.25, lm: lm() }, 'below')['below.thickMm']).toBeGreaterThan(2);
  });

  it('needs both landmarks and enough contour', () => {
    expect(silhouette({ a: full, b: head, mmPx: 0.25, lm: new Array(478).fill(null) }, 'profile')).toEqual({});
    expect(silhouette({ a: full, b: head, mmPx: 5, lm: lm() }, 'profile')).toEqual({});
  });
});

describe('parallax', () => {
  it('needs enough matched patches', () => {
    expect(parallaxHeight([{ a: beard, b: beard, bald, mmPx: 0.25, points: [[[1, 1], [1, 1], [1, 1], [1, 1]], [[100, 100], [100, 100], [100, 100], [100, 100]]] }])).toEqual({});
  });
});
