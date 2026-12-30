// The mirror-mode capture (docs/art/mirror-capture.md) as an overlay clip: he holds one expression after another, and the
// `lips` way answers each with the head's own key for it, full on. Pure.
import { SCRIPT, type Take as Capture } from '../mirror/script.ts';
import type { Has, Take, Weights } from './drive.ts';

/** keys ARKit has no name for (tools/blender/expr_keys.py, b16 on); a head without them gets the script's nearest ARKit keys */
const OWN: Record<string, string[]> = {
  'smirk-left': ['mouthSmirkLeft'], 'smirk-right': ['mouthSmirkRight'], nostrils: ['noseFlareLeft', 'noseFlareRight'], 'lip-bite': ['lipBite'],
  'upper-curl': ['lipCurlUpper'], 'lower-curl': ['lipCurlLower'], 'lips-in': ['lipRollUpper', 'lipRollLower'], fish: ['mouthPucker', 'mouthFunnel', 'cheekSuckLeft', 'cheekSuckRight'],
};
/** s to reach a held expression, and to leave it */
const EASE = 0.2;

export type Held = { keys: string[]; from: number; to: number };

export const heldOf = (c: Capture, has: Has): Held[] => c.segments.map(({ id, hold: [from, to] }) => {
  const own = OWN[id];
  return { keys: own?.every(has) ? own : SCRIPT.find((i) => i.id === id)!.keys, from, to };
});

export const takesOf = (c: Capture): Take[] => c.segments.map(({ id, hold, quick }) => [`${SCRIPT.find((i) => i.id === id)!.label}${quick ? ' (quick)' : ''}`, ...hold]);

/** the held expression at t */
export function heldAt(held: Held[], t: number): Weights {
  const w: Weights = {};
  for (const h of held) {
    const e = Math.max(0, Math.min(1, 1 - Math.max(h.from - t, t - h.to) / EASE));
    if (e > 0) for (const k of h.keys) w[k] = Math.max(w[k] ?? 0, e);
  }
  return w;
}
