// Teeth, gums and tongue for heads built with tools/blender/mouth_parts.py (they carry a `_mouth` vertex attribute; other
// heads keep their plain materials). One shader for all three: enamel with wrap scattering and see-through edges, wet
// gums and tongue with red scattering, papillae from a small procedural tile. See docs/architecture/client.md
// "Teeth, gums and tongue". Nothing here comes from photos.
import * as THREE from 'three';
import type { SkinFeatures } from './skin';

/** teeth: x = gum 0 .. margin 0.5 .. edge 1, y = thickness / 8 mm, z = random; tongue: x across, y tip..root, z top */
const ATTR = '_mouth';

export const isOral = (m: THREE.Mesh) => /^(teeth|tongue)/.test(m.name) && !!m.geometry.getAttribute(ATTR);

export const TILE_MM = 7;
let tile: THREE.DataTexture | null = null;

/** Tileable papillae: RG = normal, B = height, A = the sparse round (redder) ones. Also used, faintly, as gum stippling. */
export function papillaeTile(size = 128) {
  if (tile) return tile;
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const h = new Float32Array(size * size), big = new Float32Array(size * size);
  const bump = (cx: number, cy: number, r: number, amp: number, into: Float32Array[]) => {
    const R = Math.ceil(r * 1.6);
    for (let y = -R; y <= R; y++)
      for (let x = -R; x <= R; x++) {
        const px = Math.floor(cx) + x, py = Math.floor(cy) + y;
        const d = Math.hypot(px + 0.5 - cx, py + 0.5 - cy) / r;
        if (d >= 1.5) continue;
        const i = ((py % size + size) % size) * size + ((px % size + size) % size);
        for (const f of into) f[i] = Math.max(f[i]!, amp * Math.exp(-d * d * 1.8));
      }
  };
  const N = 17, c = size / N;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) bump((i + 0.5 * (j % 2) + 0.7 * rnd()) * c, (j + 0.7 * rnd()) * c, c * (0.5 + 0.2 * rnd()), 0.45 + 0.3 * rnd(), [h]);
  for (let k = 0; k < 7; k++) bump(rnd() * size, rnd() * size, c * 0.95, 1, [h, big]);
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)]!;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * 2, dy = (at(x, y - 1) - at(x, y + 1)) * 2;
      const l = Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      data[o] = Math.round((dx / l * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((dy / l * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round(Math.min(1, at(x, y)) * 255);
      data[o + 3] = Math.round(big[y * size + x]! * 255);
    }
  tile = new THREE.DataTexture(data, size, size);
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  tile.magFilter = THREE.LinearFilter;
  tile.minFilter = THREE.LinearMipmapLinearFilter;
  tile.generateMipmaps = true;
  tile.anisotropy = 4;
  tile.needsUpdate = true;
  return tile;
}

// how much each mouth key parts the lips (at 1), for the light that gets in
const PARTS: Record<string, number> = {
  jawOpen: 2.6, lipUpperUp: 0.5, lipLowerDown: 0.5, lipTuck: 0.45, lipFlare: 0.7, lipRound: 0.4, mouthFunnel: 0.5,
  mouthUpperUpLeft: 0.25, mouthUpperUpRight: 0.25, mouthLowerDownLeft: 0.25, mouthLowerDownRight: 0.25,
  mouthSmileLeft: 0.12, mouthSmileRight: 0.12, lipSeal: -1, lipClosed: -0.5,
};
const VISEME_PARTS: Record<string, number> = { viseme_sil: 0, viseme_PP: 0, viseme_U: 0.25, viseme_FF: 0.7 };

/** Light reaching the mouth, 0.45 (lips all but shut) .. 1 (open), from morph weights. */
export function mouthLight(weight: (key: string) => number, keys: Iterable<string>): number {
  let open = 0;
  for (const k of keys) {
    const p = PARTS[k] ?? (k.startsWith('viseme_') ? VISEME_PARTS[k] ?? 0.9 : 0);
    if (p) open += p * weight(k);
  }
  const t = Math.min(1, Math.max(0, open / 0.8));
  return 0.45 + 0.55 * t * t * (3 - 2 * t);
}

/** Dims `mesh`'s material by how far `head`'s lips are parted, each frame. */
export function followLips(mesh: THREE.Mesh, head: THREE.Mesh) {
  const dict = head.morphTargetDictionary ?? {};
  const keys = Object.keys(dict).filter((k) => k in PARTS || k.startsWith('viseme_'));
  mesh.onBeforeRender = (_r, _s, _c, _g, material) => {
    const u = material.userData.oral as { oralLight: { value: number } } | undefined;
    if (u) u.oralLight.value = mouthLight((k) => head.morphTargetInfluences?.[dict[k]!] ?? 0, keys);
  };
}

/** The material for one of the parts; features are compile-time defines (as in src/skin.ts). */
export function makeOralMaterial(mesh: THREE.Mesh, f: SkinFeatures) {
  const tongue = mesh.name === 'tongue';
  const m = new THREE.MeshPhysicalMaterial({ vertexColors: !!mesh.geometry.getAttribute('color'), roughness: 0.4, metalness: 0, ior: tongue ? 1.4 : 1.5 });
  const uniforms = {
    oralTile: { value: papillaeTile() },
    // quantised GLBs keep positions in their own units: back to tile repeats
    oralScale: { value: (mesh.matrixWorld.getMaxScaleOnAxis() * 1000) / TILE_MM },
    oralLight: { value: 1 },
  };
  const defines: Record<string, string> = {};
  if (tongue) defines.ORAL_TONGUE = '';
  if (f.detail) defines.ORAL_DETAIL = '';
  if (f.sss) defines.ORAL_SSS = '';
  if (f.ao) defines.ORAL_AO = '';
  m.defines = { ...(m.defines ?? {}), ...defines };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 ${ATTR};
attribute float aoBake;
uniform float oralScale;
varying vec3 vMouth;
varying vec3 vOralPos;
varying float vOralAo;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vMouth = ${ATTR};
vOralPos = position * oralScale;
vOralAo = aoBake;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${DIRECT}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${SURFACE}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${NORMAL}`)
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin)
      .replace('#include <aomap_fragment>', AO)
      .replace(/RE_Direct\(/g, 'RE_Direct_Oral(');
  };
  m.customProgramCacheKey = () => 'oral:' + Object.keys(defines).sort().join(',');
  m.userData.oral = uniforms;
  m.userData.oralParts = { tongue, detail: f.detail, sss: f.sss, ao: f.ao }; // for the node material (src/tsl/)
  return m;
}

const PARS = /* glsl */ `
uniform sampler2D oralTile;
uniform float oralLight;
uniform mat3 normalMatrix;
varying vec3 vMouth;
varying vec3 vOralPos;
varying float vOralAo;
vec3 oralWrap = vec3( 0.0 ); // how far light scatters past the terminator, per channel
float oralWet = 0.0;         // strength and roughness of the saliva film's highlight
float oralWetRough = 0.1;
vec3 oralBump = vec3( 0.0 );
vec3 oralOcc( float k ) {
  float a = 1.0;
  #ifdef ORAL_AO
    a = mix( 1.0, vOralAo, k );
  #endif
  return pow( vec3( a ), vec3( 0.95, 1.02, 1.0 ) ) * oralLight; // light deep in the mouth has bounced off red walls
}
`;

const SURFACE = /* glsl */ `
#ifdef ORAL_TONGUE
{
  float top = vMouth.z * smoothstep( 0.0, 0.1, vMouth.y );
  oralWrap = vec3( 0.42, 0.16, 0.12 );
  oralWet = 0.55;
  oralWetRough = 0.2;
  roughnessFactor = 0.5;
  #ifdef ORAL_DETAIL
    vec4 t = texture2D( oralTile, vOralPos.xz );
    float groove = smoothstep( 0.0, 0.05, abs( vMouth.x - 0.5 ) );
    oralBump = vec3( t.r * 2.0 - 1.0, 0.0, t.g * 2.0 - 1.0 ) * top * mix( 0.35, 0.95, groove );
    diffuseColor.rgb *= mix( 1.0, 0.68 + 0.6 * t.b, top );                          // pale tips, darker between them
    diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.05, 0.66, 0.66 ), t.a * top );
    roughnessFactor = mix( 0.42, 0.62, t.b * top );
    oralWet *= mix( 1.0, 0.45 + 0.75 * t.b, top );
  #endif
}
#else
{
  float tooth = smoothstep( 0.45, 0.53, vMouth.x );
  float h = clamp( vMouth.x * 2.0 - 1.0, 0.0, 1.0 );
  // thin enamel past the dentine lets the dark mouth show through: greyer and bluer towards the edge
  float thin = smoothstep( 0.66, 1.0, h ) * ( 1.0 - smoothstep( 0.12, 0.42, vMouth.y ) );
  vec3 enamel = diffuseColor.rgb * mix( vec3( 1.0 ), vec3( 0.6, 0.69, 0.82 ), 0.5 * thin );
  float blush = smoothstep( 0.2, 0.0, h );
  enamel *= mix( vec3( 1.0 ), vec3( 0.98, 0.84, 0.8 ), blush );                     // the gum's colour bleeds into the neck
  diffuseColor.rgb = mix( diffuseColor.rgb, enamel, tooth );
  oralWrap = mix( vec3( 0.45, 0.15, 0.11 ), mix( vec3( 0.26, 0.21, 0.16 ), vec3( 0.42, 0.42, 0.4 ), thin ), tooth );
  oralWet = mix( 0.6, 0.45, tooth );
  oralWetRough = mix( 0.16, 0.1, tooth );
  roughnessFactor = mix( 0.42, 0.27 + 0.08 * vMouth.z, tooth );
  #ifdef ORAL_DETAIL
    vec4 t = texture2D( oralTile, vOralPos.xy * 0.45 );
    oralBump = vec3( t.r * 2.0 - 1.0, t.g * 2.0 - 1.0, 0.0 ) * mix( 0.22 * smoothstep( 0.42, 0.25, vMouth.x ), 0.0, tooth );
    // enamel isn't glass: slow waves break the highlight up
    vec4 w = texture2D( oralTile, vOralPos.xy * vec2( 0.09, 0.05 ) + vMouth.z );
    oralBump += vec3( w.r * 2.0 - 1.0, w.g * 2.0 - 1.0, 0.0 ) * 0.09 * tooth;
  #endif
}
#endif
`;

const NORMAL = /* glsl */ `
#ifdef ORAL_DETAIL
  normal = normalize( normal + normalMatrix * oralBump * faceDirection / max( 1e-6, length( normalMatrix[ 0 ] ) ) );
#endif
`;

const DIRECT = /* glsl */ `
void RE_Direct_Oral( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  float NoL = dot( geometryNormal, directLight.direction );
  vec3 irradiance = saturate( NoL ) * directLight.color;
  vec3 w = oralWrap;
  #ifndef ORAL_SSS
    w *= 0.6;
  #endif
  vec3 soft = saturate( ( NoL + w ) / ( ( 1.0 + w ) * ( 1.0 + w ) ) ) * directLight.color;
  vec3 spec = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
  #ifdef ORAL_SSS
    PhysicalMaterial film = material;
    film.roughness = oralWetRough;
    spec = spec * 0.7 + BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, film ) * oralWet;
  #endif
  #ifdef ORAL_TONGUE
    vec3 occ = oralOcc( 0.7 );
  #else
    vec3 occ = oralOcc( 0.68 );
  #endif
  reflectedLight.directSpecular += irradiance * spec * occ * occ;
  reflectedLight.directDiffuse += soft * BRDF_Lambert( material.diffuseContribution ) * occ;
}
`;

const AO = /* glsl */ `
{
  vec3 occ = oralOcc( 1.0 );
  reflectedLight.indirectDiffuse *= occ;
  reflectedLight.indirectSpecular *= occ * occ;
}
`;
