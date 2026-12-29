// Drunk mode's body layer (docs/architecture/client.md, Drunk mode): a slow sway added on top of the head pose, which
// the body and hands follow. It touches no bone, so it works with any rig.
import { noise } from './life';

const DEG = Math.PI / 180;

/** `k`: how drunk, 0..1 (eased in by the caller); zero with reduced motion. */
export function drunkSway(t: number, k: number) {
  const a = Math.sin(t * 1.1) * 0.75 + noise(t * 0.6, 11) * 0.5;
  // the head lolls on its own, slower than the sway
  const loll = Math.sin(t * 0.47 + 2) * 0.6 + noise(t * 0.3, 14) * 0.6;
  return {
    /** metres sideways */
    x: a * 0.019 * k,
    roll: -(a * 3.5 + loll * 2.5) * DEG * k,
    yaw: noise(t * 0.45, 12) * 4.5 * DEG * k,
    pitch: (noise(t * 0.5, 13) * 3 + loll * 1.5) * DEG * k,
  };
}
