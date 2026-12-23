// Headless render page for the likeness suite (driven by tools/likeness/run.mjs through Playwright).
// Loads the GLB with the client's own parser (src/head.ts) and renders it from an OpenCV-style camera
// (R, t: X_cam = R X + t, x right, y down, z forward; pinhole fx = fy, principal point at the image centre)
// under fixed, neutral lighting.
import * as THREE from 'three';
import { parseHeadGlb, type MorphMap } from '../../src/head';
import { isHairMaterial } from '../../src/hair';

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
  morphs?: Record<string, number>;
  background?: number; // default grey; the mouth-hole check renders against magenta
  hideHair?: boolean; // hair cards hidden (the mouth-hole check: far-cheek beard would cover the hole)
  cullHeadBack?: boolean; // head skin single-sided (the GLB's is double-sided: the inside of the shell is not a mouth)
}

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x808080);
const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
scene.add(camera);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 1.4); // headlight: soft, frontal, no strong modelling
key.position.set(0, 0.3, 1);
camera.add(key);
key.target.position.set(0, 0, -1);
camera.add(key.target);
const clayMat = new THREE.MeshStandardMaterial({ color: 0xb8b0a8, roughness: 0.7 });

let model: THREE.Object3D | null = null;
let morphs: MorphMap = new Map();
const original = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
const sides = new Map<THREE.Material, THREE.Side>();

async function load(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GLB HTTP ${res.status}`);
  const parsed = await parseHeadGlb(await res.arrayBuffer(), '/');
  if (model) scene.remove(model);
  model = parsed.scene;
  morphs = parsed.morphs;
  original.clear();
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) original.set(m, m.material);
  });
  scene.add(model);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  return { min: box.min.toArray(), max: box.max.toArray(), morphs: [...morphs.keys()].length };
}

function setView(v: View) {
  renderer.setPixelRatio(1);
  renderer.setSize(v.w, v.h, false);
  (scene.background as THREE.Color).setHex(v.background ?? 0x808080);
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
  for (const [mesh, mat] of original) {
    mesh.material = v.clay ? clayMat : mat;
    mesh.visible = !(v.hideHair && isHairMaterial(Array.isArray(mat) ? mat[0] : mat));
    if (mesh.name === 'head' && !Array.isArray(mesh.material)) {
      const m = mesh.material;
      if (!sides.has(m)) sides.set(m, m.side);
      m.side = v.cullHeadBack ? THREE.FrontSide : sides.get(m)!;
    }
  }
}

function render(v: View) {
  setView(v);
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

(window as unknown as { likeness: unknown }).likeness = { load, render, raycast, ready: true };
