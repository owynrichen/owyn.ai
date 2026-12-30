// The mirror-mode capture script (docs/art/mirror-capture.md): what each expression should move. Sides are the person's own.
import { otherSide } from '../../src/camera/mirror.ts';

/** `keys`: the ARKit values that make it up; `moves`: the measures (measure.py) that show it, best first; `noKey`: nothing in ARKit says it */
export type Item = { id: string; label: string; keys: string[]; moves: string[]; side?: 'L' | 'R'; noKey?: boolean };

const both = (k: string) => [`${k}Left`, `${k}Right`];
const lr = (m: string) => [`${m}L`, `${m}R`];
/** the left version and its mirror image */
const sided = (id: string, label: string, keys: string[], moves: string[]): Item[] => [
  { id: `${id}-left`, label: `${label}, left`, side: 'L', keys, moves },
  { id: `${id}-right`, label: `${label}, right`, side: 'R', keys: keys.map(otherSide), moves: moves.map((m) => (m.endsWith('L') ? `${m.slice(0, -1)}R` : m)) },
];

export const SCRIPT: Item[] = [
  ...sided('smirk', 'smirk', ['mouthSmileLeft', 'mouthDimpleLeft'], ['cornerOutL', 'cornerUpL', 'cheekUpL']),
  { id: 'smile', label: 'smile', keys: both('mouthSmile'), moves: [...lr('cornerOut'), ...lr('cornerUp')] },
  { id: 'wide-smile', label: 'wide smile', keys: [...both('mouthSmile'), ...both('mouthUpperUp')], moves: [...lr('cornerOut'), ...lr('cornerUp'), 'gap', ...lr('cheekUp')] },
  ...sided('brow', 'brow up', ['browOuterUpLeft'], ['browOutUpL', 'browInUpL']),
  { id: 'brows', label: 'both brows up', keys: ['browInnerUp', ...both('browOuterUp')], moves: [...lr('browOutUp'), ...lr('browInUp')] },
  { id: 'frown', label: 'frown', keys: both('browDown'), moves: [...lr('browInUp'), ...lr('browOutUp')] },
  ...sided('wink', 'wink', ['eyeBlinkLeft'], ['lidsL', 'cheekUpL']),
  { id: 'squint', label: 'squint', keys: both('eyeSquint'), moves: [...lr('lids'), ...lr('cheekUp')] },
  { id: 'nostrils', label: 'nostril flare', keys: [], moves: lr('nostrilOut'), noKey: true },
  ...sided('sneer', 'sneer', ['noseSneerLeft'], ['nostrilUpL', 'upperLipUpL', 'browInUpL']),
  { id: 'lip-bite', label: 'lower lip bitten', keys: ['mouthRollLower'], moves: ['lowerMid', ...lr('lowerLipUp'), 'chinUp'] },
  { id: 'upper-curl', label: 'upper lip curled up', keys: both('mouthUpperUp'), moves: ['upperMid', ...lr('upperLipUp'), 'gap', ...lr('nostrilUp')] },
  { id: 'lower-curl', label: 'lower lip curled out', keys: [...both('mouthLowerDown'), 'mouthShrugLower'], moves: ['lowerMid', ...lr('lowerLipUp'), 'gap'] },
  { id: 'lips-in', label: 'lips rolled in', keys: ['mouthRollLower', 'mouthRollUpper'], moves: ['upperMid', 'lowerMid', 'width'] },
  { id: 'cheek-puff', label: 'cheeks puffed', keys: ['cheekPuff'], moves: [...lr('cheekOut'), 'width'] },
  { id: 'fish', label: 'fish face', keys: ['mouthPucker', 'mouthFunnel'], moves: ['width', 'gap', ...lr('cheekOut')] },
  { id: 'pucker', label: 'pucker', keys: ['mouthPucker'], moves: ['width', ...lr('cornerOut')] },
  { id: 'kiss', label: 'kiss', keys: ['mouthPucker'], moves: ['width', ...lr('cornerOut')] },
  { id: 'mouth-left', label: 'mouth to the left', side: 'L', keys: ['mouthLeft'], moves: ['mouthSide', ...lr('cornerOut')] },
  { id: 'mouth-right', label: 'mouth to the right', side: 'R', keys: ['mouthRight'], moves: ['mouthSide', ...lr('cornerOut')] },
  { id: 'jaw-left', label: 'jaw to the left', side: 'L', keys: ['jawLeft'], moves: ['chinSide', 'mouthSide'] },
  { id: 'jaw-right', label: 'jaw to the right', side: 'R', keys: ['jawRight'], moves: ['chinSide', 'mouthSide'] },
  { id: 'jaw-forward', label: 'jaw forward', keys: ['jawForward'], moves: ['chinUp', 'lowerMid'] },
];

/** when a take holds what: `hold` seconds of an item (a `quick` one is the fast repeat); everything else is neutral or unlabelled */
export type Segment = { id: string; hold: [number, number]; quick?: boolean; note?: string };
export type Take = { video: string; csv?: string; csvOffset?: number; note?: string; neutral: Array<[number, number]>; segments: Segment[] };

export function checkTake(t: Take): string[] {
  const known = new Set(SCRIPT.map((i) => i.id));
  const wrong = t.segments.flatMap((s) => [...(known.has(s.id) ? [] : [`unknown item ${s.id}`]), ...(s.hold[1] > s.hold[0] ? [] : [`${s.id}: empty hold`])]);
  const missing = SCRIPT.filter((i) => !t.segments.some((s) => s.id === i.id && !s.quick)).map((i) => `not in the take: ${i.id}`);
  return [...wrong, ...missing, ...(t.neutral.length ? [] : ['no neutral stretch'])];
}
