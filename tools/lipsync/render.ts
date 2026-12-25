// Clay-only mouth close-up of a head GLB for tools/lipsync/strips.ts (never photo textures).
import * as THREE from 'three';
import { VIEW_DROP } from './view';
import { HeadPulls, type Pulls } from '../../src/facepulls';
import { parseHeadGlb, type MorphMap } from '../../src/head';

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x202020);
scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 1.2));
const key = new THREE.DirectionalLight(0xffffff, 1.8);
key.position.set(0.5, 0.6, 1);
scene.add(key);
const camera = new THREE.PerspectiveCamera(11, innerWidth / innerHeight, 0.01, 10);
let morphs: MorphMap = new Map();
const meshes: THREE.Mesh[] = [];

const label = document.createElement('div');
label.style.cssText = 'position:fixed;left:4px;top:2px;font:13px sans-serif;color:#fff';
document.body.appendChild(label);

/** The camera looks down on the mouth as the client's does. `yaw`: degrees the camera turns round the mouth (35 shows protrusion and the F/V tuck); `hair`: keep the beard; `face`: the whole face from the front, framed as in Owyn's reference video, for MediaPipe (tools/lipsync/face.ts) */
async function load(url: string, yaw: number, hair = false, face = false, pulls: Pulls = {}) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GLB HTTP ${res.status}`);
  const parsed = await parseHeadGlb(await res.arrayBuffer(), '/', (s) => HeadPulls.of(s)?.set(pulls));
  morphs = parsed.morphs;
  scene.add(parsed.scene);
  const clay = new THREE.MeshStandardMaterial({ color: 0xb9aea4, roughness: 0.55 });
  const teeth = new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.35 });
  const tongue = new THREE.MeshStandardMaterial({ color: 0x9a5a58, roughness: 0.5 });
  parsed.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes.push(mesh);
    if (/hair/i.test(mesh.name)) {
      if (!hair) mesh.visible = false;
      return; // the hair atlas is synthetic
    }
    mesh.material = /teeth/.test(mesh.name) ? teeth : mesh.name === 'tongue' ? tongue : clay;
  });
  parsed.scene.updateMatrixWorld(true);
  if (hair) parsed.hair?.setBeard('high'); // the brows are strands (src/brows.ts); MediaPipe needs them to read a brow
  const up = parsed.scene.getObjectByName('teeth-upper')!;
  const box = new THREE.Box3().setFromObject(up);
  const look = new THREE.Vector3(0, box.min.y - 0.006, box.max.z);
  const a = (yaw * Math.PI) / 180;
  camera.position.set(Math.sin(a) * 0.34, look.y + 0.34 * VIEW_DROP, look.z + Math.cos(a) * 0.34);
  camera.lookAt(look);
  if (face) {
    camera.fov = 32;
    camera.updateProjectionMatrix();
    camera.position.set(0, look.y + 0.04, look.z + 0.6);
    camera.lookAt(0, look.y + 0.04, look.z);
    scene.background = new THREE.Color(0x808080);
  }
}

function render(w: Record<string, number>, text = '') {
  label.textContent = text;
  for (const mesh of meshes) mesh.morphTargetInfluences?.fill(0);
  for (const [k, v] of Object.entries(w)) for (const [mesh, i] of morphs.get(k) ?? []) mesh.morphTargetInfluences![i] = Math.max(0, Math.min(1, v));
  renderer.render(scene, camera);
}
Object.assign(window, { lip: { load, render } });
