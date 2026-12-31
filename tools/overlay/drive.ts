// What the head does in the overlay: `lips` = as the site plays it (live lip-sync on his own audio; in the expressions
// video also the library's recipe for each take), `curves` = his measured blendshapes put straight on our keys. Head pose,
// gaze and blinks are his in both, so what differs is the face. Pure.
import { ExpressionPlayer, findExpression } from '../../src/expressions.ts';
import { faceRig, smileOf } from '../../src/facerig.ts';
import { eyeLookMorphs } from '../../src/gaze.ts';
import { DEFAULT_LIPSYNC, lipWeights, rigOf, type LipSyncOptions } from '../../src/lipsync.ts';
import { PROFILES } from '../../src/lipprofile.ts';
import { MouthDriver } from '../../src/mouth.ts';
import { browMorphs, prosodyAt } from '../../src/prosody.ts';
import type { Speech } from '../lipsync/fit.ts';
import { TAKE_IDS } from '../lipsync/takes.ts';
import { heldAt, type Held } from './capture.ts';
import { lift, restShapes, type Camera, type Face, type Pose } from './measure.ts';

export const MODES = { lips: 'our lip-sync', curves: 'his curves on our head' } as const;
export type Mode = keyof typeof MODES;
export type Weights = Record<string, number>;
export type Gaze = { yaw: number; pitch: number };
type Shapes = Record<string, number>;
export type Take = [string, number, number, string?];

/** the face while speaking (src/life.ts), as in tools/lipsync/eval.ts */
const SPEAKING: Weights = { mouthSmileLeft: 0.1, mouthSmileRight: 0.1, browInnerUp: 0.05 };
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** turns our eyeballs so each iris sits where his is in the picture; held while he blinks */
export function gazeOf(faces: Face[], bs: Array<Shapes | null>, poses: Pose[], cam: Camera, eyes: Array<{ c: number[]; r: number }>): Gaze[] {
  let last: Gaze = { yaw: 0, pitch: 0 };
  const raw = faces.map((f, i) => {
    const b = bs[i];
    if (!f || !b || (b.eyeBlinkLeft! + b.eyeBlinkRight!) / 2 > 0.5) return last;
    // MediaPipe's 473 is his left iris, 468 his right
    const at = eyes.map(({ c, r }, k) => {
      const p = lift(f[k ? 468 : 473]!, poses[i]!, cam, c[2]! + r);
      return [Math.asin(clamp((p[0] / 1000 - c[0]!) / r, -0.6, 0.6)), Math.asin(clamp((p[1] / 1000 - c[1]!) / r, -0.45, 0.45))] as const;
    });
    return (last = { yaw: (at[0]![0] + at[1]![0]) / 2, pitch: (at[0]![1] + at[1]![1]) / 2 });
  });
  return raw.map((_, i) => {
    const w = raw.slice(Math.max(0, i - 1), i + 2);
    return { yaw: w.reduce((s, g) => s + g.yaw, 0) / w.length, pitch: w.reduce((s, g) => s + g.pitch, 0) / w.length };
  });
}

/** his own movement over rest, per blendshape; frames without a face repeat the one before */
function overRest(bs: Array<Shapes | null>): Shapes[] {
  const rest = restShapes(bs);
  let last: Shapes = Object.fromEntries(Object.keys(rest).map((k) => [k, 0]));
  return bs.map((b) => (last = b ? Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Math.max(0, v - rest[k]!)])) : last));
}

/** whether the head has a morph key */
export type Has = (key: string) => boolean;

/** `w` as the head shows it: his blinks (from `his`) and gaze, and what the face rig adds */
export const finish = (w: Weights, his: Shapes, gaze: Gaze, has: Has, smile = smileOf(w)): Weights => {
  for (const k of ['eyeBlinkLeft', 'eyeBlinkRight']) w[k] = his[k] ?? 0;
  Object.assign(w, eyeLookMorphs(gaze.yaw, gaze.pitch));
  faceRig(w, smile, has('corrWorry'));
  return Object.fromEntries(Object.entries(w).filter(([, v]) => v > 1e-4).map(([k, v]) => [k, +clamp(v, 0, 1).toFixed(4)]));
};

export function driveCurves(bs: Array<Shapes | null>, gaze: Gaze[], has: Has): Weights[] {
  return overRest(bs).map((b, i) => finish(Object.fromEntries(Object.entries(b).filter(([k]) => !/^eyeLook/.test(k))), b, gaze[i]!, has));
}

/** when to start each recipe so that it lies best over his own performance of it (s) */
export function startOf(id: string, bs: Shapes[], times: number[], [, from, to]: Take): number {
  const e = findExpression(id)!;
  const like = bs.map((b) => Object.entries(e.weights).reduce((s, [k, v]) => s + v * (b[k] ?? 0), 0));
  const length = (Math.max(150, e.onsetMs) + e.holdMs + Math.max(350, e.releaseMs)) / 1000;
  let best = [from, -Infinity];
  for (let t = from - 1; t <= to; t += 0.1) {
    const [hold0, hold1] = [t + e.onsetMs / 1000, t + (e.onsetMs + e.holdMs) / 1000];
    // his strength inside the recipe's hold, against the rest of the window
    let on = 0, n = 0, off = 0, m = 0;
    times.forEach((x, i) => {
      if (x < from - 1 || x > to + 1) return;
      if (x >= hold0 && x <= hold1) { on += like[i]!; n++; } else if (x < t || x > t + length) { off += like[i]!; m++; }
    });
    const score = (n ? on / n : 0) - (m ? off / m : 0);
    if (score > best[1]! + 1e-9) best = [t, score];
  }
  return best[0]!;
}

export function driveLips(speech: Speech, bs: Array<Shapes | null>, times: number[], gaze: Gaze[], has: Has, takes: Take[] = [], profile = 'owyn', held: Held[] = []): Weights[] {
  const p = PROFILES[profile]!;
  const o: LipSyncOptions = { ...DEFAULT_LIPSYNC, ...p.options, profile: p, variation: 0, aligned: true, rig: rigOf(has) };
  const his = overRest(bs);
  const driver = new MouthDriver();
  const player = new ExpressionPlayer();
  const cues = takes.map((x) => ({ id: TAKE_IDS[x[0]]!, at: startOf(TAKE_IDS[x[0]]!, his, times, x) }));
  let t = times[0]! - 0.3;
  let expression: Weights = {};
  return times.map((until, i) => {
    while (t < until - 1e-6) {
      const h = Math.min(1 / 60, until - t);
      t += h;
      // at full measured strength: he posed them at full strength too
      while (cues.length && t >= cues[0]!.at) { const c = cues.shift()!; player.play(c.id, 1 / findExpression(c.id)!.level); }
      expression = player.update(h).morphs;
      driver.setTarget(lipWeights(speech.track, t, o, speech.env), o.smoothMs, !!p.flow);
      driver.step(h);
    }
    const w = { ...SPEAKING };
    for (const [k, v] of Object.entries(browMorphs(prosodyAt(speech.track, t, speech.env)))) w[k] = (w[k] ?? 0) + v;
    const smile = smileOf(w, expression);
    driver.combine(w, expression);
    for (const [k, v] of Object.entries(heldAt(held, until))) w[k] = Math.max(w[k] ?? 0, v);
    return finish(w, his[i]!, gaze[i]!, has, held.length ? smileOf(w) : smile);
  });
}
