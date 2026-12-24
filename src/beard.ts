import * as THREE from 'three';
import { WIND_GLSL } from './wind';

/*
 * Beard fur shells (owyn-9ah.29, head-owyn-a8b+; docs/architecture/client.md § Hair). The head GLB carries per-vertex
 * `_beard` (density 0..1, also scales the length: stubble at the edges), `_beardgrey` (grey-patch share) and
 * `_beardflow` (unit growth direction, model space) on the `head` mesh (tools/blender/head_a4_hair.py SHELLS). The
 * shells are the head's own beard triangles drawn N times in one instanced draw, each instance pushed out along the
 * morphed normal and combed along the flow, so they follow every face key for free and cost no GLB bytes. A hashed
 * strand grid (~0.25 mm cells on the skin: present or not by density, a length, a round section thinning toward the
 * tip) decides which fragments are hair; the same cell in every shell is the same strand. Colour from the beard / grey melanin (src/hair.ts).
 */

/** Shell count per quality tier (0 = off). */
export const SHELLS_BY_TIER = { high: 12, mid: 8, low: 3 } as const;
const LEN = 0.0045; // m, at full density
const TILE = 0.012; // m of skin per UV-rescale unit
const CELLS = 48; // strand cells per TILE: 0.25 mm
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
  const sg = new THREE.InstancedBufferGeometry();
  for (const [k, v] of Object.entries(g.attributes)) sg.setAttribute(k, v);
  // a9+: `_shellscalp` = 1 where the shells are the scalp undercoat (scalp melanin, scalp flow); older heads: beard only
  if (!g.getAttribute('_shellscalp')) sg.setAttribute('_shellscalp', new THREE.BufferAttribute(new Float32Array(pos.count), 1));
  sg.morphAttributes = g.morphAttributes;
  sg.morphTargetsRelative = g.morphTargetsRelative;
  sg.setIndex(tris);
  sg.instanceCount = 0;
  const uvPerM = Math.sqrt(uvA / posA);
  const local = {
    shellN: { value: 1 },
    shellLen: { value: LEN },
    shellUv: { value: 1 / (uvPerM * TILE) },
  };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0, alphaTest: 0 });
  mat.name = 'beard-shells';
  mat.defines = { USE_UV: '' }; // three declares uv / vUv
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, local);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float _beard;
attribute float _beardgrey;
attribute vec3 _beardflow;
attribute float _shellscalp;
varying float vShellScalp;
uniform float shellN;
uniform float shellLen;
uniform float hairGain;
${WIND_GLSL}
varying float vShellK;
varying float vShellDens;
varying float vShellGrey;`,
      )
      .replace(
        '#include <morphtarget_vertex>',
        `#include <morphtarget_vertex>
{
  float k = (float(gl_InstanceID) + 1.0) / shellN;
  float len = shellLen * smoothstep(0.0, 0.7, _beard);
  transformed += normalize(objectNormal) * (k * len * 0.75) + _beardflow * (k * k * len * 0.85);
  // wind (owyn-9ah.46): a faint sway of the outer shells (beard 0.1 of the scalp cards, scalp undercoat 0.4), along
  // the skin only and clamped to 0.3 of the shell's height, so the coat never lifts off or sinks into the skin
  float wAmp = length(hairWind.xyz) * mix(0.1, 0.4, _shellscalp) * hairGain;
  if (wAmp > 0.0 && len > 0.0) {
    vec3 nrm = normalize(objectNormal);
    vec3 wd = wAmp * k * k * hairWindField(transformed, normalize(hairWind.xyz), 0.0).x * normalize(hairWind.xyz);
    wd -= nrm * dot(wd, nrm);
    transformed += wd * min(1.0, 0.3 * k * len / (length(wd) + 1e-7));
  }
  vShellK = k;
  vShellDens = _beard;
  vShellGrey = _beardgrey;
  vShellScalp = _shellscalp;
}`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float shellUv;
uniform vec2 hairMel[6];
varying float vShellK;
varying float vShellDens;
varying float vShellGrey;
varying float vShellScalp;
vec3 shellMelanin(vec2 m) { return exp(-5.888 * sqrt(m.x * vec3(0.419, 0.697, 1.37) + m.y * vec3(0.187, 0.4, 1.05))); }`,
      )
      .replace(
        '#include <alphatest_fragment>',
        `{
  // one strand per cell of a ~0.25 mm grid on the skin (UV, rescaled to metres): a cell either has a strand or not
  // (density field), the strand has a length (some short) and a round section that thins toward the tip; the same
  // cell in every shell is the same strand, so the stacked shells draw it as a slanted column (shells are combed)
  vec2 tuv = vUv * shellUv * ${CELLS}.0;
  vec2 cell = floor(tuv);
  vec3 hh = fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9)))) * 43758.5453);
  vec2 cen = 0.5 + (fract(hh.yz * 7.13) - 0.5) * 0.4;
  float r = 0.56 * (1.0 - 0.6 * vShellK);
  float edge = fwidth(tuv.x) + fwidth(tuv.y);
  float a = (1.0 - smoothstep(r - edge, r + edge, length(fract(tuv) - cen)))
    * step(hh.x, 0.97 * smoothstep(0.0, 0.6, vShellDens)) * step(vShellK, 0.5 + 0.5 * hh.y);
  if (a < 0.5) discard;
  vec4 st = vec4(0.0, hh.z, 0.0, 0.0);
  bool grey = fract(st.g * 37.0) < vShellGrey * 0.8;
  vec3 c = shellMelanin(grey ? hairMel[5] : vShellScalp > 0.5 ? hairMel[0] : hairMel[1]) * (0.92 + 0.16 * fract(st.g * 13.0));
  // root occlusion inside the coat, mild: strong falloff read as bright tips speckled over dark roots
  // a touch less saturated and darker than the bare fibre colour: the cards' strand scattering desaturates theirs,
  // and the coat reads as one with the cards above it
  c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 0.75) * 0.8;
  diffuseColor.rgb = c * mix(0.72, 1.0, vShellK);
  diffuseColor.a = 1.0;
}`,
      );
  };
  mat.customProgramCacheKey = () => 'owyn-beard-shells-3';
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
  return {
    mesh,
    /** Number of shells (0 hides them). */
    setCount(n: number) {
      sg.instanceCount = n;
      local.shellN.value = Math.max(n, 1);
      mesh.visible = n > 0;
    },
  };
}
