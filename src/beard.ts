import { HAIR_CLIP, HAIR_CLIP_PARS } from './hairclip';
import * as THREE from 'three';
import { beardAt, greyAt, PLACE, placeVertices, type HairLook } from './hairlook';
import { eyeMid } from './strands';
import { WIND_GLSL } from './wind';

/*
 * Beard fur shells (owyn-9ah.29, head-owyn-a8b+; docs/architecture/client.md § Hair). The head GLB carries per-vertex
 * `_beard` (density 0..1, also scales the length: stubble at the edges) and `_beardflow` (unit growth direction, model space) on the `head` mesh (tools/blender/head_a4_hair.py SHELLS). The
 * shells are the head's own beard triangles drawn N times in one instanced draw, each instance pushed out along the
 * morphed normal and combed along the flow, so they follow every face key for free and cost no GLB bytes. A hashed
 * strand grid (~0.25 mm cells on the skin: present or not by density, a length, a round section thinning toward the
 * tip) decides which fragments are hair; the same cell in every shell is the same strand. Colour from the beard / grey melanin (src/hair.ts).
 * b2+ (owyn-9ah.56): an optional `_beardlen` (m per vertex, tools/blender/head_a4_hair.py SHELL_LEN) sets the strand
 * length for a beard with volume (8 mm, tapered at the edges and lips); the shell count scales with the longest strand
 * so the layers stay ~0.4 mm apart, and the root occlusion deepens with the length. Without it: LEN x density ramp.
 * Length, density and grey patches follow src/hairlook.ts through the `shellMod` attribute (setLook).
 */

/** Shell count per quality tier (0 = off). */
export const SHELLS_BY_TIER = { high: 12, mid: 8, low: 3 } as const;
const LEN = 0.0045; // m, at full density
const TILE = 0.012; // m of skin per UV-rescale unit
const CELLS = 48; // strand cells per TILE: 0.25 mm
const CLUMP = 8; // strand cells per clump-noise cell (~2 mm), deep coats only
/** Builds the shell mesh as a child of `head` (same space, shared morph influences). Null without `_beard`. */
export function makeBeardShells(head: THREE.Mesh, uniforms: Record<string, THREE.IUniform>) {
  const g = head.geometry;
  const dens = g.getAttribute('_beard');
  const uv = g.getAttribute('uv');
  if (!dens || !g.getAttribute('_beardflow') || !uv || !g.index) return null;
  const idx = g.index;
  const pos = g.getAttribute('position');
  const tris: number[] = [];
  let uvA = 0, posA = 0;
  const pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3();
  for (let t = 0; t < idx.count; t += 3) {
    const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2);
    if (dens.getX(a) <= 0 && dens.getX(b) <= 0 && dens.getX(c) <= 0) continue;
    tris.push(a, b, c);
    pa.fromBufferAttribute(pos, a);
    pb.fromBufferAttribute(pos, b).sub(pa);
    pc.fromBufferAttribute(pos, c).sub(pa);
    posA += pb.cross(pc).length() / 2;
    const ux = uv.getX(b) - uv.getX(a), uy = uv.getY(b) - uv.getY(a), vx = uv.getX(c) - uv.getX(a), vy = uv.getY(c) - uv.getY(a);
    uvA += Math.abs(ux * vy - uy * vx) / 2;
  }
  if (!tris.length || posA <= 0) return null;
  // meshopt-quantized GLBs store positions in a normalised local space and put the dequantisation scale on the node
  // (~0.156 for the heads): lengths and the strand grid are in metres, so convert. Before owyn-9ah.56 the shells used
  // local units as metres: 4.5 mm came out ~0.7 mm (a painted film) and the strands ~0.04 mm (felt). The scalp
  // undercoat (reviewed that way under the scalp cards) keeps the old scale in the shader.
  const unit = (Math.abs(head.scale.x) + Math.abs(head.scale.y) + Math.abs(head.scale.z)) / 3 || 1;
  posA *= unit * unit;
  const sg = new THREE.InstancedBufferGeometry();
  for (const [k, v] of Object.entries(g.attributes)) sg.setAttribute(k, v);
  let lenAttr = g.getAttribute('_beardlen');
  if (!lenAttr) {
    const l = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(Math.max(dens.getX(i) / 0.7, 0), 1);
      l[i] = LEN * t * t * (3 - 2 * t);
    }
    lenAttr = new THREE.BufferAttribute(l, 1);
    sg.setAttribute('_beardlen', lenAttr);
  }
  let maxLen = 0;
  for (const i of tris) maxLen = Math.max(maxLen, lenAttr.getX(i));
  const countScale = Math.min(Math.max(maxLen / LEN, 1), 2);
  // a9+: `_shellscalp` = 1 where the shells are the scalp undercoat (scalp melanin, scalp flow); older heads: beard only
  if (!g.getAttribute('_shellscalp')) sg.setAttribute('_shellscalp', new THREE.BufferAttribute(new Float32Array(pos.count), 1));
  const mod = new THREE.BufferAttribute(new Float32Array(3 * pos.count).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
  sg.setAttribute('shellMod', mod); // length, density, grey
  sg.morphAttributes = g.morphAttributes;
  sg.morphTargetsRelative = g.morphTargetsRelative;
  sg.setIndex(tris);
  sg.instanceCount = 0;
  const uvPerM = Math.sqrt(uvA / posA);
  const local = {
    shellN: { value: 1 },
    shellUnit: { value: unit },
    shellDeep: { value: Math.min(Math.max((maxLen - LEN) / LEN, 0), 1) },
    shellUv: { value: 1 / (uvPerM * TILE) },
  };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0, alphaTest: 0 });
  mat.name = 'beard-shells';
  mat.userData.beardShells = { uniforms, local };
  mat.defines = { USE_UV: '' }; // three declares uv / vUv
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, local);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float _beard;
attribute vec3 shellMod;
attribute vec3 _beardflow;
attribute float _shellscalp;
attribute float _beardlen;
varying float vShellScalp;
uniform float shellN;
uniform float hairGain;
${WIND_GLSL}
uniform float shellUnit;
varying float vShellK;
varying float vShellDens;
varying float vShellGrey;
varying float vShellKeep;`,
      )
      .replace(
        '#include <morphtarget_vertex>',
        `#include <morphtarget_vertex>
{
  float k = (float(gl_InstanceID) + 1.0) / shellN;
  // the scalp undercoat keeps its reviewed look (a9/b1: a short dense nap under the cards), i.e. the old local units
  float len = (_shellscalp > 0.5 ? _beardlen : _beardlen / shellUnit) * shellMod.x;
  transformed += normalize(objectNormal) * (k * len * 0.75) + _beardflow * (k * k * len * 0.85);
  // wind (owyn-9ah.46): a faint sway of the outer shells (beard 0.1 of the scalp cards, scalp undercoat 0.4), along
  // the skin only and clamped to 0.3 of the shell's height, so the coat never lifts off or sinks into the skin
  // the wind is fixed in the room and computed in metres (src/wind.ts); len is in mesh units
  float wWeight = mix(0.1, 0.4, _shellscalp) * hairGain;
  if (len > 0.0)
    transformed += hairSkinWind(hairWindFrame(modelMatrix, transformed, objectNormal), wWeight * k * k, 0.3 * k * len * shellUnit);
  vShellK = k;
  vShellDens = _beard;
  vShellGrey = shellMod.z;
  vShellKeep = shellMod.y;
  vShellScalp = _shellscalp;
}`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float shellUv;
uniform float shellUnit;
uniform float shellDeep;
uniform float hairShaved;
uniform vec2 hairMel[6];
uniform vec2 hairWarm;
uniform vec2 hairTips;
uniform vec2 hairVary;
uniform float hairGreyTone;
varying float vShellKeep;
varying float vShellK;
varying float vShellDens;
varying float vShellGrey;
varying float vShellScalp;
${HAIR_CLIP_PARS}
float shellHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float shellNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(shellHash(i), shellHash(i + vec2(1.0, 0.0)), f.x), mix(shellHash(i + vec2(0.0, 1.0)), shellHash(i + 1.0), f.x), f.y);
}
vec3 shellMelanin(vec2 m) { return exp(-5.888 * sqrt(m.x * vec3(0.419, 0.697, 1.37) + m.y * vec3(0.187, 0.4, 1.05))); }`,
      )
      .replace(
        '#include <alphatest_fragment>',
        `{
  ${HAIR_CLIP}
  if (hairShaved > 0.5 && vShellScalp < 0.5) discard;
  // one strand per cell of a ~0.25 mm grid on the skin (UV, rescaled to metres): a cell either has a strand or not
  // (density field), the strand has a length (some short) and a round section that thins toward the tip; the same
  // cell in every shell is the same strand, so the stacked shells draw it as a slanted column (shells are combed)
  vec2 tuv0 = vUv * shellUv * ${CELLS}.0 / (vShellScalp > 0.5 ? shellUnit : 1.0);
  // deep coats (b2+): strands gather into ~2 mm clumps toward their tips (each layer samples the strand grid pulled
  // toward a jittered clump centre), and each clump has its own length and tone, so the coat breaks into tufts over
  // darker roots instead of reading as one felt surface
  float deep = shellDeep * (1.0 - vShellScalp);
  vec2 wob = vec2(shellNoise(tuv0 / 23.0), shellNoise(tuv0 / 23.0 + 7.3)) * ${CLUMP}.0 * 0.6;
  vec2 ci = floor((tuv0 + wob) / ${CLUMP}.0);
  float clh = shellHash(ci);
  vec2 cc = (ci + 0.5 + (vec2(clh, shellHash(ci + 3.1)) - 0.5) * 0.5) * ${CLUMP}.0 - wob;
  vec2 tuv = mix(tuv0, cc, deep * 0.5 * vShellK);
  vec2 cell = floor(tuv);
  vec3 hh = fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9)))) * 43758.5453);
  vec2 cen = 0.5 + (fract(hh.yz * 7.13) - 0.5) * 0.4;
  float r = 0.56 * (1.0 - 0.6 * vShellK);
  float edge = fwidth(tuv.x) + fwidth(tuv.y);
  float top = (0.5 + 0.5 * hh.y) * mix(1.0, 0.35 + 0.65 * clh, deep);
  float a = (1.0 - smoothstep(r - edge, r + edge, length(fract(tuv) - cen)))
    * step(hh.x, 0.97 * smoothstep(0.0, 0.6, vShellDens) * vShellKeep) * step(vShellK, top);
  if (a < 0.5) discard;
  vec4 st = vec4(0.0, hh.z, 0.0, 0.0);
  float scalp = step(0.5, vShellScalp);
  vec3 c = shellMelanin(scalp > 0.5 ? hairMel[0] : hairMel[1]) * (1.0 + 0.16 * (fract(st.g * 13.0) - 0.5) * mix(hairVary.y, hairVary.x, scalp));
  // root occlusion inside the coat, mild: strong falloff read as bright tips speckled over dark roots
  // a touch less saturated and darker than the bare fibre colour: the cards' strand scattering desaturates theirs,
  // and the coat reads as one with the cards above it
  c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, mix(0.6 * hairWarm.y, 0.55 * hairWarm.x, scalp)) * 0.8;
  c = max(mix(c, shellMelanin(hairMel[5]) * 0.75 * hairGreyTone, vShellGrey), 0.0);
  c *= max(1.0 + mix(hairTips.y, hairTips.x, scalp) * (1.6 * vShellK - 0.8), 0.05);
  // deeper coats (long shells) get more root occlusion: depth, not a flat film
  diffuseColor.rgb = c * mix(0.72 - 0.3 * deep, 1.0, vShellK) * mix(1.0, 0.75 + 0.45 * clh, deep);
  diffuseColor.a = 1.0;
}`,
      );
  };
  mat.customProgramCacheKey = () => 'owyn-beard-shells-10';
  const mesh = new THREE.Mesh(sg, mat);
  mesh.name = 'beard-shells';
  mesh.morphTargetInfluences = head.morphTargetInfluences;
  mesh.morphTargetDictionary = head.morphTargetDictionary;
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.userData.hairEdge = true; // an extra hair pass: not baked, hidden in clay, no shadows
  mesh.renderOrder = 1;
  mesh.visible = false;
  head.add(mesh);
  let place: Float32Array | null = null;
  const scalp = g.getAttribute('_shellscalp');
  return {
    mesh,
    /** Length, density and grey patches (src/hairlook.ts); the scalp's undercoat only takes the grey. */
    setLook(l: HairLook) {
      const isScalp = (i: number) => !!scalp && scalp.getX(i) > 0.5;
      const all = Array.from({ length: pos.count }, (_, i) => i);
      const xyz = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => all.flatMap((i) => [a.getX(i), a.getY(i), a.getZ(i)]);
      place ??= placeVertices(xyz(pos), xyz(g.getAttribute('normal')), unit, eyeMid(head), all.map((i) => (isScalp(i) ? 0 : dens.getX(i))), all.map((i) => (isScalp(i) ? dens.getX(i) : 0)));
      for (const i of all) {
        if (dens.getX(i) <= 0) continue;
        const [u, v, neck, edge] = [place[PLACE * i]!, place[PLACE * i + 1]!, place[PLACE * i + 2]!, place[PLACE * i + 3]!];
        const at = isScalp(i) ? { density: 1, length: 1 } : beardAt(l, u, v, neck, edge, false, place[PLACE * i + 4]!);
        mod.setXYZ(i, at.length, at.density, greyAt(l, u, v));
      }
      mod.needsUpdate = true;
    },
    /** Number of shells (0 hides them). */
    setCount(n: number) {
      const m = Math.round(n * countScale);
      sg.instanceCount = m;
      local.shellN.value = Math.max(m, 1);
      mesh.visible = m > 0;
    },
  };
}
