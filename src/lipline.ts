// Contact shade along the line where the lips meet, and in the corners. The baked AO can't have it: its grid is coarser
// than the line, and it is baked with one pose while the lips part and meet all the time. So: how near each vertex is to
// the line, once per head, and per frame how nearly shut the mouth is.
import * as THREE from 'three';

/** how fast the shade fades from the line (mm at 60 mm between the eyes) */
const FADE = 1.9;

/**
 * Per vertex (nearness to the lip line 0..1, how much of a corner it is 0..1); null on a head without lip keys. The line is
 * where lip vertices that the jaw carries lie against ones it doesn't.
 */
export function lipLine(head: THREE.Mesh, ipd: number): Float32Array | null {
  const pos = head.geometry.getAttribute('position');
  const key = (k: string) => head.geometry.morphAttributes.position?.[head.morphTargetDictionary?.[k] ?? -1];
  const shut = key('lipClosed'), jaw = key('jawOpen');
  if (!shut || !jaw || !(ipd > 0)) return null;
  const mm = ipd / 60;
  let far = 0;
  for (let i = 0; i < pos.count; i++) far = Math.max(far, -jaw.getY(i));
  const P = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i).divideScalar(mm);
  const upper: THREE.Vector3[] = [], lower: THREE.Vector3[] = [];
  for (let i = 0; i < pos.count; i++) {
    if (Math.hypot(shut.getX(i), shut.getY(i), shut.getZ(i)) < 0.2 * mm) continue;
    (-jaw.getY(i) < 0.2 * far ? upper : lower).push(P(i));
  }
  const near = (a: THREE.Vector3[], b: THREE.Vector3[]) => a.filter((p) => b.some((q) => p.distanceToSquared(q) < 1.7));
  const seam = [...near(upper, lower), ...near(lower, upper)];
  if (!seam.length) return null;
  const xs = seam.map((p) => p.x);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [mid, half] = [(x0 + x1) / 2, (x1 - x0) / 2 || 1];
  const out = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const p = P(i);
    if (p.x < x0 - 6 || p.x > x1 + 6) continue;
    let d = Infinity;
    for (const q of seam) d = Math.min(d, p.distanceToSquared(q));
    if (d > 36) continue;
    out[2 * i] = Math.exp(-d / (FADE * FADE));
    out[2 * i + 1] = THREE.MathUtils.smoothstep(Math.abs(p.x - mid) / half, 0.74, 1);
  }
  return out;
}

/** 0 (wide open) .. 1 (shut, or the upper lip lying over the lower one) for the face's weights */
export function lipsMeet(w: Record<string, number>): number {
  const shut = Math.min(1, w.lipClosed ?? 0);
  const open = (w.jawOpen ?? 0) * (1 - shut) + 0.12 * ((w.lipUpperUp ?? 0) + (w.lipLowerDown ?? 0)) - 0.08 * (w.lipCover ?? 0);
  return Math.max(1 - THREE.MathUtils.smoothstep(open, 0.02, 0.2), 0.75 * Math.min(1, w.lipArch ?? 0));
}

/** in the surface stage, after the wrinkles: the corners keep their shade however open the mouth is */
export const LIP_LINE_SURFACE = /* glsl */ `
#ifdef SKIN_AO
{
  float line = 1.0 - 0.55 * vLipLine.x * mix( skinLipsMeet, 1.0, vLipLine.y );
  skinGroove *= line;
  skinCavity *= line;
}
#endif
`;
