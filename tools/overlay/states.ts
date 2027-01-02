// The faces of the States view (docs/architecture/lipsync-spec.md 5.3): what each one is on our head, how to tell where he makes it in
// a clip, and what is compared. Pure.
import type { Has, Weights } from './drive.ts';
import { MEASURES, type Measure, type Measures } from './measure.ts';

export type Zoom = 'face' | 'mouth' | 'eyes';
export type State = {
  id: string; label: string; group: 'Sounds' | 'Smiles' | 'Brows' | 'Eyes' | 'Lips' | 'Cheeks and nose' | 'Jaw' | 'At rest'; zoom: Zoom;
  /** our head's keys, full on; `old`: for a head without them. The jaw is fitted on its own where the lips may part */
  keys: string[]; old?: string[]; jaw?: boolean;
  /** what it moves, and so what strength is matched on; empty: the front view can't tell, so it is shown full on */
  moves: Measure[];
  /** shown at this strength instead of full on, where nothing is matched (no face is found in a picture of one eye) */
  at?: number;
  /** its name in the mirror-mode capture (tools/mirror/script.ts): there his label decides, not `score` */
  item?: string;
  /** found where he says one of these in the reading (ARPAbet, no stress) */
  sounds?: string[];
  /** how much a frame is this face, from his movement (mm); under `min` it isn't. Without it only labelled takes count */
  score?: (m: Measures) => number; min?: number;
  /** pictures of the eyes, one eye or the nose only, larger; the nose from photos where he is turned */
  close?: 'eyes' | 'eye-left' | 'eye-right' | 'nose';
};

const both = (k: string) => [`${k}Left`, `${k}Right`];
const smile = (m: Measures) => (m.cornerUp + m.cornerOut) / 2;
const shut = (m: Measures) => Math.max(0, m.lipGap - 0.8);
/** what a face shouldn't do as well */
const calm = (m: Measures) => 0.5 * (Math.abs(m.lipGap) + Math.abs(smile(m)));

/** lids about halfway down (they travel 5 mm) */
const halfway = (m: Measures) => 2.5 - Math.abs(m.lids + 2.5) - calm(m);

export const STATES: State[] = [
  { id: 'rest', label: 'Face at rest', group: 'At rest', zoom: 'face', keys: [], moves: [] },
  { id: 'eyes', label: 'Eyes at rest, close up', group: 'At rest', zoom: 'eyes', keys: [], moves: [], close: 'eyes' },
  { id: 'eye-left', label: 'Your left eye, close up', group: 'At rest', zoom: 'eyes', keys: [], moves: [], close: 'eye-left' },
  { id: 'eye-right', label: 'Your right eye, close up', group: 'At rest', zoom: 'eyes', keys: [], moves: [], close: 'eye-right' },
  { id: 'nose', label: 'Nose from the side, close up', group: 'At rest', zoom: 'face', keys: [], moves: [], close: 'nose' },
  { id: 'smile', label: 'Smile', group: 'Smiles', zoom: 'mouth', keys: both('mouthSmile'), old: [], jaw: true, moves: ['cornerOut', 'cornerUp', 'width', 'lipGap'], item: 'smile', score: (m) => smile(m) - 0.5 * Math.abs(m.lipGap - 4), min: 2.5 },
  { id: 'grin', label: 'Widest grin', group: 'Smiles', zoom: 'mouth', keys: [...both('mouthSmile'), ...both('mouthUpperUp'), ...both('mouthLowerDown')], jaw: true, moves: ['cornerOut', 'cornerUp', 'width', 'lipGap', 'upperLip'], item: 'wide-smile', score: (m) => smile(m) + 0.4 * m.lipGap, min: 6 },
  { id: 'shut-smile', label: 'Tight-lipped smile', group: 'Smiles', zoom: 'mouth', keys: both('mouthSmile'), moves: ['cornerOut', 'cornerUp', 'width', 'upperLip'], score: (m) => smile(m) - 3 * shut(m), min: 2.2 },
  { id: 'smirk-left', label: 'Smirk, your left', group: 'Smiles', zoom: 'mouth', keys: ['mouthSmirkLeft'], old: ['mouthSmileLeft', 'mouthDimpleLeft'], moves: ['cornerSkew', 'cornerUp', 'lipGap'], item: 'smirk-left', score: (m) => m.cornerSkew - 2 * shut(m), min: 2 },
  { id: 'smirk-right', label: 'Smirk, your right', group: 'Smiles', zoom: 'mouth', keys: ['mouthSmirkRight'], old: ['mouthSmileRight', 'mouthDimpleRight'], moves: ['cornerSkew', 'cornerUp', 'lipGap'], item: 'smirk-right', score: (m) => -m.cornerSkew - 2 * shut(m), min: 2 },
  { id: 'frown', label: 'Frown', group: 'Brows', zoom: 'eyes', keys: both('browDown'), moves: ['browIn', 'browOut'], item: 'frown', score: (m) => -m.browIn - calm(m), min: 1.5 },
  { id: 'brows', label: 'Both brows up', group: 'Brows', zoom: 'eyes', keys: ['browInnerUp', ...both('browOuterUp')], moves: ['browIn', 'browOut'], item: 'brows', score: (m) => (m.browIn + m.browOut) / 2 - 0.5 * calm(m), min: 3 },
  { id: 'brow-left', label: 'One brow up, your left', group: 'Brows', zoom: 'eyes', keys: ['browOuterUpLeft'], moves: ['browOut'], item: 'brow-left' },
  { id: 'brow-right', label: 'One brow up, your right', group: 'Brows', zoom: 'eyes', keys: ['browOuterUpRight'], moves: ['browOut'], item: 'brow-right' },
  { id: 'blink', label: 'Eyes shut', group: 'Eyes', zoom: 'eyes', keys: both('eyeBlink'), moves: [], score: (m) => -m.lids - calm(m), min: 2.5 },
  { id: 'blink-left', label: 'Shut, your left, close up', group: 'Eyes', zoom: 'eyes', keys: both('eyeBlink'), moves: [], score: (m) => -m.lids - calm(m), min: 2.5, close: 'eye-left' },
  { id: 'blink-right', label: 'Shut, your right, close up', group: 'Eyes', zoom: 'eyes', keys: both('eyeBlink'), moves: [], score: (m) => -m.lids - calm(m), min: 2.5, close: 'eye-right' },
  { id: 'half-left', label: 'Halfway through a blink, your left', group: 'Eyes', zoom: 'eyes', keys: both('eyeBlink'), moves: [], at: 0.5, score: halfway, min: 1.5, close: 'eye-left' },
  { id: 'half-right', label: 'Halfway through a blink, your right', group: 'Eyes', zoom: 'eyes', keys: both('eyeBlink'), moves: [], at: 0.5, score: halfway, min: 1.5, close: 'eye-right' },
  { id: 'squint', label: 'Squint', group: 'Eyes', zoom: 'eyes', keys: both('eyeSquint'), moves: ['lids'], item: 'squint' },
  { id: 'wide', label: 'Eyes wide', group: 'Eyes', zoom: 'eyes', keys: both('eyeWide'), moves: ['lids'], score: (m) => m.lids - 0.5 * calm(m), min: 1.2 },
  { id: 'wink-left', label: 'Wink, your left', group: 'Eyes', zoom: 'eyes', keys: ['eyeBlinkLeft'], moves: [], item: 'wink-left' },
  { id: 'wink-right', label: 'Wink, your right', group: 'Eyes', zoom: 'eyes', keys: ['eyeBlinkRight'], moves: [], item: 'wink-right' },
  { id: 'lip-bite', label: 'Lower lip bitten', group: 'Lips', zoom: 'mouth', keys: ['lipBite'], old: ['mouthRollLower'], moves: [], item: 'lip-bite' },
  { id: 'lips-in', label: 'Lips rolled in', group: 'Lips', zoom: 'mouth', keys: ['lipRollUpper', 'lipRollLower'], old: ['mouthRollUpper', 'mouthRollLower'], moves: [], item: 'lips-in' },
  { id: 'upper-curl', label: 'Upper lip curled', group: 'Lips', zoom: 'mouth', keys: ['lipCurlUpper'], old: both('mouthUpperUp'), moves: ['upperLip', 'lipGap'], item: 'upper-curl' },
  { id: 'lower-curl', label: 'Lower lip curled', group: 'Lips', zoom: 'mouth', keys: ['lipCurlLower'], old: ['mouthShrugLower'], moves: ['lowerLip', 'lipGap'], item: 'lower-curl' },
  { id: 'pucker', label: 'Pucker', group: 'Lips', zoom: 'mouth', keys: ['mouthPucker'], moves: ['width', 'lipGap'], item: 'pucker', score: (m) => -m.width - 1.5 * shut(m), min: 5 },
  { id: 'mouth-left', label: 'Mouth to your left', group: 'Lips', zoom: 'mouth', keys: ['mouthLeft'], moves: [], item: 'mouth-left' },
  { id: 'mouth-right', label: 'Mouth to your right', group: 'Lips', zoom: 'mouth', keys: ['mouthRight'], moves: [], item: 'mouth-right' },
  { id: 'cheek-puff', label: 'Cheeks puffed', group: 'Cheeks and nose', zoom: 'face', keys: ['cheekPuff'], moves: [], item: 'cheek-puff' },
  { id: 'fish', label: 'Fish face', group: 'Cheeks and nose', zoom: 'face', keys: ['mouthPucker', 'mouthFunnel', ...both('cheekSuck')], old: ['mouthPucker', 'mouthFunnel'], moves: ['width', 'lipGap'], item: 'fish' },
  { id: 'nostrils', label: 'Nostrils flared', group: 'Cheeks and nose', zoom: 'face', keys: both('noseFlare'), old: [], moves: [], item: 'nostrils' },
  { id: 'sneer-left', label: 'Sneer, your left', group: 'Cheeks and nose', zoom: 'face', keys: ['noseSneerLeft'], moves: [], item: 'sneer-left' },
  { id: 'sneer-right', label: 'Sneer, your right', group: 'Cheeks and nose', zoom: 'face', keys: ['noseSneerRight'], moves: [], item: 'sneer-right' },
  { id: 'sound-pp', label: 'p, b, m', group: 'Sounds', zoom: 'mouth', keys: ['viseme_PP'], moves: [], sounds: ['P', 'B', 'M'] },
  { id: 'sound-ff', label: 'f, v', group: 'Sounds', zoom: 'mouth', keys: ['viseme_FF'], moves: [], sounds: ['F', 'V'] },
  { id: 'sound-ch', label: 'ch, sh', group: 'Sounds', zoom: 'mouth', keys: ['viseme_CH'], moves: ['width', 'lipGap'], sounds: ['CH', 'SH', 'JH', 'ZH'] },
  { id: 'sound-aa', label: 'ah', group: 'Sounds', zoom: 'mouth', keys: ['viseme_aa'], moves: ['lipGap', 'chin'], sounds: ['AA', 'AH'] },
  { id: 'sound-ou', label: 'oo, w', group: 'Sounds', zoom: 'mouth', keys: ['viseme_U'], moves: ['width', 'lipGap'], sounds: ['UW', 'W'] },
  { id: 'jaw-open', label: 'Mouth at its most open', group: 'Jaw', zoom: 'mouth', keys: ['jawOpen'], moves: ['chin', 'lipGap', 'lowerLip'], score: (m) => m.lipGap - 0.4 * Math.abs(smile(m)), min: 7 },
  { id: 'jaw-left', label: 'Jaw to your left', group: 'Jaw', zoom: 'face', keys: ['jawLeft'], moves: [], item: 'jaw-left' },
  { id: 'jaw-right', label: 'Jaw to your right', group: 'Jaw', zoom: 'face', keys: ['jawRight'], moves: [], item: 'jaw-right' },
  { id: 'jaw-forward', label: 'Jaw forward', group: 'Jaw', zoom: 'face', keys: ['jawForward'], moves: [], item: 'jaw-forward' },
];

/** the frame of `from`..`to` that is most this face; each counts with its neighbours, so one misread frame can't win */
export function bestFrame(s: State, mm: Array<Measures | null>, from = 0, to = mm.length - 1): { frame: number; score: number } | null {
  let best: { frame: number; score: number } | null = null;
  const score = s.score ?? ((m: Measures) => s.moves.reduce((a, k) => a + Math.abs(m[k]), 0));
  for (let i = Math.max(0, from); i <= Math.min(mm.length - 1, to); i++) {
    const near = [i - 1, i, i + 1].flatMap((k) => (mm[k] ? [score(mm[k]!)] : []));
    // in mid-blink only where the eyes are the subject
    if (!mm[i] || near.length < 3 || (s.group !== 'Eyes' && mm[i]!.lids < -3.5)) continue;
    const [a, b] = near.sort((x, y) => x - y) as [number, number];
    const v = (a + b) / 2;
    if (!best || v > best.score) best = { frame: i, score: v };
  }
  return best;
}

export const keysOf = (s: State, has: Has) => (!s.keys.every(has) && s.old?.length ? s.old : s.keys);

/** strengths tried, and jaw openings where the lips may part */
export const STEPS = [0.2, 0.35, 0.5, 0.65, 0.8, 0.9, 1];
export const JAWS = [0, 0.08, 0.16, 0.25, 0.35, 0.5];
export const mix = (s: State, has: Has, strength: number, jaw = 0): Weights => {
  const w: Weights = Object.fromEntries(keysOf(s, has).filter(has).map((k) => [k, strength]));
  if (jaw) w.jawOpen = Math.max(w.jawOpen ?? 0, jaw);
  return w;
};

/** how far apart two movements are over what a face moves (mm, rms) */
export const apart = (s: State, his: Measures, ours: Measures) => Math.sqrt(s.moves.reduce((a, k) => a + (his[k] - ours[k]) ** 2, 0) / (s.moves.length || 1));
/** index of the closest of `tries`; the weaker one when two are alike */
export const closest = (s: State, his: Measures, tries: Array<Measures | null>) =>
  tries.reduce((b, m, i) => (m && (!tries[b] || apart(s, his, m) < apart(s, his, tries[b]!) - 0.05) ? i : b), 0);

/** One of his pictures of a face and ours beside it. Files are relative to the page's folder of pictures. */
export type Shot = {
  source: string; title: string;
  /** s in the clip, and which clip, to open it in the player */
  clip?: string; t?: number; word?: string;
  size: [number, number];
  /** px in the picture: both mouth corners, both outer eye corners */
  mouth: [number, number, number, number]; eyes: [number, number, number, number];
  his: string;
  heads: Array<{ head: string; skin?: string; clay: string; strength: number | null; jaw: number }>;
  /** [what, his, one per head], mm from rest */
  mm: Array<[Measure, number, ...number[]]>;
};
export type StateData = Pick<State, 'id' | 'label' | 'group' | 'zoom'> & { shots: Shot[]; note?: string };
export type StatesData = { heads: string[]; states: StateData[]; /** the folder the pictures are in, from the page */ dir: string };

const r1 = (x: number) => Math.round(x * 10) / 10;
/** every measure he moves by over 0.7 mm or one of ours misses by over 1, largest miss of the last head first */
export function rows(his: Measures, ours: Measures[], use: readonly Measure[] = MEASURES): Shot['mm'] {
  return use.filter((k) => Math.abs(his[k]) > 0.7 || ours.some((o) => Math.abs(o[k] - his[k]) > 1))
    .sort((a, b) => Math.abs(ours.at(-1)![b] - his[b]) - Math.abs(ours.at(-1)![a] - his[a])).map((k) => [k, r1(his[k]), ...ours.map((o) => r1(o[k]))]);
}

/** turned this far (deg) from the camera, to his left */
export const yawOf = (R: number[][]) => (Math.atan2(R[0]![2]!, -R[2]![2]!) * 180) / Math.PI;
