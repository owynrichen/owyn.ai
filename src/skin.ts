// Skin, eye and mouth shading for the head (shading model "v2"; "v1" is the plain glTF materials). See
// docs/architecture/client.md "Skin shading". Everything is computed on the client at load: per-vertex ambient
// occlusion, curvature and thickness from the GLB mesh (a voxel grid ray-marched on the CPU), a pre-integrated
// subsurface-scattering lookup table, and a procedural micro-detail tile (tools/skin/gen-detail.mjs). Injected into
// MeshPhysicalMaterial via onBeforeCompile, so morph targets, shadows and three's lights keep working.
import * as THREE from 'three';
import { LAYER_NORMAL, LAYER_PARS, LAYER_SURFACE, LAYER_VERTEX, LAYER_VERTEX_PARS, type LayerUniforms } from './layers';
import { LIP_LINE_SURFACE, lipLine, lipsMeet } from './lipline';
import { eyesTo60 } from './eyespan';
import { BAKED_EYE_LINES, mouthPlace, WRINKLE_LINES, WRINKLE_NORMAL, WRINKLE_PARS, WRINKLE_SURFACE, wrinkleTexture, wrinkleWeights } from './wrinkles';

export type SkinVersion = 'v1' | 'v2';
export type Tier = 'low' | 'mid' | 'high';

/** Per-feature switches (all on in v2 at the high tier); debug mode can turn each off for A/B. */
export type SkinFeatures = {
  sss: boolean; // pre-integrated diffuse (off: Lambert; low tier: per-channel wrap lighting)
  wrinkle: boolean; // expression wrinkles that follow the face keys (src/wrinkles.ts)
  detail: boolean; // micro-detail normals, roughness and cavity
  ao: boolean; // baked vertex AO + specular occlusion
  dual: boolean; // second, broader specular lobe + sheen
  trans: boolean; // thickness-based transmission (ears, nostrils)
  shadow: boolean; // key-light soft shadows
  eyeocc: boolean; // eye occlusion: lid/lash shadow on the eyeball + soft band over the upper-lid seam (src/eyes.ts)
  eyeedge: boolean; // sclera darkening toward the eye corners
  tear: boolean; // tearline strip along the lower-lid margin
  hairsoft: boolean; // hair two-pass: blended strand fringe and lashes over the alpha-to-coverage core (src/hair.ts)
};

export const TIER_FEATURES: Record<Tier, SkinFeatures> = {
  high: { sss: true, wrinkle: true, detail: true, ao: true, dual: true, trans: true, shadow: true, eyeocc: true, eyeedge: true, tear: true, hairsoft: true },
  mid: { sss: true, wrinkle: true, detail: true, ao: true, dual: false, trans: true, shadow: true, eyeocc: true, eyeedge: true, tear: true, hairsoft: true },
  low: { sss: false, wrinkle: false, detail: false, ao: true, dual: false, trans: false, shadow: false, eyeocc: true, eyeedge: true, tear: false, hairsoft: false },
};

export const DETAIL_URL = '/textures/skin-detail.webp';

/** The shading numbers of the skin that the realism loop may tune (tools/realism/knobs.ts). */
export interface SkinLook {
  rough: number; // factor on the GLB's roughness
  detail: number; // strength of the micro-detail tile
  detailTile: number; // its size, in eye distances (0.55 = about 3.5 cm)
  sheen: number; // vellus hair, grazing softness (the high tier's second lobe only)
}
export const SKIN_LOOK: Readonly<SkinLook> = { rough: 1, detail: 0.09, detailTile: 0.55, sheen: 0.25 };

// ---- bake: AO, curvature, thickness -------------------------------------------------------------------

const GRID = 96;

type Grid = { occ: Float32Array; min: THREE.Vector3; cell: number };

type Pose = Record<string, number>;

const morphDelta = new THREE.Vector3();
/** vertex `i` of a mesh in world space, with morph targets at `pose` */
function vertexAt(mesh: THREE.Mesh, i: number, out: THREE.Vector3, pose?: Pose) {
  out.fromBufferAttribute(mesh.geometry.getAttribute('position'), i);
  for (const k in pose) {
    const idx = mesh.morphTargetDictionary?.[k];
    const target = idx === undefined ? undefined : mesh.geometry.morphAttributes.position?.[idx];
    if (target) out.addScaledVector(morphDelta.fromBufferAttribute(target, i), pose[k]!);
  }
  return out.applyMatrix4(mesh.matrixWorld);
}

/** Voxelises triangles (world space) into an occupancy grid; `weight` < 1 for see-through geometry (hair cards). */
function voxelise(meshes: Array<{ mesh: THREE.Mesh; weight: number }>, box: THREE.Box3, pose?: Pose): Grid {
  const size = box.getSize(new THREE.Vector3());
  const cell = Math.max(size.x, size.y, size.z) / GRID;
  const occ = new Float32Array(GRID * GRID * GRID);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3();
  const bounds = new THREE.Box3();
  for (const { mesh, weight } of meshes) {
    const pos = mesh.geometry.getAttribute('position');
    const idx = mesh.geometry.getIndex();
    const tri = idx ? idx.count / 3 : pos.count / 3;
    const at = (i: number) => (idx ? idx.getX(i) : i);
    for (let t = 0; t < tri; t++) {
      vertexAt(mesh, at(t * 3), a, pose);
      vertexAt(mesh, at(t * 3 + 1), b, pose);
      vertexAt(mesh, at(t * 3 + 2), c, pose);
      if (!bounds.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c).intersectsBox(box)) continue;
      const steps = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / (cell * 0.5)));
      for (let i = 0; i <= steps; i++)
        for (let j = 0; j <= steps - i; j++) {
          const u = i / steps, v = j / steps;
          p.copy(a).multiplyScalar(1 - u - v).addScaledVector(b, u).addScaledVector(c, v).sub(box.min).divideScalar(cell);
          const x = Math.floor(p.x), y = Math.floor(p.y), z = Math.floor(p.z);
          if (x < 0 || y < 0 || z < 0 || x >= GRID || y >= GRID || z >= GRID) continue;
          const k = (z * GRID + y) * GRID + x;
          occ[k] = Math.max(occ[k]!, weight);
        }
    }
  }
  return { occ, min: box.min.clone(), cell };
}

function sample(g: Grid, x: number, y: number, z: number) {
  const i = Math.floor((x - g.min.x) / g.cell), j = Math.floor((y - g.min.y) / g.cell), k = Math.floor((z - g.min.z) / g.cell);
  if (i < 0 || j < 0 || k < 0 || i >= GRID || j >= GRID || k >= GRID) return -1;
  return g.occ[(k * GRID + j) * GRID + i]!;
}

// fixed cosine-weighted hemisphere directions around +z (Fibonacci spiral), rotated onto each normal
const AO_RAYS = 24;
const HEMI = Array.from({ length: AO_RAYS }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / AO_RAYS);
  const phi = i * 2.399963;
  return new THREE.Vector3(r * Math.cos(phi), r * Math.sin(phi), Math.sqrt(1 - r * r));
});

function occlusion(g: Grid, p: THREE.Vector3, n: THREE.Vector3, maxDist: number) {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  const d = new THREE.Vector3();
  const step = g.cell * 0.7;
  // start off the surface along the normal: grazing rays would otherwise hit the vertex's own voxel layer
  const o0 = p.clone().addScaledVector(n, g.cell * 1.5);
  let vis = 0;
  for (const h of HEMI) {
    d.copy(h).applyQuaternion(q);
    let T = 1;
    for (let s = g.cell * 0.5; s < maxDist && T > 0.02; s += step) {
      const o = sample(g, o0.x + d.x * s, o0.y + d.y * s, o0.z + d.z * s);
      if (o < 0) break;
      if (o > 0) T *= 1 - o * (0.35 + 0.65 * (1 - s / maxDist)); // nearer occluders count more
    }
    vis += T;
  }
  return vis / AO_RAYS;
}

/** Distance through the head along -n (metres): small at ears, nostrils and lips, large elsewhere. */
function thickness(g: Grid, p: THREE.Vector3, n: THREE.Vector3, maxDist: number) {
  const step = g.cell * 0.5;
  let s = 0;
  while (s < g.cell * 3 && sample(g, p.x - n.x * s, p.y - n.y * s, p.z - n.z * s) > 0) s += step; // leave our own shell
  for (; s < maxDist; s += step) {
    const o = sample(g, p.x - n.x * s, p.y - n.y * s, p.z - n.z * s);
    if (o < 0) return maxDist;
    if (o > 0) return s;
  }
  return maxDist;
}

/** Mean curvature per vertex (1/m, unsigned), averaged over welded neighbours (UV seams duplicate vertices). */
function curvature(mesh: THREE.Mesh) {
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  const idx = geo.getIndex();
  const n = pos.count;
  const P = Array.from({ length: n }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
  const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const N = Array.from({ length: n }, (_, i) => new THREE.Vector3().fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize());
  const weld = new Map<string, number>();
  const root = P.map((p, i) => {
    const key = `${Math.round(p.x * 2e4)},${Math.round(p.y * 2e4)},${Math.round(p.z * 2e4)}`;
    if (!weld.has(key)) weld.set(key, i);
    return weld.get(key)!;
  });
  const sum = new Float32Array(n), cnt = new Float32Array(n);
  const tri = idx ? idx.count / 3 : n / 3;
  const at = (i: number) => (idx ? idx.getX(i) : i);
  const dp = new THREE.Vector3(), dn = new THREE.Vector3();
  for (let t = 0; t < tri; t++)
    for (let e = 0; e < 3; e++) {
      const i = at(t * 3 + e), j = at(t * 3 + ((e + 1) % 3));
      dp.subVectors(P[i]!, P[j]!);
      dn.subVectors(N[i]!, N[j]!);
      const l2 = dp.lengthSq();
      if (l2 < 1e-12) continue;
      const k = Math.abs(dn.dot(dp) / l2);
      for (const v of [root[i]!, root[j]!]) {
        sum[v] = sum[v]! + k;
        cnt[v] = cnt[v]! + 1;
      }
    }
  return { P, N, curv: Array.from({ length: n }, (_, i) => sum[root[i]!]! / Math.max(1, cnt[root[i]!]!)) };
}

/** the front of the mouth that is fully lit, and the depth over which light then falls to 1/e (m) */
const MOUTH_LIT = 0.009, MOUTH_FADE = 0.026;

export const isTeeth = (m: THREE.Mesh) => /^teeth/.test(m.name);
/** lips parted all round, whichever keys the head has (tools/blender/mouth_keys.py, or ARKit's) */
const openPose = (head: THREE.Mesh): Pose =>
  head.morphTargetDictionary && 'lipUpperUp' in head.morphTargetDictionary
    ? { jawOpen: 0.3, lipUpperUp: 1, lipLowerDown: 1 }
    : { jawOpen: 0.3, mouthUpperUpLeft: 0.7, mouthUpperUpRight: 0.7, mouthLowerDownLeft: 0.7, mouthLowerDownRight: 0.7 };

/**
 * Bakes a `skinBake` vertex attribute (ao, curvature, thickness, open; 0..1) and `lipLine` (src/lipline.ts) onto the head and an `aoBake` (ao) onto the
 * eyes, teeth and tongue, from the rest pose; the teeth and tongue with the mouth open, the only time they're seen (at
 * rest the lips cover them, which would bake them black), and darker towards the throat. `open` is how much light gets into a nostril: the
 * grid is too coarse for one, so the head says how deep each point is (`_hollow`, head-owyn-b14 on). Roughly 30-80 ms on a phone for the 5k-vertex head.
 */
export function bakeHead(root: THREE.Object3D) {
  const t0 = performance.now();
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && !o.userData.hairEdge && !o.userData.eyeBand) meshes.push(o as THREE.Mesh);
  });
  const head = meshes.find((m) => m.name === 'head');
  if (!head) return null;
  const box = new THREE.Box3();
  for (const m of meshes) box.expandByObject(m);
  box.expandByScalar(0.01);
  const isHair = (m: THREE.Mesh) => /hair/i.test(m.name);
  const all = voxelise(meshes.map((mesh) => ({ mesh, weight: isHair(mesh) ? 0.2 : 1 })), box);
  const solid = voxelise([{ mesh: head, weight: 1 }], box);
  const AO_DIST = 0.06, THICK_DIST = 0.04;

  const { P, N, curv } = curvature(head);
  const bake = new Float32Array(P.length * 4);
  const hollow = head.geometry.getAttribute('_hollow');
  for (let i = 0; i < P.length; i++) {
    const inside = THREE.MathUtils.clamp(hollow?.getX(i) ?? 0, 0, 1);
    bake[i * 4] = occlusion(all, P[i]!, N[i]!, AO_DIST);
    // curvature -> LUT row: 1/r with r in mm, x2 (row 1 = 2 mm radius); the low-poly mesh underestimates it
    bake[i * 4 + 1] = Math.min(1, (curv[i]! / 1000) * 2 * 3);
    bake[i * 4 + 2] = Math.max(inside, Math.min(1, thickness(solid, P[i]!, N[i]!, THICK_DIST) / THICK_DIST));
    bake[i * 4 + 3] = Math.max(0.04, (1 - inside) ** 1.5);
  }
  head.geometry.setAttribute('skinBake', new THREE.BufferAttribute(bake, 4));
  const eyes = ['eye-L', 'eye-R'].map((k) => meshes.find((m) => m.name === k)?.getWorldPosition(new THREE.Vector3()));
  const line = eyes[0] && eyes[1] ? lipLine(head, (eyes[0].distanceTo(eyes[1]) * eyesTo60(head)) / head.getWorldScale(new THREE.Vector3()).x) : null;
  head.geometry.setAttribute('lipLine', new THREE.BufferAttribute(line ?? new Float32Array(P.length * 2), 2));

  // the mouth has its own grid: about 1 mm cells, the whole head's are 3 mm
  const mouth = meshes.filter((m) => isTeeth(m) || m.name === 'tongue');
  const open = openPose(head);
  const mouthBox = new THREE.Box3();
  for (const m of mouth) mouthBox.expandByObject(m);
  const mouthGrid = mouth.some(isTeeth) ? voxelise([head, ...mouth].map((mesh) => ({ mesh, weight: 1 })), mouthBox.expandByScalar(0.025), open) : null;

  const teethBox = new THREE.Box3();
  for (const m of mouth.filter(isTeeth)) teethBox.expandByObject(m);

  const v = new THREE.Vector3(), n = new THREE.Vector3();
  for (const m of meshes) {
    if (m === head || isHair(m) || !m.geometry.getAttribute('normal')) continue;
    const pos = m.geometry.getAttribute('position'), nrm = m.geometry.getAttribute('normal');
    const nm = new THREE.Matrix3().getNormalMatrix(m.matrixWorld);
    const openGrid = mouth.includes(m) ? mouthGrid : null;
    const ao = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      vertexAt(m, i, v, openGrid ? open : undefined);
      n.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize();
      ao[i] = occlusion(openGrid ?? all, v, n, AO_DIST);
      // the rays can't see how little light comes back from the throat
      if (openGrid) ao[i]! *= Math.exp(-Math.max(0, teethBox.max.z - MOUTH_LIT - v.z) / MOUTH_FADE);
    }
    m.geometry.setAttribute('aoBake', new THREE.BufferAttribute(ao, 1));
  }
  const front = Array.from({ length: P.length }, (_, i) => i).filter((i) => N[i]!.z > 0.6);
  const aoFront = front.reduce((a, i) => a + bake[i * 4]!, 0) / Math.max(1, front.length);
  return { ms: Math.round(performance.now() - t0), vertices: P.length, aoFront: +aoFront.toFixed(3) };
}

/**
 * The same for the body under the head (src/body.ts), on a grid of its own round the neck, so the face keeps its fine one. The neck's
 * shade starts at the head's own values along the edge (`ringFar`: nearest head vertex, mm) and goes over to the body's within 25 mm.
 */
/** The hands stand clear of the head's light bake: open skin, a little more curved than the neck's. */
export function bakeHands(hands: THREE.Mesh) {
  const n = hands.geometry.getAttribute('position').count;
  hands.geometry.setAttribute('skinBake', new THREE.BufferAttribute(Float32Array.from({ length: 4 * n }, (_, i) => [1, 0.14, 1, 1][i % 4]!), 4));
  hands.geometry.setAttribute('lipLine', new THREE.BufferAttribute(new Float32Array(2 * n), 2));
}

export function bakeBody(skin: THREE.Mesh, shirt: THREE.Mesh, head: THREE.Mesh, eyeMid: THREE.Vector3, unit: number) {
  const box = new THREE.Box3(new THREE.Vector3(-170, -330, -260), new THREE.Vector3(170, -20, 60));
  box.min.multiplyScalar(unit).add(eyeMid);
  box.max.multiplyScalar(unit).add(eyeMid);
  const grid = voxelise([head, skin, shirt].map((mesh) => ({ mesh, weight: 1 })), box);
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  const shade = (m: THREE.Mesh) => {
    const pos = m.geometry.getAttribute('position'), nrm = m.geometry.getAttribute('normal');
    const nm = new THREE.Matrix3().getNormalMatrix(m.matrixWorld);
    return Float32Array.from({ length: pos.count }, (_, i) => occlusion(grid, vertexAt(m, i, v), n.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize(), 0.08));
  };
  shirt.geometry.setAttribute('aoBake', new THREE.BufferAttribute(shade(shirt), 1));
  const own = shade(skin), from = head.geometry.getAttribute('skinBake'), near = skin.geometry.getAttribute('ringFar');
  const bake = new Float32Array(4 * own.length);
  for (let i = 0; i < own.length; i++) {
    const k = THREE.MathUtils.smoothstep(near.getY(i), 0, 25), j = near.getX(i);
    const to = [own[i]!, 0.06, 1, 1];
    for (let c = 0; c < 4; c++) bake[4 * i + c] = from.getComponent(j, c) * (1 - k) + to[c]! * k;
  }
  skin.geometry.setAttribute('skinBake', new THREE.BufferAttribute(bake, 4));
  skin.geometry.setAttribute('lipLine', new THREE.BufferAttribute(new Float32Array(2 * own.length), 2));
}

// ---- pre-integrated skin LUT (Penner 2011) ---------------------------------------------------------------

// d'Eon & Luebke's six-Gaussian skin diffusion profile: variance (mm^2), RGB weight
const PROFILE: Array<[number, number, number, number]> = [
  [0.0064, 0.233, 0.455, 0.649],
  [0.0484, 0.1, 0.336, 0.344],
  [0.187, 0.118, 0.198, 0],
  [0.567, 0.113, 0.007, 0.007],
  [1.99, 0.358, 0.004, 0],
  [7.41, 0.078, 0, 0],
];

let lut: THREE.DataTexture | null = null;

/** x = N.L * 0.5 + 0.5, y = curvature (1/r, row 1 = 2 mm radius); linear RGB diffuse falloff. */
export function skinLut(size = 64) {
  if (lut) return lut;
  const H = 32;
  const data = new Uint8Array(size * H * 4);
  const STEPS = 96;
  for (let y = 0; y < H; y++) {
    const r = 1 / Math.max(((y + 0.5) / H) * 0.5, 1e-3); // radius in mm
    for (let x = 0; x < size; x++) {
      const theta = Math.acos(((x + 0.5) / size) * 2 - 1);
      const tot = [0, 0, 0], w = [0, 0, 0];
      for (let s = 0; s < STEPS; s++) {
        const a = -Math.PI + ((s + 0.5) / STEPS) * 2 * Math.PI;
        const dist = Math.abs(2 * r * Math.sin(a / 2));
        const light = Math.max(0, Math.cos(theta + a));
        for (let c = 0; c < 3; c++) {
          let R = 0;
          for (const g of PROFILE) R += g[c + 1]! * Math.exp((-dist * dist) / (2 * g[0])) / (2 * Math.PI * g[0]);
          tot[c] = tot[c]! + light * R;
          w[c] = w[c]! + R;
        }
      }
      const o = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) data[o + c] = Math.round(Math.min(1, Math.sqrt(tot[c]! / w[c]!)) * 255); // sqrt: precision in the dark end
      data[o + 3] = 255;
    }
  }
  lut = new THREE.DataTexture(data, size, H);
  lut.magFilter = lut.minFilter = THREE.LinearFilter;
  lut.wrapS = lut.wrapT = THREE.ClampToEdgeWrapping;
  lut.needsUpdate = true;
  return lut;
}

// ---- materials -------------------------------------------------------------------------------------------

export type SkinFrame = {
  eyeMid: THREE.Vector3; // in the head mesh's local space, like ipd
  ipd: number;
  wrinkles?: THREE.Texture;
  eyeLines?: boolean; // the head's normal map has the lines round his eyes (`eyeLines` in the head mesh's glTF extras)
};

/** Eye midpoint and 60 face mm (the distance between the eyes, `eyesTo60`) in the head mesh's local space (face regions are measured in these). */
export function faceFrame(root: THREE.Object3D): SkinFrame | null {
  root.updateMatrixWorld(true);
  const head = root.getObjectByName('head');
  const l = root.getObjectByName('eye-L'), r = root.getObjectByName('eye-R');
  if (!head || !l || !r) return null;
  const inv = head.matrixWorld.clone().invert();
  const a = l.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
  const b = r.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
  return { eyeMid: a.clone().add(b).multiplyScalar(0.5), ipd: a.distanceTo(b) * eyesTo60(head), eyeLines: !!head.userData.eyeLines };
}

/** The wrinkle map for this head, once (kept in `frame`; free it with the head). */
export function headWrinkles(head: THREE.Mesh, frame: SkinFrame) {
  return (frame.wrinkles ??= wrinkleTexture(mouthPlace(head, frame.eyeMid, frame.ipd), 'corrSmileShutLeft' in (head.morphTargetDictionary ?? {})));
}

/** Per frame: the wrinkles and the lip line's shade for the face's weights. */
export function setWrinkles(m: THREE.Material, weights: Record<string, number>) {
  const u = m.userData.skinUniforms as SkinUniforms | undefined;
  if (u) u.skinLipsMeet.value = lipsMeet(weights);
  if (u?.skinWrinkle.value) wrinkleWeights(weights, u.skinWrinkleL.value, u.skinWrinkleR.value, u.skinWrinkleM.value);
}

export type SkinUniforms = ReturnType<typeof makeUniforms>;

function makeUniforms(frame: SkinFrame, detail: THREE.Texture | null, look: SkinLook) {
  return {
    skinLut: { value: skinLut() },
    skinDetail: { value: detail },
    skinEyeMid: { value: frame.eyeMid.clone() },
    skinIpd: { value: frame.ipd },
    skinDetailScale: { value: 1 / (frame.ipd * look.detailTile) },
    skinDetailStrength: { value: look.detail },
    skinWrinkle: { value: frame.wrinkles ?? null },
    skinWrinkleL: { value: new THREE.Vector4() },
    skinWrinkleR: { value: new THREE.Vector4() },
    skinWrinkleM: { value: new THREE.Vector3() },
    skinLipsMeet: { value: 1 },
  };
}

/**
 * Builds the v2 skin material from the head's glTF material (or a clay colour), keeping map and morph targets.
 * Features are compile-time defines, so switching them rebuilds the program.
 */
export function makeSkinMaterial(base: THREE.MeshStandardMaterial, f: SkinFeatures, frame: SkinFrame, detail: THREE.Texture | null, clay?: THREE.Color, look: SkinLook = SKIN_LOOK, layers?: { uniforms: LayerUniforms; body?: boolean }) {
  const m = new THREE.MeshPhysicalMaterial({
    map: clay ? null : base.map,
    // the head's own fine relief (from his photos); clay shows the mesh alone
    normalMap: f.detail && !clay ? base.normalMap : null,
    normalScale: base.normalScale,
    color: clay ?? base.color,
    roughness: Math.min(1, base.roughness * look.rough),
    metalness: 0,
    side: base.side,
    ior: 1.4, // F0 ~ 0.028 (skin), not the 0.04 of the 1.5 default
    specularIntensity: 1,
  });
  if (f.dual) {
    m.sheen = look.sheen; // vellus hair / grazing softness
    m.sheenRoughness = 0.6;
    m.sheenColor = new THREE.Color(0xffe0d0);
  }
  const uniforms = makeUniforms(frame, detail, look);
  const defines: Record<string, string> = {};
  if (f.sss) defines.SKIN_SSS = '';
  else defines.SKIN_WRAP = '';
  if (f.detail && detail) defines.SKIN_DETAIL = '';
  const wrinkle = f.wrinkle && !!frame.wrinkles;
  if (wrinkle) defines.SKIN_WRINKLE = '';
  if (wrinkle && frame.eyeLines && m.normalMap) defines.SKIN_EYE_LINES_BAKED = '';
  if (f.ao) defines.SKIN_AO = '';
  if (f.dual) defines.SKIN_DUAL = '';
  if (f.trans) defines.SKIN_TRANS = '';
  if (layers) defines.SKIN_LAYERS = '';
  if (layers?.body) defines.SKIN_LAYERS_BODY = '';
  m.defines = { ...(m.defines ?? {}), ...defines };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, layers?.uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 skinBake;\nattribute vec2 lipLine;\nvarying vec2 vLipLine;\nvarying vec4 vSkinBake;\nvarying vec3 vSkinPos;\nvarying vec3 vSkinNrm;${wrinkle ? '\nvarying vec3 vSkinRest;' : ''}${layers ? '\n' + LAYER_VERTEX_PARS : ''}`)
      .replace('#include <morphtarget_vertex>', `#include <morphtarget_vertex>\nvSkinBake = skinBake;\nvLipLine = lipLine;\nvSkinPos = transformed;\nvSkinNrm = objectNormal;${wrinkle ? '\nvSkinRest = position;' : ''}${layers ? '\n' + LAYER_VERTEX : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${SKIN_PARS}${wrinkle ? WRINKLE_PARS : ''}${layers ? LAYER_PARS : ''}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${SKIN_DIRECT}`)
      .replace('#include <map_pars_fragment>', `#include <map_pars_fragment>\n${wrinkle ? WRINKLE_LINES : ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${SKIN_SURFACE}${wrinkle ? WRINKLE_SURFACE : ''}${LIP_LINE_SURFACE}${layers ? LAYER_SURFACE : ''}`)
      .replace('#include <normal_fragment_maps>', `${defines.SKIN_EYE_LINES_BAKED === undefined ? '#include <normal_fragment_maps>' : BAKED_EYE_LINES}\n${layers ? SKIN_NORMAL.replace('skinDetailStrength *', 'skinDetailStrength * layerDetail *') : SKIN_NORMAL}${wrinkle ? WRINKLE_NORMAL : ''}${layers ? LAYER_NORMAL : ''}`)
      .replace('#include <lights_fragment_begin>', shadowTint(THREE.ShaderChunk.lights_fragment_begin))
      .replace('#include <aomap_fragment>', SKIN_AO_FRAGMENT)
      .replace(/RE_Direct\(/g, 'RE_Direct_Skin(');
  };
  m.customProgramCacheKey = () => 'skin-v2:' + Object.keys(defines).sort().join(',');
  m.userData.skinUniforms = uniforms;
  // for the node material (src/tsl/)
  m.userData.skin = { sss: f.sss, detail: !!(f.detail && detail), wrinkle, eyeLinesBaked: defines.SKIN_EYE_LINES_BAKED !== undefined, ao: f.ao, dual: f.dual, trans: f.trans, layers };
  return m;
}

/** Red-shifted penumbra: shadowed light keeps more red (light scattered under the shadow edge). */
function shadowTint(chunk: string) {
  return chunk.replace(
    /directLight\.color \*= (\( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap[^;]*);/,
    'directLight.color *= skinShadowTint( $1 );',
  );
}

const SKIN_PARS = /* glsl */ `
uniform sampler2D skinLut;
uniform sampler2D skinDetail;
uniform vec3 skinEyeMid;
uniform float skinIpd;
uniform float skinDetailScale;
uniform float skinDetailStrength;
uniform float skinLipsMeet;
uniform mat3 normalMatrix;
varying vec4 vSkinBake;
varying vec2 vLipLine;
varying vec3 vSkinPos;
varying vec3 vSkinNrm;
float skinCavity = 1.0;
float skinGroove = 1.0; // light lost at the bottom of an expression wrinkle
float skinTransMask = 0.0;
vec3 skinShadowTint( float s ) {
  #ifdef SKIN_SSS
    return pow( vec3( s ), vec3( 0.85, 1.0, 1.06 ) );
  #else
    return vec3( s );
  #endif
}
// face regions in units of the interocular distance from the eye midpoint (x across, y up, z forward)
float skinRegionRough( vec3 f ) {
  float tzone = smoothstep( 0.55, 0.25, abs( f.x ) ) * smoothstep( -1.0, -0.6, f.y ); // nose and centre of the forehead
  float forehead = smoothstep( 0.25, 0.55, f.y ) * smoothstep( 1.1, 0.6, abs( f.x ) );
  float chin = smoothstep( -1.45, -1.7, f.y ) * smoothstep( 0.6, 0.3, abs( f.x ) );
  float lips = smoothstep( 0.18, 0.08, abs( f.y + 1.2 ) ) * smoothstep( 0.45, 0.3, abs( f.x ) );
  float cheeks = smoothstep( 0.4, 0.75, abs( f.x ) ) * smoothstep( 0.1, -0.2, f.y ) * smoothstep( -1.5, -1.0, f.y );
  float k = 1.0;
  k = mix( k, 0.85, max( tzone, forehead * 0.8 ) );
  k = mix( k, 0.85, chin );
  k = mix( k, 0.8, lips );
  k = mix( k, 1.0, cheeks );
  return k;
}
float skinRegionDetail( vec3 f ) {
  float lids = smoothstep( 0.22, 0.12, abs( f.y - 0.02 ) ) * smoothstep( 0.2, 0.35, abs( f.x ) ) * smoothstep( 0.75, 0.6, abs( f.x ) );
  float lips = smoothstep( 0.18, 0.08, abs( f.y + 1.2 ) ) * smoothstep( 0.45, 0.3, abs( f.x ) );
  float nose = smoothstep( 0.3, 0.15, abs( f.x ) ) * smoothstep( -0.3, -0.5, f.y ) * smoothstep( -1.05, -0.85, f.y );
  return ( 1.0 - 0.6 * lids - 0.7 * lips ) * ( 1.0 + 0.4 * nose );
}
`;

const SKIN_SURFACE = /* glsl */ `
vec3 skinFace = ( vSkinPos - skinEyeMid ) / skinIpd;
// only ears and nostril wings are thin enough to glow; the -n thickness probe also finds the mouth bag behind the lips
skinTransMask = max( 0.6 * smoothstep( 1.0, 1.25, abs( skinFace.x ) ), 0.35 * smoothstep( 0.45, 0.3, abs( skinFace.x ) ) * smoothstep( 0.12, 0.0, abs( skinFace.y + 0.85 ) ) );
#ifdef SKIN_DETAIL
  vec3 skinW = pow( abs( normalize( vSkinNrm ) ), vec3( 4.0 ) );
  skinW /= skinW.x + skinW.y + skinW.z;
  vec3 skinP = vSkinPos * skinDetailScale;
  vec4 skinTx = texture2D( skinDetail, skinP.zy );
  vec4 skinTy = texture2D( skinDetail, skinP.xz );
  vec4 skinTz = texture2D( skinDetail, skinP.xy );
  vec4 skinT = skinTx * skinW.x + skinTy * skinW.y + skinTz * skinW.z;
  skinCavity = mix( 1.0, skinT.a, 0.8 );
  roughnessFactor *= 1.0 + ( skinT.b - 0.5 ) * 0.5;
#endif
roughnessFactor = clamp( roughnessFactor * skinRegionRough( skinFace ), 0.25, 1.0 );
`;

const SKIN_NORMAL = /* glsl */ `
#ifdef SKIN_DETAIL
{
  vec2 tx = skinTx.rg * 2.0 - 1.0, ty = skinTy.rg * 2.0 - 1.0, tz = skinTz.rg * 2.0 - 1.0;
  // UDN triplanar blend in object space (pores are isotropic, so the per-axis sign doesn't matter)
  vec3 d = vec3( 0.0, tx.y, tx.x ) * skinW.x + vec3( ty.x, 0.0, ty.y ) * skinW.y + vec3( tz.x, tz.y, 0.0 ) * skinW.z;
  normal = normalize( normal + normalMatrix * d * skinDetailStrength * skinRegionDetail( skinFace ) * faceDirection );
}
#endif
`;

const SKIN_DIRECT = /* glsl */ `
void RE_Direct_Skin( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  float NoL = dot( geometryNormal, directLight.direction );
  float dotNL = saturate( NoL );
  vec3 irradiance = dotNL * directLight.color;
  #if defined( SKIN_SSS )
    vec3 sss = texture2D( skinLut, vec2( NoL * 0.5 + 0.5, vSkinBake.y ) ).rgb;
    vec3 diffIrr = sss * sss * directLight.color;
  #elif defined( SKIN_WRAP )
    vec3 w = vec3( 0.22, 0.1, 0.07 );
    vec3 diffIrr = saturate( ( NoL + w ) / ( ( 1.0 + w ) * ( 1.0 + w ) ) ) * directLight.color;
  #else
    vec3 diffIrr = irradiance;
  #endif
  #ifdef USE_SHEEN
    sheenSpecularDirect += irradiance * BRDF_Sheen( directLight.direction, geometryViewDir, geometryNormal, material.sheenColor, material.sheenRoughness );
  #endif
  vec3 spec = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
  #ifdef SKIN_DUAL
    PhysicalMaterial broad = material;
    broad.roughness = min( 1.0, material.roughness * 1.7 );
    PhysicalMaterial sharp = material;
    sharp.roughness = max( 0.2, material.roughness * 0.8 );
    spec = 0.8 * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, sharp ) + 0.2 * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, broad );
  #endif
  float specOcc = skinCavity;
  #ifdef SKIN_AO
    specOcc *= mix( 1.0, vSkinBake.x, 0.6 ) * vSkinBake.w;
  #endif
  reflectedLight.directSpecular += irradiance * spec * material.multiScatteringCompensation * specOcc;
  vec3 halfDir = normalize( directLight.direction + geometryViewDir );
  vec3 F = F_Schlick( material.specularColor, material.specularF90, saturate( dot( geometryViewDir, halfDir ) ) );
  float diffOcc = 1.0;
  #ifdef SKIN_AO
    diffOcc = mix( 1.0, vSkinBake.x, 0.25 ) * vSkinBake.w; // creases lower than the shadow map resolves
  #endif
  diffOcc *= skinGroove;
  reflectedLight.directDiffuse += diffIrr * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - F ) * diffOcc;
  #ifdef SKIN_TRANS
    // light through thin parts (ears, nostril wings) from lights behind the head
    float thin = ( 1.0 - smoothstep( 0.04, 0.3, vSkinBake.z ) ) * skinTransMask;
    float back = pow( saturate( dot( geometryViewDir, -normalize( directLight.direction + geometryNormal * 0.4 ) ) ), 4.0 );
    float through = saturate( -NoL );
    reflectedLight.directDiffuse += directLight.color * material.diffuseContribution * vec3( 1.0, 0.3, 0.14 ) * thin * through * ( 0.15 + back ) * 0.6;
  #endif
}
`;

const SKIN_AO_FRAGMENT = /* glsl */ `
#ifdef SKIN_AO
{
  float ambientOcclusion = mix( 1.0, vSkinBake.x, 0.85 ) * vSkinBake.w * mix( 1.0, skinCavity, 0.5 );
  vec3 aoTint = mix( vec3( ambientOcclusion ), pow( vec3( ambientOcclusion ), vec3( 0.75, 1.0, 1.1 ) ), 0.3 ); // occluded skin bleeds red
  reflectedLight.indirectDiffuse *= aoTint;
  #if defined( USE_SHEEN )
    sheenSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
  #endif
}
#else
  reflectedLight.indirectSpecular *= skinCavity;
#endif
`;

/**
 * Baked AO (`aoBake` attribute) on eyes, teeth and tongue: darker mouth interior and eye corners. `direct`: how much of
 * it the direct light gets too.
 */
export function patchAo(m: THREE.Material, direct = 0.4) {
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (s, r) => {
    prev?.call(m, s, r);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aoBake;\nvarying float vAoBake;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAoBake = aoBake;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAoBake;').replace(
      '#include <aomap_fragment>',
      `#include <aomap_fragment>
      reflectedLight.indirectDiffuse *= vAoBake;
      reflectedLight.indirectSpecular *= vAoBake * vAoBake;
      reflectedLight.directDiffuse *= mix( 1.0, vAoBake, ${direct.toFixed(2)} );
      reflectedLight.directSpecular *= vAoBake;`,
    );
  };
  m.customProgramCacheKey = () => prevKey() + '|ao-bake:' + direct + m.type;
  m.userData.aoDirect = direct; // for the node material (src/tsl/)
  m.needsUpdate = true;
}
