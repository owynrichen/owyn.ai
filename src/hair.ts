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
 * visible in lower mips; no sorting, depth is written). setSoft(true) (v2 high/mid) adds an alpha-blended edge pass
 * for the fringe below a raised core cutoff (scalp only: beard and moustache keep the GLB's cutoff) and the lashes
 * (tapered, lighter toward the tips); brows fade in at the root.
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
    hairCut: { value: 0.4 }, // core-pass alpha cutoff (raised when the soft edge pass is on)
    hairBaseCut: { value: 0.4 }, // the GLB's cutoff: beard and moustache keep it (a raised cutoff makes them faint)
    hairSoft: { value: 0 },
    hairEyes: { value: [new THREE.Vector3(1e3, 0, 0), new THREE.Vector3(1e3, 0, 0)] }, // world; lashes lie near them
  };
  const eyeNodes = ['eye-L', 'eye-R'].map((n) => root.getObjectByName(n));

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
  uniforms.hairCut.value = uniforms.hairBaseCut.value = mats.values().next().value!.alphaTest;

  // soft edge pass: the same cards again, alpha-blended (depth test, no depth write) after the opaque core, for the
  // strand fringe below the core's cutoff and the whole of the lashes; hidden until setSoft(true)
  const edgeMats = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const edges: THREE.Mesh[] = [];
  for (const mesh of meshes) {
    const core = mesh.material as THREE.MeshStandardMaterial;
    let em = edgeMats.get(core);
    if (!em) {
      em = core.clone();
      em.name = core.name;
      em.alphaToCoverage = false;
      em.blending = THREE.NormalBlending;
      em.transparent = true;
      em.depthWrite = false;
      em.defines = { ...(em.defines ?? {}), HAIR_EDGE: '' };
      patchMaterial(em, uniforms, true);
      edgeMats.set(core, em);
    }
    const edge = new THREE.Mesh(mesh.geometry, em);
    edge.name = mesh.name + '-edge';
    edge.userData.hairEdge = true;
    edge.morphTargetInfluences = mesh.morphTargetInfluences; // shared: the face keys move both passes
    edge.morphTargetDictionary = mesh.morphTargetDictionary;
    edge.castShadow = edge.receiveShadow = false;
    edge.renderOrder = 3; // after the eye bands
    edge.visible = false;
    mesh.add(edge);
    edges.push(edge);
  }
  const baseCut = uniforms.hairCut.value;
  function setSoft(on: boolean) {
    for (const e of edges) e.visible = on;
    uniforms.hairSoft.value = on ? 1 : 0;
    uniforms.hairCut.value = on ? Math.max(baseCut, 0.55) : baseCut;
  }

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
    eyeNodes.forEach((n, i) => n?.getWorldPosition(uniforms.hairEyes.value[i]!));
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
  return { uniforms, update, setSoft, edges };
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

function patchMaterial(m: THREE.MeshStandardMaterial, uniforms: Record<string, THREE.IUniform>, edge = false) {
  m.roughness = 0.85; // the GGX lobe stays faint; the strand highlights come from Kajiya-Kay below
  m.metalness = 0;
  m.side = THREE.DoubleSide;
  if (m.map) m.map.anisotropy = 8; // cards are long and thin on screen: keep strands sharp along them
  if (!edge) coverageAlpha(m);
  if (!(m.alphaTest > 0)) m.alphaTest = 0.4;
  m.customProgramCacheKey = () => (edge ? 'owyn-hair-edge-3' : 'owyn-hair-3');
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 hairBend[${N_SPRINGS}];
uniform vec3 hairCentre[${N_SPRINGS}];
uniform float hairGain;
uniform vec3 hairEyes[2];
varying float vHairLash;
varying float vHairLow;`,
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
  // lashes: atlas column 15, rows 0-1 (head_a4_hairtex.py), on cards around an eye (not brows higher up)
  vec3 wp = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vec3 eye = distance(wp, hairEyes[0]) < distance(wp, hairEyes[1]) ? hairEyes[0] : hairEyes[1];
  vHairLow = smoothstep(0.002, -0.004, wp.y - eye.y); // lower lashes: finer and fainter
  vHairLash = uv.x >= 0.9375 && uv.y < 0.5 ? (1.0 - smoothstep(0.03, 0.035, distance(wp, eye))) * (1.0 - smoothstep(0.016, 0.02, wp.y - eye.y)) : 0.0;
}`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float hairCut;\nuniform float hairBaseCut;\nuniform float hairSoft;\nvarying float vHairLash;\nvarying float vHairLow;')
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
{
  float along = 1.0 - fract(4.0 * vMapUv.y);
  float brow = vMapUv.x >= 0.875 ? 1.0 - vHairLash : 0.0;
  // beard and moustache (atlas columns 10-13) keep the GLB's cutoff: the raised soft-mode cutoff thinned them out
  float cutR = vMapUv.x >= 0.625 && vMapUv.x < 0.875 ? hairBaseCut : hairCut;
  // lashes: a little lighter toward the tips (no darkening at the root: the eye-occlusion band already shades the
  // lid line, and both together read as a hard dark line)
  diffuseColor.rgb *= mix(1.0, mix(0.9, 1.15, smoothstep(0.2, 1.0, along)), vHairLash);
#ifdef HAIR_EDGE
  float a = diffuseColor.a;
  float fringe = a * (1.0 - smoothstep(cutR - 0.15, cutR, a));
  float lashA = a * mix(0.85, 0.5, vHairLow) * (1.0 - 0.55 * pow(along, 1.2)) * smoothstep(0.0, 0.12, along); // roots fade into the lid
  a = mix(fringe, lashA, vHairLash);
  a *= mix(1.0, smoothstep(0.0, 0.3, along), brow); // brows fade into the skin at the root
  if (a < 0.02) discard;
  diffuseColor.a = a;
#else
  if (hairSoft > 0.5 && vHairLash > 0.5) discard; // the edge pass draws the lashes
  float cut = cutR + 0.15 * brow * hairSoft;
  diffuseColor.a = clamp((diffuseColor.a - cut) / max(fwidth(diffuseColor.a), 1e-4) + 0.5, 0.0, 1.0);
  if (diffuseColor.a <= 0.0) discard;
#ifndef ALPHA_TO_COVERAGE
  diffuseColor.a = 1.0;
#endif
#endif
}`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
#if defined(USE_MAP) && NUM_DIR_LIGHTS > 0
{
  float along = 1.0 - fract(4.0 * vMapUv.y);
  float strandRegion = vMapUv.x < 0.875 ? 1.0 : 0.4 - 0.3 * vHairLash;   // brows/lashes: weaker sheen (lashes: thin, else silvery)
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
