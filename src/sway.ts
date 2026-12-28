// Drunk mode's body layer (docs/architecture/client.md, Drunk mode): a slow sway added on top of the head pose, which
// the body and hands follow. It touches no bone, so it works with any rig.
import { noise } from './life';

const DEG = Math.PI / 180;

/** `k`: how drunk, 0..1 (eased in by the caller); zero with reduced motion. */
export function drunkSway(t: number, k: number) {
  const a = Math.sin(t * 1.1) * 0.75 + noise(t * 0.6, 11) * 0.5;
  return {
    /** metres sideways */
    x: a * 0.012 * k,
    roll: -a * 3 * DEG * k,
    yaw: noise(t * 0.45, 12) * 2.5 * DEG * k,
    pitch: noise(t * 0.5, 13) * 2 * DEG * k,
  };
}
