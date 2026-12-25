// Background seen through the back of the mouth (the likeness suite's `mouth.*.holePx`, also the CI smoke): open-mouth
// states at +-15/30 deg yaw against magenta, enclosed magenta pixels in a box around the mouth (rest-pose lip
// corners/midpoints, extended down for the jaw), hair hidden (far-cheek beard cards would otherwise fill the hole).
import path from 'node:path';
import { enclosedKeyPx, type Img } from './metrics';

export const MOUTH_STATES: Record<string, Record<string, number>> = {
  closed: {}, jawOpen50: { jawOpen: 0.5 }, aa: { viseme_aa: 1 }, O: { viseme_O: 1 },
};

/** close-up on the mouth centre m from yaw/pitch (pitch > 0: camera above) */
export function mouthView(m: number[], yawDeg: number, pitchDeg: number) {
  const a = (yawDeg * Math.PI) / 180, e = (pitchDeg * Math.PI) / 180, d = 0.4;
  const fwd = [-Math.sin(a) * Math.cos(e), -Math.sin(e), -Math.cos(a) * Math.cos(e)];
  const C = m.map((x, i) => x - d * fwd[i]!);
  const right = [Math.cos(a), 0, -Math.sin(a)];
  const down = [fwd[1]! * right[2]! - fwd[2]! * right[1]!, fwd[2]! * right[0]! - fwd[0]! * right[2]!, fwd[0]! * right[1]! - fwd[1]! * right[0]!];
  const R = [right, down, fwd];
  const t = R.map((r) => -(r[0]! * C[0]! + r[1]! * C[1]! + r[2]! * C[2]!));
  return { w: 384, h: 384, fullW: 384, fullH: 384, offX: 0, offY: 0, fy: (384 * d) / 0.09, R, t };
}

/** `clay`: also a clay copy of each shot (safe to view) */
export async function mouthHoles(o: {
  render: (view: object, file: string) => Promise<void>; readPng: (f: string) => Img; model3d: Array<number[] | null>; work: string; clay?: boolean;
}): Promise<Record<string, number>> {
  const hole: Record<string, number> = {};
  const lip = [61, 291, 0, 17].map((k) => o.model3d[k]).filter((p): p is number[] => !!p);
  for (const [state, morphs] of Object.entries(MOUTH_STATES)) {
    if (state === 'closed' || lip.length < 4) continue;
    let n = 0;
    const mc = [0, 1, 2].map((i) => lip.reduce((acc, p) => acc + p[i]!, 0) / lip.length);
    for (const [yaw, pitch] of [-30, -15, 15, 30].flatMap((y) => [[y, -10], [y, 10]] as const)) {
      const v = { ...mouthView(mc, yaw, pitch), morphs, background: 0xff00ff, hideHair: true, cullHeadBack: true };
      const uv = lip.map((p) => {
        const q = v.R.map((r, i) => r[0]! * p[0]! + r[1]! * p[1]! + r[2]! * p[2]! + v.t[i]!);
        return [(v.fy * q[0]!) / q[2]! + v.w / 2, (v.fy * q[1]!) / q[2]! + v.h / 2];
      });
      const xs = uv.map((q) => q[0]!), ys = uv.map((q) => q[1]!);
      const mw = Math.max(...xs) - Math.min(...xs);
      const box: [number, number, number, number] = [Math.min(...xs), Math.min(...ys) - 0.05 * mw, Math.max(...xs), Math.max(...ys) + 0.5 * mw];
      const f = path.join(o.work, `hole-${state}_${yaw}_${pitch}.png`);
      await o.render(v, f);
      if (o.clay) await o.render({ ...v, clay: true }, path.join(o.work, `hole-${state}_${yaw}_${pitch}_clay.png`));
      n += enclosedKeyPx(o.readPng(f), box);
    }
    hole[`mouth.${state}.holePx`] = n;
  }
  return hole;
}
