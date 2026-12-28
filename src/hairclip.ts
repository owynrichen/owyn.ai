// Where hair is covered and therefore not drawn: under a hat's crown (a plane), inside a headset's cups (balls) and under
// its band (a slab). The hair shaders test each fragment (docs/art/wardrobe.md, "Hats and hair"), so wind, springs and
// curls go on as they are on what shows, and nothing pokes through. All in view space, set each frame (src/wear.ts).
import * as THREE from 'three';

export const clipUniforms = () => ({
  hairClipPlane: { value: new THREE.Vector4(0, 0, 0, 1e9) }, // covered where dot(n, p) > d
  hairClipBalls: { value: [new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)] }, // centre, radius (0 = none); a bare Vector4 has w = 1
  hairClipSlabZ: { value: new THREE.Vector4() }, // the head's z axis, its offset
  hairClipSlabY: { value: new THREE.Vector4(0, 0, 0, 0) }, // the head's y axis, the least height
  hairClipSlabW: { value: 0 }, // half width (0 = none)
});
export type ClipUniforms = ReturnType<typeof clipUniforms>;

export const HAIR_CLIP_PARS = /* glsl */ `
uniform vec4 hairClipPlane;
uniform vec4 hairClipBalls[2];
uniform vec4 hairClipSlabZ;
uniform vec4 hairClipSlabY;
uniform float hairClipSlabW;
bool hairCovered(vec3 p) {
  if (dot(hairClipPlane.xyz, p) > hairClipPlane.w) return true;
  for (int i = 0; i < 2; i++) if (distance(p, hairClipBalls[i].xyz) < hairClipBalls[i].w) return true;
  return abs(dot(hairClipSlabZ.xyz, p) - hairClipSlabZ.w) < hairClipSlabW && dot(hairClipSlabY.xyz, p) > hairClipSlabY.w;
}
`;
export const HAIR_CLIP = 'if (hairCovered(-vViewPosition)) discard;\n';

/** A hat's cover in head space (mm from between the eyes), as tools/wardrobe/headitems.ts writes it. */
export type Clip = { plane?: number[]; balls?: number[][]; slab?: number[] };

/**
 * Sets the uniforms: `view` takes head space (metres at rest) to view space (rigid), `eyeMid` and `unit` take the clip's mm
 * into head space. Null: nothing is covered.
 */
export function setClip(u: ClipUniforms, clip: Clip | null, view: THREE.Matrix4, eyeMid: THREE.Vector3, unit: number) {
  const p = new THREE.Vector3(), n = new THREE.Vector3(), t = new THREE.Vector3().setFromMatrixPosition(view);
  const dir = (x: number, y: number, z: number, out: THREE.Vector3) => out.set(x, y, z).transformDirection(view);
  if (clip?.plane) {
    const [x, y, z, d] = clip.plane as [number, number, number, number];
    dir(x, y, z, n);
    u.hairClipPlane.value.set(n.x, n.y, n.z, d * unit + x * eyeMid.x + y * eyeMid.y + z * eyeMid.z + n.dot(t));
  } else u.hairClipPlane.value.set(0, 0, 0, 1e9);
  u.hairClipBalls.value.forEach((v, i) => {
    const b = clip?.balls?.[i];
    if (!b) return v.set(0, 0, 0, 0);
    p.set(b[0]!, b[1]!, b[2]!).multiplyScalar(unit).add(eyeMid).applyMatrix4(view);
    v.set(p.x, p.y, p.z, b[3]! * unit);
  });
  const s = clip?.slab;
  u.hairClipSlabW.value = s ? ((s[1]! - s[0]!) / 2) * unit : 0;
  if (!s) return;
  dir(0, 0, 1, n);
  u.hairClipSlabZ.value.set(n.x, n.y, n.z, eyeMid.z + ((s[0]! + s[1]!) / 2) * unit + n.dot(t));
  dir(0, 1, 0, n);
  u.hairClipSlabY.value.set(n.x, n.y, n.z, eyeMid.y + s[2]! * unit + n.dot(t));
}
