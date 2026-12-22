import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { VisemeWeights } from './player';

const HEAD_URL = '/models/head.glb';

// how far each viseme opens the jaw (ARKit jawOpen) and the placeholder mouth
const JAW: Record<string, number> = {
  viseme_aa: 0.7, viseme_O: 0.5, viseme_E: 0.35, viseme_I: 0.25, viseme_U: 0.25, viseme_RR: 0.2, viseme_CH: 0.2,
  viseme_DD: 0.15, viseme_kk: 0.2, viseme_nn: 0.1, viseme_SS: 0.08, viseme_TH: 0.12, viseme_FF: 0.05, viseme_PP: 0,
};
const SMOOTH = 0.35; // per-frame approach toward the target weights

export function createAvatar(container: HTMLElement) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
  camera.position.set(0, 1.6, 3);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(container.clientWidth || 600, container.clientHeight || 400);
  container.appendChild(renderer.domElement);

  const light = new THREE.DirectionalLight(0xffffff, 1);
  light.position.set(0, 10, 10);
  scene.add(light);
  scene.add(new THREE.AmbientLight(0xffffff, 0.4));

  // placeholder head, replaced when a GLB head loads
  const placeholder = new THREE.Group();
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.8, 32, 32), new THREE.MeshStandardMaterial({ color: 0xffddcc }));
  head.position.y = 1.2;
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.08, 0.02), new THREE.MeshStandardMaterial({ color: 0x330000 }));
  mouth.position.set(0, 0.95, 0.7);
  placeholder.add(head, mouth);
  scene.add(placeholder);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial({ color: 0xf0f0f0 }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  // morph target bindings of a loaded head: name -> list of [mesh, index]
  let morphs: Map<string, Array<[THREE.Mesh, number]>> | null = null;
  const target: VisemeWeights = {};
  const current: VisemeWeights = {};

  void loadHead().catch((err) => console.info('head.glb not loaded, using placeholder:', err?.message ?? err));

  async function loadHead() {
    const res = await fetch(HEAD_URL);
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) throw new Error(res.ok ? 'no GLB at ' + HEAD_URL : `HTTP ${res.status}`);
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.parseAsync(await res.arrayBuffer(), '/models/');
    const map = new Map<string, Array<[THREE.Mesh, number]>>();
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.morphTargetDictionary) return;
      for (const [name, idx] of Object.entries(mesh.morphTargetDictionary)) {
        if (!map.has(name)) map.set(name, []);
        map.get(name)!.push([mesh, idx]);
      }
    });
    // frame the head: centre it where the placeholder was
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const s = 1.6 / Math.max(size.y, 1e-6);
    gltf.scene.scale.setScalar(s);
    gltf.scene.position.set(-centre.x * s, 1.2 - centre.y * s, -centre.z * s);
    scene.remove(placeholder);
    scene.add(gltf.scene);
    morphs = map;
    console.info(`head.glb loaded: ${map.size} morph targets`);
  }

  function onResize() {
    const w = container.clientWidth || 600;
    const h = container.clientHeight || 400;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', onResize);
  onResize();

  /** Drives the mouth: viseme_* weights (0..1); jawOpen is derived. Missing names count as 0. */
  function setVisemes(weights: VisemeWeights) {
    for (const k of Object.keys(target)) target[k] = 0;
    let jaw = 0;
    for (const [k, v] of Object.entries(weights)) {
      target[k] = v;
      jaw += (JAW[k] ?? 0) * v;
    }
    target.jawOpen = Math.min(1, jaw);
  }

  function apply() {
    for (const k of Object.keys(target)) {
      const c = current[k] ?? 0;
      current[k] = c + (target[k]! - c) * SMOOTH;
    }
    if (morphs) {
      for (const [name, v] of Object.entries(current)) {
        for (const [mesh, idx] of morphs.get(name) ?? []) mesh.morphTargetInfluences![idx] = v;
      }
    } else {
      const open = current.jawOpen ?? 0;
      mouth.scale.y = 0.6 + open * 4;
      mouth.scale.x = 1 - (current.viseme_U ?? 0) * 0.4 - (current.viseme_O ?? 0) * 0.3 + (current.viseme_E ?? 0) * 0.2;
    }
  }

  let frameHook: (() => void) | null = null;
  function animate() {
    requestAnimationFrame(animate);
    frameHook?.();
    apply();
    renderer.render(scene, camera);
  }
  animate();

  return {
    setVisemes,
    /** called once per frame before rendering (the app samples the audio clock here) */
    onFrame(fn: () => void) {
      frameHook = fn;
    },
  };
}
