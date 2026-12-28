// The hair-quality pass of the likeness suite (owyn-9ah.42; docs/art/likeness-tests.md "Hair quality"): clay-skin
// renders with the shipped hair (safe to view) and the same views with every hair pass hidden, then the measures in
// hairqa.ts. No photo pixels. Returns flat `hairqa.*` numbers.
import fs from 'node:fs';
import path from 'node:path';
import { coverageUniformity, hairMask, highlightEnergy, luminance, pathContinuity, sparkle, temporalFlicker } from './hairqa';
import { lightness, type Img, type Pt } from './metrics';

type View = { w: number; h: number; fy: number; R: number[][]; t: number[] } & Record<string, unknown>;
type Render = (view: object, file: string) => Promise<void>;

// face-oval points from the temple to ear level, then the jaw point: the path ends halfway down to it. The oval below
// the ear is not used: from a 3/4 view those points land on the ear or across the face (owyn-9ah.96)
const SIDE = { L: { down: [162, 127, 234], jaw: 172 }, R: { down: [389, 356, 454], jaw: 397 } };
const FAN = { strength: 1, dir: 0, gust: 0.7 };

export async function hairQuality(opts: {
  render: Render; readPng: (f: string) => Img; camView: (yawDeg: number) => View; model3d: Array<number[] | null>; work: string; frames?: number;
}): Promise<Record<string, number>> {
  const { render, readPng, camView, model3d, work } = opts;
  const out: Record<string, number> = {};
  const put = (k: string, v: number | null | undefined) => {
    if (typeof v === 'number' && Number.isFinite(v)) out[`hairqa.${k}`] = Math.round(v * 1e4) / 1e4;
  };
  const shot = async (view: object, name: string) => {
    const f = path.join(work, `${name}.png`);
    await render(view, f);
    return readPng(f);
  };
  const project = (v: View, p: number[]): Pt => {
    const q = v.R.map((r, i) => r[0]! * p[0]! + r[1]! * p[1]! + r[2]! * p[2]! + v.t[i]!);
    return [(v.fy * q[0]!) / q[2]! + v.w / 2, (v.fy * q[1]!) / q[2]! + v.h / 2];
  };
  // mm per px at the head: the camera is 0.6 m from the head centre (run.ts camView)
  const mmPx = (v: View) => (1000 * 0.6) / v.fy;
  const views: Record<number, { v: View; img: Img; mask: Uint8Array }> = {};
  for (const yaw of [0, 30, -30]) {
    const v = camView(yaw);
    const img = await shot({ ...v, clayHair: true }, `clayhair_${yaw}`);
    const bald = await shot({ ...v, clayHair: true, bald: true }, `clayhair-bald_${yaw}`);
    views[yaw] = { v, img, mask: hairMask(img, bald) };
  }

  // regions in the front view's face frame (as hair.py: origin between the eyes, x along the eye line, y up, IOD)
  const front = views[0]!;
  const lm = (i: number) => (model3d[i] ? project(front.v, model3d[i]!) : null);
  const [e0, e1, m0, m1] = [lm(33), lm(263), lm(61), lm(291)];
  const browPts = [70, 63, 105, 66, 107, 300, 293, 334, 296, 336].map(lm).filter((p): p is Pt => !!p);
  if (e0 && e1 && m0 && m1 && browPts.length) {
    const { w, h } = front.img;
    const iod = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]);
    const ex = [(e1[0] - e0[0]) / iod, (e1[1] - e0[1]) / iod];
    const ey = [ex[1]!, -ex[0]!];
    const o = [(e0[0] + e1[0]) / 2, (e0[1] + e1[1]) / 2];
    const fy = (p: Pt) => ((p[0] - o[0]!) * ey[0]! + (p[1] - o[1]!) * ey[1]!) / iod;
    const browY = browPts.reduce((a, p) => a + fy(p), 0) / browPts.length;
    const mouthY = (fy(m0) + fy(m1)) / 2;
    const region = (f: (x: number, y: number) => boolean) => {
      const m = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const dx = x - o[0]!, dy = y - o[1]!;
        m[y * w + x] = f((dx * ex[0]! + dy * ex[1]!) / iod, (dx * ey[0]! + dy * ey[1]!) / iod) ? 1 : 0;
      }
      return m;
    };
    const regions = {
      scalp: region((x, y) => y > browY + 0.3 && Math.abs(x) < 0.9),
      beard: region((x, y) => y < mouthY - 0.25 && y > mouthY - 1.0 && Math.abs(x) < 0.9),
    };
    const L = lightness(front.img), Y = luminance(front.img);
    for (const [r, m] of Object.entries(regions)) {
      const u = coverageUniformity(front.mask, m, w, h, mmPx(front.v), 6, r === 'scalp');
      if (u) {
        for (const [k, cv] of Object.entries(u.cv)) put(`${r}.cv${k}`, cv);
        put(`${r}.coverage`, u.coverage);
        put(`${r}.gapMm2`, u.gapMm2);
      }
      const hm = Uint8Array.from(front.mask, (v, k) => v & m[k]!);
      const e = highlightEnergy(Y, hm);
      if (e) {
        put(`${r}.hiRatio`, e.ratio);
        put(`${r}.hiFrac2x`, e.frac2x);
        put(`${r}.peakMean`, e.peakMean);
      }
      put(`${r}.sparkle`, sparkle(L, hm, w, h, mmPx(front.v)));
    }
  }

  // sideburns: the near side of each 3/4 view, along the face oval from the temple to ear level and straight down from
  // there to halfway to the jaw point, 4 mm toward the ear
  for (const yaw of [30, -30]) {
    const { v, mask, img } = views[yaw]!;
    const xs = (ids: number[]) => ids.map((i) => model3d[i]?.[0] ?? 0).reduce((a, b) => a + b, 0) / ids.length;
    const side = Math.sign(xs(SIDE.L.down) - xs(SIDE.R.down)) === Math.sign(yaw) ? SIDE.L : SIDE.R;
    const nose = model3d[1] ? project(v, model3d[1]) : null;
    const pts = side.down.map((i) => (model3d[i] ? project(v, model3d[i]!) : null)).filter((p): p is Pt => !!p);
    const jaw = model3d[side.jaw] ? project(v, model3d[side.jaw]!) : null;
    if (!nose || !jaw || pts.length < 3) continue;
    pts.push([pts[2]![0], (pts[2]![1] + jaw[1]) / 2]);
    const off = 4 / mmPx(v);
    const path2 = pts.map((p): Pt => {
      const d = Math.hypot(p[0] - nose[0], 1e-6);
      return [p[0] + (off * (p[0] - nose[0])) / d, p[1]];
    });
    const c = pathContinuity(mask, img.w, img.h, path2, mmPx(v), 3, 6);
    const k = yaw > 0 ? 'sideburnR' : 'sideburnL';
    if (c) {
      put(`${k}.mean`, c.mean);
      put(`${k}.dip`, c.dip);
      put(`${k}.gaps`, c.gaps);
    }
  }

  // temporal stability: a slow orbit (0.5° a frame) and a wind sequence (fan, 30 fps) at 30° yaw
  const n = opts.frames ?? 12;
  if (n < 2) return out; // --no-temporal
  const seq = async (name: string, view: (i: number) => object, bald: (i: number) => object | null) => {
    const Ls: Float32Array[] = [], Ms: Uint8Array[] = [];
    let ref: Img | null = null;
    for (let i = 0; i < n; i++) {
      const img = await shot(view(i), `seq-${name}_${i}`);
      const b = bald(i);
      if (b) ref = await shot(b, `seq-${name}-bald_${i}`);
      if (!ref) throw new Error('hair quality: the first frame needs a bald reference');
      Ls.push(lightness(img));
      Ms.push(hairMask(img, ref));
    }
    const v = camView(30);
    const f = temporalFlicker(Ls, Ms, v.w, v.h, mmPx(v));
    if (f) {
      put(`${name}.flicker`, f.flicker);
      put(`${name}.motion`, f.motion);
      put(`${name}.ratio`, f.ratio);
    }
  };
  await seq('orbit', (i) => ({ ...camView(26 + 0.5 * i), clayHair: true }), (i) => ({ ...camView(26 + 0.5 * i), clayHair: true, bald: true }));
  await seq('wind', (i) => ({ ...camView(30), clayHair: true, wind: FAN, time: 10 + i / 30 }), (i) => (i === 0 ? { ...camView(30), clayHair: true, bald: true } : null));
  // keep the first two frames of each sequence (for a look), drop the rest
  for (const f of fs.readdirSync(work)) if (/^seq-.*_(\d+)\.png$/.test(f) && Number(/_(\d+)\.png$/.exec(f)![1]) >= 2) fs.rmSync(path.join(work, f));
  return out;
}
