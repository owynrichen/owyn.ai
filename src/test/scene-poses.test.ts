// @vitest-environment jsdom
// Every scene's pose on the real body in its real clothes, run through time: no leg goes into the other, nothing under a shirt or
// jacket comes through it, the hands lie on what they rest on, and no arm jumps (docs/art/scene-poses.md, "Checks").
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('three', async (load) => {
  const fake = await import('./fake-webgl');
  return { ...(await load<object>()), WebGLRenderer: fake.FakeRenderer, PMREMGenerator: fake.FakePMREM };
});

import { fine, jump, part, Skin } from '../../tools/body/clash';
import type { V } from '../../tools/wardrobe/fit';
import { clip } from '../../tools/wardrobe/geo';
import { through } from '../../tools/wardrobe/through';
import { POSE_DEFS } from '../pose';
import { ROOM_WEAR } from '../wardrobe';
import { stage, type Stage } from './stage';

let s: Stage;
beforeAll(async () => void (s = await stage()), 120_000);
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** face mm one leg may press into the other (cloth and flesh give), and share of a garment's front that may have something in front of it */
const PRESS = 12, SHOWS = 0.01;
/** face mm one thigh may press into the other where a knee lies over a knee: flesh gives a good deal there, a shin or a foot doesn't */
const THIGHS = 40;
/** below this much of the hip joint the legs are apart */
const HIP = 170;
/** the clown's trousers are two balloons wide: they meet, and nobody minds */
const BAGGY = new Set(['circus']);

const LOWER = /trousers|chinos|jeans|breeches|shoes|boots|sneakers/;
const dist = (a: V, b: V) => Math.hypot(...a.map((v, k) => v - b[k]!));

/** how deep one leg is in the other, mm: thigh in thigh, and anything with a shin or a foot in it */
function legs() {
  const all = s.skinned((_, group) => LOWER.test(group));
  const [l, r] = (['L', 'R'] as const).map((side) => {
    const hip = s.joint(`thigh${side}`);
    return part(all, (i) => all.bones[i]!.endsWith(side) && dist(all.P[i]!, hip) > HIP);
  }) as [ReturnType<typeof part>, ReturnType<typeof part>];
  const most = { thighs: 0, other: 0 };
  for (const [a, b] of [[l, r], [r, l]] as const) {
    const skin = new Skin(b);
    for (const i of new Set(a.F.flat())) {
      const at = skin.near(a.P[i]!);
      if (!at) continue;
      const k = all.bones[i]!.startsWith('thigh') && all.bones[at.i]!.startsWith('thigh') ? 'thighs' : 'other';
      most[k] = Math.max(most[k], -at.height);
    }
  }
  return most;
}

/** the most of what hangs over the belt that belt, buckle or waistband comes through. (Sitting, only belt and buckle: a raised thigh is in front of the hem, as it should be.) */
function waist(seated = false) {
  const near = (m: ReturnType<Stage['meshes']>) => clip(m, (p) => Math.min(p[1] + 700, -480 - p[1], 200 - Math.abs(p[0])));
  const over = near(s.meshes((n, g) => n === 'shirt' || /^(overshirt|jacket|shirt|doublet|coat-royal$)/.test(g)));
  const under = near(s.meshes((n, g) => /trousers|chinos|jeans|breeches/.test(g) && !/seams|stitching|creases/.test(n) && !(seated && /_(hi|lo)$/.test(n))));
  return !under.F.length ? 0 : Math.max(...[-45, 0, 45].map((yaw) => through(under, over, yaw, 0, 2)));
}

/** the hands that rest on something: their pose's way of resting, the side, what they lie on */
const RESTING: Record<string, Array<[side: 'L' | 'R', on: 'props' | RegExp]>> = {
  study: [['L', 'props'], ['R', 'props']],
  musicstudio: [['L', 'props'], ['R', /chinos/]],
};
/** the lowest the palm is over what is under it, and how deep any of the hand is in it, mm */
function lies(side: 'L' | 'R', on: 'props' | RegExp) {
  const hand = s.skinned((n) => n.startsWith('hands')), wrist = s.joint(`hand${side}`);
  const set = s.pieces((n, g) => (on === 'props' ? g === on : on.test(g) && /_(hi|lo)$/.test(n)));
  const skins = set.map((m) => clip(m.F.length > 9000 ? m : fine(m), (p) => 280 - dist(p, wrist))).filter((m) => m.F.length).map((m) => new Skin(m));
  const over = (p: V) => Math.min(70, ...skins.map((k) => k.height(p) ?? 70));
  const of = (re: RegExp) => Math.min(...hand.P.filter((_, i) => re.test(hand.bones[i]!) && hand.bones[i]!.endsWith(side)).map(over));
  return { palm: of(/^hand/), deep: -of(/^(hand|thumb|index|middle|ring|pinky)/) };
}

describe('scene poses through time', { timeout: 240_000 }, () => {
  it.each(Object.keys(POSE_DEFS))('%s', async (scene) => {
    await s.set(scene);
    // (the props' own models)
    await new Promise((r) => setTimeout(r, 1000));
    const paths: Record<string, V[]> = {};
    const follow = () => { for (const j of ['handL', 'handR', 'forearmL', 'forearmR']) (paths[j] ??= []).push(s.joint(j)); };
    s.rest(0);
    s.run(3, undefined, 60);
    for (const [side, on] of RESTING[scene] ?? []) {
      const at = lies(side, on);
      expect(at.palm, `${side} palm over its rest`).toBeLessThan(6);
      expect(at.deep, `${side} hand in its rest`).toBeLessThan(6);
    }
    for (let i = 0; i < 6; i++) {
      if (i === 4) s.talk(3);
      s.run(5, follow, 60);
      if (!BAGGY.has(scene)) {
        const { thighs, other } = legs();
        expect(other, `leg in leg, ${i}`).toBeLessThan(PRESS);
        expect(thighs, `thigh in thigh, ${i}`).toBeLessThan(scene === 'study' ? THIGHS : PRESS);
      }
      expect(waist(POSE_DEFS[scene]!.seated), `waist through what covers it, ${i}`).toBeLessThan(SHOWS);
    }
    for (const [j, path] of Object.entries(paths)) expect(jump(path), `${j} jumps`).toBeLessThan(10);
  });

  // (cloth is hung last here: making its bones draws random numbers, which would change what the runs above do)
  it.each(['default', 'study', 'musicstudio', 'bridge', 'royal', 'circus'])('nothing comes through at the waist with cloth on: %s', async (scene) => {
    await s.set(scene);
    s.avatar.setCloth(true);
    for (let i = 0; i < 2; i++) {
      s.run(6);
      expect(s.avatar.cloths().length).toBeGreaterThan(0);
      expect(waist(POSE_DEFS[scene]!.seated), scene).toBeLessThan(SHOWS);
    }
    s.avatar.setCloth(false);
  });

  it.each(['tshirt', 'casual', 'suit', 'suit-open', 'flight', 'bridge'])('nothing comes through at the waist in %s, standing and sitting', async (outfit) => {
    for (const scene of ['default', 'musicstudio']) {
      if ((ROOM_WEAR[scene]?.outfit ?? 'tshirt') === outfit) continue;
      await s.set(scene, { wear: { outfit } });
      for (let i = 0; i < 2; i++) {
        s.run(6);
        expect(waist(POSE_DEFS[scene]!.seated), scene).toBeLessThan(SHOWS);
      }
    }
  });
});
