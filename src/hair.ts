import * as THREE from 'three';

/*
 * Hair shading and secondary motion for the strand-card hair in head GLBs (head-owyn-a4+, tools/blender/head_a4_*.py).
 *
 * Contract with the atlas (head_a4_hairtex.py): 16 columns x 4 rows of 128 x 512 px tiles; along the card is
 * 1 - fract(4 uv.y) (0 at the root, 1 at the tip). The column (uv.x) gives the region: < 10/16 scalp (sways: base
 * < 5/16, mid < 8/16, flyaways), < 14/16 beard (nearly stiff), >= 14/16 brows/lashes (only follow the face keys).
 *
 * Shading (onBeforeCompile on the glTF MeshStandardMaterial, so morph targets, vertex colours and lights stay
 * three's): Kajiya-Kay with two shifted highlights (a whiter primary and an albedo-tinted secondary) along the strand
 * tangent from screen-space UV derivatives, per-strand shift jitter from the texel's luminance, forward scattering
 * through thin edges when lit from behind, root occlusion, and mip-aware sharpened alpha-to-coverage (strands stay
 * visible in lower mips; no sorting, depth is written).
 *
 * Motion: a few damped springs at reference points around the hair (crown, front, sides, back, chin). Each spring's
 * tip lags its point on the moving head in world space; the lag, in head space and clamped, bends the cards in the
 * vertex shader (weighted by distance to each point, region and (along the card)^2). Semi-implicit fixed-step
 * integration: stable, no explosions; resets after a stall. Off with prefers-reduced-motion.
 */

const N_SPRINGS = 6;
const FREQ = 3.2; // Hz, short hair
const ZETA = 0.38;
const GAIN = 2.2; // exaggeration over the physical lag (short hair barely moves otherwise)
const MAX_LAG = 0.005; // m

type Spring = { ref: THREE.Vector3; p: THREE.Vector3; v: THREE.Vector3; init: boolean };

/** True for materials of the hair cards (art-glb.mjs fix names them `...hair`, alpha MASK). */
export function isHairMaterial(m: THREE.Material | null | undefined): m is THREE.MeshStandardMaterial {
  return !!m && /hair$/i.test(m.name) && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial === true;
}

/** Installs the hair shader on the hair materials of a parsed head and drives its motion. No-op without a4-style cards. */
export function setupHair(root: THREE.Object3D, opts: { reducedMotion?: boolean } = {}) {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && !Array.isArray(mesh.material) && isHairMaterial(mesh.material)) meshes.push(mesh);
  });
  // the strand-atlas contract starts with head-owyn-a4, which splits the cards into `hair` + `facial-hair`; a3's
  // single `hair` mesh has a different atlas layout and keeps its plain alpha-tested look
  if (!meshes.length || !meshes.some((m) => m.name === 'facial-hair')) return null;

  const uniforms = {
    hairBend: { value: Array.from({ length: N_SPRINGS }, () => new THREE.Vector3()) },
    hairCentre: { value: Array.from({ length: N_SPRINGS }, () => new THREE.Vector3()) },
    hairGain: { value: 1 },
  };

  // reference points from the bounds of the scalp (`hair`) and the facial hair, in mesh space (no node transforms)
  const scalp = meshes.find((m) => m.name === 'hair') ?? meshes[0]!;
  scalp.geometry.computeBoundingBox();
  const b = scalp.geometry.boundingBox!;
  const c = b.getCenter(new THREE.Vector3());
  const s = b.getSize(new THREE.Vector3());
  const refs = [
    new THREE.Vector3(c.x, b.max.y, c.z), // crown
    new THREE.Vector3(c.x, b.max.y - 0.3 * s.y, b.max.z), // front
    new THREE.Vector3(b.max.x, c.y, c.z), // left
    new THREE.Vector3(b.min.x, c.y, c.z), // right
    new THREE.Vector3(c.x, c.y, b.min.z), // back
    new THREE.Vector3(c.x, b.min.y - 0.25 * s.y, b.max.z), // chin
  ];
  refs.forEach((r, i) => uniforms.hairCentre.value[i]!.copy(r));
  const springs: Spring[] = refs.map((ref) => ({ ref, p: new THREE.Vector3(), v: new THREE.Vector3(), init: false }));

  const mats = new Set<THREE.MeshStandardMaterial>();
  for (const m of meshes) mats.add(m.material as THREE.MeshStandardMaterial);
  for (const m of mats) patchMaterial(m, uniforms);

  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const still = () => opts.reducedMotion ?? mq?.matches ?? false;

  const K = (2 * Math.PI * FREQ) ** 2;
  const C = 2 * ZETA * 2 * Math.PI * FREQ;
  const STEP = 1 / 120;
  const w = new THREE.Vector3();
  const d = new THREE.Vector3();
  const inv = new THREE.Matrix4();
  let last = -1;
  let acc = 0;

  function update(world: THREE.Matrix4) {
    const now = performance.now() / 1000;
    let dt = last < 0 ? 0 : now - last;
    last = now;
    if (still()) {
      uniforms.hairGain.value = 0;
      return;
    }
    uniforms.hairGain.value = 1;
    if (dt > 0.25) for (const sp of springs) sp.init = false; // tab was hidden: don't fling the hair
    dt = Math.min(dt, 0.1);
    acc += dt;
    inv.copy(world).invert();
    springs.forEach((sp, i) => {
      w.copy(sp.ref).applyMatrix4(world);
      if (!sp.init) {
        sp.p.copy(w);
        sp.v.set(0, 0, 0);
        sp.init = true;
      }
      for (let t = acc; t >= STEP; t -= STEP) {
        d.subVectors(w, sp.p).multiplyScalar(K).addScaledVector(sp.v, -C);
        sp.v.addScaledVector(d, STEP);
        sp.p.addScaledVector(sp.v, STEP);
      }
      // lag in mesh space (direction only through the inverse world matrix, so scale is accounted for)
      d.copy(sp.p).applyMatrix4(inv).sub(sp.ref).multiplyScalar(GAIN);
      if (d.length() > MAX_LAG) d.setLength(MAX_LAG);
      uniforms.hairBend.value[i]!.copy(d);
    });
    acc %= STEP;
  }

  // one update per frame, from the scalp mesh (its matrixWorld is current in onBeforeRender)
  let frame = -1;
  scalp.onBeforeRender = (renderer) => {
    const f = renderer.info.render.frame;
    if (f === frame) return;
    frame = f;
    update(scalp.matrixWorld);
  };
  return { uniforms, update };
}

/**
 * Alpha-to-coverage for an alpha-tested material. A2C also writes the fragment alpha into the covered samples, which
 * makes hair over skin see-through to the page behind the (alpha) canvas: keep rgb unblended and add alpha, so it
 * stays 1 over skin and soft only at the silhouette over the transparent background. Still in the opaque pass.
 */
export function coverageAlpha(m: THREE.Material) {
  m.alphaToCoverage = true;
  m.blending = THREE.CustomBlending;
  m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.ZeroFactor;
  m.blendSrcAlpha = THREE.OneFactor;
  m.blendDstAlpha = THREE.OneFactor;
  m.transparent = false;
}

function patchMaterial(m: THREE.MeshStandardMaterial, uniforms: Record<string, THREE.IUniform>) {
  m.roughness = 0.85; // the GGX lobe stays faint; the strand highlights come from Kajiya-Kay below
  m.metalness = 0;
  m.side = THREE.DoubleSide;
  if (m.map) m.map.anisotropy = 8; // cards are long and thin on screen: keep strands sharp along them
  coverageAlpha(m);
  if (!(m.alphaTest > 0)) m.alphaTest = 0.4;
  m.customProgramCacheKey = () => 'owyn-hair-1';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 hairBend[${N_SPRINGS}];
uniform vec3 hairCentre[${N_SPRINGS}];
uniform float hairGain;`,
      )
      .replace(
        '#include <morphtarget_vertex>',
        `#include <morphtarget_vertex>
{
  float along = 1.0 - fract(4.0 * uv.y);
  float region = uv.x < 0.3125 ? 0.6 : uv.x < 0.5 ? 1.0 : uv.x < 0.625 ? 1.4 : uv.x < 0.875 ? 0.12 : 0.0;
  vec3 bend = vec3(0.0);
  float wsum = 1e-4;
  for (int i = 0; i < ${N_SPRINGS}; i++) {
    vec3 dd = transformed - hairCentre[i];
    float wi = exp(-dot(dd, dd) / 0.0036);
    bend += wi * hairBend[i];
    wsum += wi;
  }
  transformed += bend / wsum * (region * along * along * hairGain);
}`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <alphatest_fragment>',
        `#ifdef USE_MAP
{
  // keep thin strands in lower mips (coverage scaled by mip level), then a sharpened edge for alpha-to-coverage
  vec2 tsz = vec2(textureSize(map, 0));
  vec2 gx = dFdx(vMapUv * tsz), gy = dFdy(vMapUv * tsz);
  float mip = max(0.0, 0.5 * log2(max(dot(gx, gx), dot(gy, gy))));
  diffuseColor.a *= 1.0 + 0.2 * mip;
}
#endif
diffuseColor.a = clamp((diffuseColor.a - alphaTest) / max(fwidth(diffuseColor.a), 1e-4) + 0.5, 0.0, 1.0);
if (diffuseColor.a <= 0.0) discard;
#ifndef ALPHA_TO_COVERAGE
diffuseColor.a = 1.0;
#endif`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
#if defined(USE_MAP) && NUM_DIR_LIGHTS > 0
{
  float along = 1.0 - fract(4.0 * vMapUv.y);
  float strandRegion = vMapUv.x < 0.875 ? 1.0 : 0.4;   // brows/lashes: weaker sheen
  // strand tangent (root -> tip) from screen-space derivatives of position and UV
  vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
  vec2 dux = dFdx(vMapUv), duy = dFdy(vMapUv);
  float det = dux.x * duy.y - dux.y * duy.x;
  vec3 T = -(dpy * dux.x - dpx * duy.x) * sign(det);
  vec3 Nh = normalize(normal);
  T = normalize(T - Nh * dot(T, Nh) + 1e-6);
  vec3 Vv = normalize(vViewPosition);
  float jit = (dot(sampledDiffuseColor.rgb, vec3(0.333)) - 0.8) * 0.6;
  vec3 T1 = normalize(T + Nh * (0.10 + jit));
  vec3 T2 = normalize(T + Nh * (-0.08 + jit));
  vec3 albedo = diffuseColor.rgb;
  vec3 spec = vec3(0.0), scat = vec3(0.0);
  float ao = mix(0.7, 1.0, smoothstep(0.0, 0.6, along));
  for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
    vec3 Ld = directionalLights[i].direction;
    vec3 Lc = directionalLights[i].color;
    vec3 H = normalize(Ld + Vv);
    float th1 = dot(T1, H), th2 = dot(T2, H);
    float s1 = pow(sqrt(max(0.0, 1.0 - th1 * th1)), 90.0) * smoothstep(-1.0, 0.0, th1);
    float s2 = pow(sqrt(max(0.0, 1.0 - th2 * th2)), 22.0) * smoothstep(-1.0, 0.0, th2);
    float wrap = clamp((dot(Nh, Ld) + 0.4) / 1.4, 0.0, 1.0);
    spec += Lc * wrap * (0.07 * s1 + 0.3 * s2 * albedo);
    // light through the hair edge when it comes from behind the strands
    float back = pow(clamp(dot(-Ld, Vv), 0.0, 1.0), 3.0);
    float edge = 1.0 - abs(dot(Nh, Vv));
    scat += Lc * albedo * back * edge * edge * 0.4;   // edges only: rim lights mustn't wash out the whole mass
  }
  reflectedLight.directSpecular += spec * ao * strandRegion;
  reflectedLight.directDiffuse = reflectedLight.directDiffuse * mix(1.0, ao, 0.5) + scat * ao;
  reflectedLight.indirectDiffuse *= ao;
}
#endif`,
      );
  };
  m.needsUpdate = true;
}
