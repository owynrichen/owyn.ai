// Headless render page for the likeness suite (driven by tools/likeness/run.mjs through Playwright).
// Loads the GLB with the client's own parser (src/head.ts) and renders it from an OpenCV-style camera
// (R, t: X_cam = R X + t, x right, y down, z forward; pinhole fx = fy, principal point at the image centre)
// under fixed, neutral lighting. ?shading=v2 applies the client's skin shader (src/skin.ts) under the same lights;
// ?shading=site also swaps the neutral lights for the site's v2 rig and tone mapping (src/lighting.ts).
import * as THREE from 'three';
import { parseHeadGlb, type MorphMap } from '../../src/head';
import { setupEyes } from '../../src/eyes';
import { HeadPulls, type Pulls } from '../../src/facepulls';
import { HAIR_LOOK, type HairLook } from '../../src/hairlook';
import { isHairMaterial, setHairLook, setWind, WIND_PRESETS, type Wind } from '../../src/hair';
import { setupLighting } from '../../src/lighting';
import { bakeHead, DETAIL_URL, faceFrame, headWrinkles, isTeeth, makeSkinMaterial, patchAo, setWrinkles, SKIN_LOOK, TIER_FEATURES } from '../../src/skin';
import { followLips, isOral, makeOralMaterial } from '../../src/oral';
import { placeOf } from './uvplace';

const query = new URLSearchParams(location.search);
const shading = query.get('shading') ?? 'v1';
const off = (query.get('off') ?? '').split(',').filter(Boolean); // features to switch off, e.g. off=ao,sss

// ?look=beardLength:1,rough:0.9: hair and beard (src/hairlook.ts) or skin (src/skin.ts SKIN_LOOK) numbers other than the defaults
const look = (query.get('look') ?? '').split(',').filter(Boolean).map((s) => s.split(':') as [string, string]);
const lookFor = (known: object) => Object.fromEntries(look.filter(([k]) => k in known).map(([k, v]) => [k, Number(v)]));
const queryLook = lookFor(HAIR_LOOK);
setHairLook(queryLook);
let shownLook = '{}';
const skinLook = { ...SKIN_LOOK, ...lookFor(SKIN_LOOK) };

export interface View {
  w: number; // output (crop) size in px
  h: number;
  fullW: number; // full image size in the same px units; the crop sits at (offX, offY)
  fullH: number;
  offX: number;
  offY: number;
  fy: number;
  R: number[][];
  t: number[];
  clay?: boolean;
  clayHair?: boolean; // clay skin/eyes/teeth, but the hair, lashes and eye bands as shipped (hair review; safe to view)
  morphs?: Record<string, number>;
  look?: Partial<HairLook>; // hair and beard settings for this view, over ?look=
  background?: number; // default grey; the mouth-hole check renders against magenta
  hideHair?: boolean; // hair cards hidden (the mouth-hole check: far-cheek beard would cover the hole)
  cullHeadBack?: boolean; // head skin single-sided (the GLB's is double-sided: the inside of the shell is not a mouth)
  bald?: boolean; // every hair pass hidden (cards, edge pass, beard shells): the reference for the hair-quality masks
  wind?: Wind; // hair wind (src/hair.ts); default off
  time?: number; // s on the wind clock (deterministic sequences)
  /** measurement passes on the head skin alone, everything else hidden (realism.py): 'albedo' = unlit base colour
   * (photo-/scan-derived: metrics only, never view), 'normal' = view-space normals */
  pass?: 'albedo' | 'normal';
  /** the video overlay (tools/overlay): nothing behind the head (needs ?alpha), eyes turned (radians, yaw to his left,
   * pitch up), wrinkles from the morphs, and clay with teeth and tongue in plain colours
   * and the (synthetic) eyes, so a detector sees lips and lids */
  transparent?: boolean;
  gaze?: { yaw: number; pitch: number };
  wrinkles?: boolean;
  clayMouth?: boolean;
}

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: query.has('alpha') });
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const backdrop = new THREE.Color(0x808080);
scene.background = backdrop;
const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
scene.add(camera);
const lighting = shading === 'site' ? setupLighting(renderer, scene, 'v2') : null;
if (!lighting) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.4); // headlight: soft, frontal, no strong modelling
  key.position.set(0, 0.3, 1);
  camera.add(key);
  key.target.position.set(0, 0, -1);
  camera.add(key.target);
}
const clayMat = new THREE.MeshStandardMaterial({ color: 0xb8b0a8, roughness: 0.7 });
const teethMat = new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.35 });
const tongueMat = new THREE.MeshStandardMaterial({ color: 0x9a5a58, roughness: 0.5 });
const normalMat = new THREE.MeshNormalMaterial();
const albedoMat = new THREE.MeshBasicMaterial();

let model: THREE.Object3D | null = null;
let morphs: MorphMap = new Map();
let hairCtl: { setTime?(t: number | null): void } | null = null;
const original = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
const sides = new Map<THREE.Material, THREE.Side>();

/** `pulls`: changes to its keys first (src/facepulls.ts), as the client applies saved ones */
async function load(url: string, pulls: Pulls = {}) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GLB HTTP ${res.status}`);
  const parsed = await parseHeadGlb(await res.arrayBuffer(), '/', (s) => void HeadPulls.of(s)?.set(pulls));
  if (model) scene.remove(model);
  model = parsed.scene;
  morphs = parsed.morphs;
  hairCtl = parsed.hair;
  original.clear();
  parsed.hair?.setBeard((query.get('tier') as 'high' | 'mid' | 'low' | null) ?? 'high');
  if (shading !== 'v1') await applySkin(model, parsed.hair);
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) original.set(m, m.material);
  });
  scene.add(model);
  model.updateMatrixWorld(true);
  // the skin's own vertices at rest: three's quick box adds up the reach of every shape key, and hair would move it too
  const box = new THREE.Box3().setFromObject(model.getObjectByName('head') ?? model, true);
  return { min: box.min.toArray(), max: box.max.toArray(), morphs: [...morphs.keys()].length, keys: [...morphs.keys()] };
}

async function applySkin(root: THREE.Object3D, hair: { setSoft(on: boolean): void; setBeard?(tier: 'high' | 'mid' | 'low' | 'off'): void } | null) {
  const detail = await new THREE.TextureLoader().loadAsync(DETAIL_URL).catch(() => null);
  if (detail) {
    detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
    detail.colorSpace = THREE.NoColorSpace;
  }
  bakeHead(root);
  const eyeOcc = setupEyes(root);
  const frame = faceFrame(root);
  const head = root.getObjectByName('head') as THREE.Mesh | undefined;
  if (!frame || !head) return;
  const f = { ...TIER_FEATURES.high, shadow: shading === 'site' };
  for (const k of off) if (k in f) (f as Record<string, boolean>)[k] = false;
  eyeOcc?.set(f);
  hair?.setSoft(f.hairsoft);
  hair?.setBeard?.((query.get('tier') as 'high' | 'mid' | 'low' | null) ?? 'high');
  headWrinkles(head, frame);
  head.material = makeSkinMaterial(head.material as THREE.MeshStandardMaterial, f, frame, detail, undefined, skinLook);
  const done = new Set<THREE.Material>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = f.shadow && !/^eye/i.test(m.name) && !m.userData.hairEdge && !m.userData.eyeBand;
    m.receiveShadow = f.shadow && !isTeeth(m) && !isOral(m);
    if (isOral(m)) {
      m.material = makeOralMaterial(m, f);
      followLips(m, head);
    } else if (m !== head && m.geometry.getAttribute('aoBake') && !done.has(m.material as THREE.Material)) {
      done.add(m.material as THREE.Material);
      patchAo(m.material as THREE.Material, isTeeth(m) ? 0.8 : 0.4);
    }
  });
  if (lighting) {
    lighting.fitShadow(new THREE.Box3().setFromObject(root, true));
    lighting.setShadows(f.shadow, 1024);
  }
}

function setView(v: View) {
  renderer.setPixelRatio(1);
  renderer.setSize(v.w, v.h, false);
  backdrop.setHex(v.background ?? 0x808080);
  scene.background = v.transparent ? null : backdrop;
  camera.fov = (2 * Math.atan(v.fullH / 2 / v.fy) * 180) / Math.PI;
  camera.aspect = v.fullW / v.fullH;
  camera.setViewOffset(v.fullW, v.fullH, v.offX, v.offY, v.w, v.h);
  const R = v.R;
  const row = (i: number) => new THREE.Vector3(R[i]![0], R[i]![1], R[i]![2]);
  const x = row(0), y = row(1).negate(), z = row(2).negate();
  const tv = new THREE.Vector3(...(v.t as [number, number, number]));
  // C = -R^T t
  const C = new THREE.Vector3(
    -(R[0]![0]! * tv.x + R[1]![0]! * tv.y + R[2]![0]! * tv.z),
    -(R[0]![1]! * tv.x + R[1]![1]! * tv.y + R[2]![1]! * tv.z),
    -(R[0]![2]! * tv.x + R[1]![2]! * tv.y + R[2]![2]! * tv.z),
  );
  const m = new THREE.Matrix4().makeBasis(x, y, z);
  camera.quaternion.setFromRotationMatrix(m);
  camera.position.copy(C);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  for (const list of morphs.values()) for (const [mesh, idx] of list) mesh.morphTargetInfluences![idx] = 0;
  for (const [name, val] of Object.entries(v.morphs ?? {})) {
    for (const [mesh, idx] of morphs.get(name) ?? []) mesh.morphTargetInfluences![idx] = val;
  }
  for (const n of ['eye-L', 'eye-R']) {
    const eye = model?.getObjectByName(n);
    if (!eye || (!v.gaze && !eye.userData.rest)) continue;
    const rest = (eye.userData.rest ??= eye.quaternion.clone()) as THREE.Quaternion;
    eye.quaternion.setFromEuler(new THREE.Euler(-(v.gaze?.pitch ?? 0), v.gaze?.yaw ?? 0, 0, 'YXZ')).multiply(rest);
  }
  // hair grown after the load (long strands, another tier's) is hidden and shaded like the rest
  model?.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !original.has(m)) original.set(m, m.material);
  });
  for (const [mesh, mat] of original) {
    // without `wrinkles`: the face at rest, which has some too
    if (mesh.name === 'head') setWrinkles(mat as THREE.Material, v.wrinkles ? v.morphs ?? {} : {});
    const hairMesh = isHairMaterial(Array.isArray(mat) ? mat[0] : mat) || mesh.userData.hairEdge || mesh.userData.eyeBand;
    mesh.material = v.clay || (v.clayHair && !hairMesh) ? clayMat : mat;
    if (v.clayMouth && !hairMesh) mesh.material = /^eye-[LR]$/.test(mesh.name) ? mat : isTeeth(mesh) ? teethMat : isOral(mesh) ? tongueMat : mesh.material;
    mesh.visible = !(v.hideHair && (isHairMaterial(Array.isArray(mat) ? mat[0] : mat) || mesh.userData.hairEdge)) && !(v.clay && (mesh.userData.hairEdge || mesh.userData.eyeBand))
      && !(v.bald && (isHairMaterial(Array.isArray(mat) ? mat[0] : mat) || mesh.userData.hairEdge));
    if (v.pass) {
      mesh.visible = mesh.name === 'head';
      if (mesh.visible) {
        albedoMat.map = (mat as THREE.MeshStandardMaterial).map;
        albedoMat.toneMapped = false;
        mesh.material = v.pass === 'albedo' ? albedoMat : normalMat;
      }
    }
    if (mesh.name === 'head' && !Array.isArray(mesh.material)) {
      const m = mesh.material;
      if (!sides.has(m)) sides.set(m, m.side);
      m.side = v.cullHeadBack ? THREE.FrontSide : sides.get(m)!;
    }
  }
}

function render(v: View) {
  setView(v);
  setWind(v.wind ?? WIND_PRESETS.off);
  hairCtl?.setTime?.(v.time ?? 0);
  const look = JSON.stringify(v.look ?? {});
  if (look !== shownLook) {
    shownLook = look;
    setHairLook({ ...HAIR_LOOK, ...queryLook, ...v.look });
    // the head on screen takes a new look in the frame that draws it; new strands show in the next one
    renderer.render(scene, camera);
  }
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL('image/png');
}

/** 3D model-space points under crop pixels (u, v); null where the ray misses the head. */
function raycast(v: View, pts: number[][]) {
  setView(v);
  const rc = new THREE.Raycaster();
  const targets: THREE.Object3D[] = [];
  model?.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) targets.push(o);
  });
  return pts.map(([u, w]) => {
    rc.setFromCamera(new THREE.Vector2((u! / v.w) * 2 - 1, -((w! / v.h) * 2 - 1)), camera);
    const hit = rc.intersectObjects(targets, false)[0];
    return hit ? hit.point.toArray() : null;
  });
}

/** Head-skin points and unit normals [x, y, z, nx, ny, nz] under view pixels (null where the ray misses the head). */
function skinPoints(v: View, pts: number[][]) {
  setView(v);
  const head = model?.getObjectByName('head');
  if (!head) return pts.map(() => null);
  const rc = new THREE.Raycaster();
  return pts.map(([u, w]) => {
    rc.setFromCamera(new THREE.Vector2((u! / v.w) * 2 - 1, -((w! / v.h) * 2 - 1)), camera);
    const hit = rc.intersectObject(head, false)[0];
    return hit ? [...hit.point.toArray(), ...hit.face!.normal.clone().transformDirection(head.matrixWorld).toArray()] : null;
  });
}

/** Resolution and beard-shell numbers of the loaded head (no pixels): texture size, median texels per mm on the
 * front of the face, shell count, and the strand length of the beard in mm (area-unweighted over beard vertices). */
function headStats() {
  const head = model?.getObjectByName('head') as THREE.Mesh | undefined;
  if (!head) return null;
  const g = head.geometry;
  const pos = g.getAttribute('position'), nrm = g.getAttribute('normal'), uv = g.getAttribute('uv'), idx = g.index!;
  const map = (original.get(head) as THREE.MeshStandardMaterial).map;
  const img = map?.image as { width: number; height: number } | undefined;
  const P = [0, 1, 2].map(() => new THREE.Vector3());
  const dens: number[] = [];
  for (let t = 0; t < idx.count; t += 3) {
    const i = [0, 1, 2].map((k) => idx.getX(t + k));
    if (nrm.getZ(i[0]!) < 0.6 * Math.hypot(nrm.getX(i[0]!), nrm.getY(i[0]!), nrm.getZ(i[0]!))) continue;
    i.forEach((k, j) => P[j]!.fromBufferAttribute(pos, k).applyMatrix4(head.matrixWorld));
    const area = P[1]!.sub(P[0]!).cross(P[2]!.sub(P[0]!)).length() / 2;
    const [a, b, c] = i.map((k) => [uv.getX(k), uv.getY(k)]) as [number[], number[], number[]];
    const uvA = Math.abs((b[0]! - a[0]!) * (c[1]! - a[1]!) - (c[0]! - a[0]!) * (b[1]! - a[1]!)) / 2;
    if (area > 1e-10 && img) dens.push(Math.sqrt((uvA * img.width * img.height) / area) / 1000);
  }
  const med = (v: number[]) => v.sort((x, y) => x - y)[Math.floor(v.length / 2)] ?? null;
  const shells = head.children.find((o) => o.name === 'beard-shells') as THREE.Mesh | undefined;
  const sg = shells?.geometry as THREE.InstancedBufferGeometry | undefined;
  const len = sg?.getAttribute('_beardlen'), dn = sg?.getAttribute('_beard'), sc = sg?.getAttribute('_shellscalp');
  const L: number[] = [];
  if (len && dn && sc) for (let i = 0; i < len.count; i++) if (dn.getX(i) > 0.5 && sc.getX(i) < 0.5) L.push(len.getX(i) * 1000);
  return { texW: img?.width, texH: img?.height, texelPerMm: med(dens), shells: sg?.instanceCount ?? 0, beardLenMmMedian: L.length ? med(L) : 0, beardLenMmMax: L.length ? Math.max(...L) : 0 };
}

/** The midpoint between the eyeballs, world space. */
function eyes() {
  const at = ['eye-L', 'eye-R'].map((n) => model!.getObjectByName(n)!.getWorldPosition(new THREE.Vector3()));
  return at[0]!.add(at[1]!).multiplyScalar(0.5).toArray();
}

/** Each eyeball's centre and radius, world space: his left, then his right. */
function eyeballs() {
  return ['eye-L', 'eye-R'].map((n) => {
    const eye = model!.getObjectByName(n) as THREE.Mesh;
    eye.geometry.computeBoundingSphere();
    const s = eye.geometry.boundingSphere!.clone().applyMatrix4(eye.matrixWorld);
    return { c: s.center.toArray(), r: s.radius };
  });
}

/** World positions of the head mesh's vertices `ids` (rest pose); the CI smoke's anchors in place of landmarks. */
function vertices(ids: number[]) {
  const head = model!.getObjectByName('head') as THREE.Mesh;
  const pos = head.geometry.getAttribute('position');
  return { count: pos.count, points: ids.map((i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(head.matrixWorld).toArray()) };
}

/** Where each place of the skin image sits on the loaded head, world space (uvplace.ts); a place that isn't found stays at its `near`. */
function atUv(uv: Record<string, [number, number]>, near: Record<string, number[]>) {
  const head = model!.getObjectByName('head') as THREE.Mesh;
  const g = head.geometry, map = (original.get(head) as THREE.MeshStandardMaterial).map;
  const tex = (g.getAttribute('uv') as THREE.BufferAttribute).clone();
  if (map) { map.updateMatrix(); tex.applyMatrix3(map.matrix); }
  const world = head.matrixWorld, inv = world.clone().invert();
  const scale = new THREE.Vector3().setFromMatrixScale(world).x;
  return Object.fromEntries(Object.entries(near).map(([i, p]) => {
    const q = uv[i] && placeOf(uv[i], new THREE.Vector3(...(p as [number, number, number])).applyMatrix4(inv).toArray(), g.getAttribute('position') as THREE.BufferAttribute, tex, g.index!, 0.012 / scale);
    return [i, q ? new THREE.Vector3(...(q as [number, number, number])).applyMatrix4(world).toArray() : p];
  }));
}

/** The head vertex closest to each point (-1 for null). */
function nearestVertices(pts: Array<number[] | null>) {
  const { count } = vertices([]);
  const all = vertices(Array.from({ length: count }, (_, i) => i)).points;
  return pts.map((p) => {
    if (!p) return -1;
    let best = -1, d = Infinity;
    all.forEach((q, i) => {
      const e = Math.hypot(q[0]! - p[0]!, q[1]! - p[1]!, q[2]! - p[2]!);
      if (e < d) { d = e; best = i; }
    });
    return best;
  });
}

/** The graphics card that draws, as the browser names it. */
function gpuName() {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

/** Draw calls and triangles of the last render. */
const drawStats = () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles });

(window as unknown as { likeness: unknown }).likeness = { load, eyes, eyeballs, render, raycast, skinPoints, headStats, vertices, nearestVertices, atUv, drawStats, gpuName, ready: true };
