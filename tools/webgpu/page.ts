// One material case rendered by one renderer path; driven by parity.ts. The head comes without its photo textures
// (parity.ts) and its skin is clay; wardrobe pieces have no textures of his either.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { PMREMGenerator, WebGPURenderer } from 'three/webgpu';
import { setupEyes } from '../../src/eyes';
import { parseHeadGlb } from '../../src/head';
import { setupLighting } from '../../src/lighting';
import { followLips, isOral, makeOralMaterial } from '../../src/oral';
import { bakeHead, isTeeth, patchAo, TIER_FEATURES, type Tier } from '../../src/skin';
import { nodeMaterial } from '../../src/tsl';
import { fabric } from '../../src/wear';

export type Backend = 'webgl' | 'webgpu' | 'webgpu-gl';
export type Case = { backend: Backend; view: 'eyes' | 'mouth' | 'cloth'; tier: Tier; piece?: string; port: boolean; /** the targets without their patches, to measure the renderers' own difference */ plain?: boolean };

const SIZE = 640;

async function headScene(tier: Tier, view: 'eyes' | 'mouth') {
  const { scene: model } = await parseHeadGlb(await (await fetch('/__glb')).arrayBuffer(), '/models/');
  const f = TIER_FEATURES[tier];
  bakeHead(model);
  const head = model.getObjectByName('head') as THREE.Mesh;
  const clay = new THREE.MeshStandardMaterial({ color: 0xb9aea4, roughness: 0.55 });
  const targets: THREE.Mesh[] = [];
  const others: THREE.Mesh[] = [];
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (/hair|beard|brow|lash/i.test(m.name) || m.userData.hairEdge) return void (m.visible = false);
    m.castShadow = !/^eye/i.test(m.name);
    m.receiveShadow = !isTeeth(m) && !isOral(m);
    if (m === head) return void (m.material = clay);
    if (isOral(m)) {
      followLips(m, head);
      m.material = makeOralMaterial(m, f);
    } else if (m.geometry.getAttribute('aoBake')) others.push(m);
    if (view === 'eyes' ? /^eye/i.test(m.name) : isOral(m)) targets.push(m);
  });
  const eyes = setupEyes(model)!;
  eyes.set(f);
  // after setupEyes, which clones the eye material (a clone loses the patch), as the app does
  const done = new Set<THREE.Material>();
  for (const m of others) {
    const mat = m.material as THREE.Material;
    if (f.ao && !done.has(mat)) patchAo(mat, isTeeth(m) ? 0.8 : 0.4);
    done.add(mat);
  }
  if (view === 'eyes') model.getObjectByName('eye-occlusion')!.traverse((o) => void ((o as THREE.Mesh).isMesh && targets.push(o as THREE.Mesh)));
  else
    for (const [k, w] of [['jawOpen', 0.7], ['mouthSmileLeft', 0.4], ['mouthSmileRight', 0.4]] as const)
      model.traverse((o) => {
        const m = o as THREE.Mesh;
        const i = m.morphTargetDictionary?.[k];
        if (i !== undefined) m.morphTargetInfluences![i] = w;
      });
  model.updateMatrixWorld(true);
  eyes.update();
  const at = new THREE.Vector3(), eye = (n: string) => model.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
  let dist: number;
  if (view === 'eyes') {
    at.addVectors(eye('eye-L'), eye('eye-R')).multiplyScalar(0.5);
    dist = eye('eye-L').distanceTo(eye('eye-R')) * 4;
  } else {
    const box = new THREE.Box3().setFromObject(model.getObjectByName('teeth-upper')!);
    box.getCenter(at).setY(box.min.y - 0.006);
    dist = (box.max.x - box.min.x) * 3.2;
  }
  return { model: model as THREE.Object3D, targets, at, dist, box: new THREE.Box3().setFromObject(head) };
}

async function clothScene(piece: string) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const model = (await loader.loadAsync(`/models/wardrobe/${piece}.glb`)).scene;
  model.updateMatrixWorld(true);
  const targets: THREE.Mesh[] = [];
  const done = new Set<THREE.Material>();
  model.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isMesh) return;
    m.frustumCulled = false;
    m.castShadow = m.receiveShadow = true;
    if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals();
    const mat = m.material as THREE.MeshStandardMaterial;
    if (!done.has(mat)) fabric(mat, m.matrixWorld.getMaxScaleOnAxis());
    done.add(mat);
    targets.push(m);
  });
  const box = new THREE.Box3().setFromObject(model);
  const at = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  return { model: model as THREE.Object3D, targets, at, dist: Math.max(size.x, size.y) * 2.2, box };
}

async function renderer(backend: Backend) {
  if (backend === 'webgl') return new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  const r = new WebGPURenderer({ antialias: true, alpha: true, forceWebGL: backend === 'webgpu-gl' });
  await r.init();
  const gl = (r.backend as { isWebGLBackend?: boolean }).isWebGLBackend;
  if (backend === 'webgpu' && gl) throw new Error('no WebGPU here: the renderer fell back to WebGL2');
  return r as unknown as THREE.WebGLRenderer;
}

/** Renders the case; returns the picture, the same without the target meshes (for the mask) and the ms per frame. */
async function run(c: Case) {
  const r = await renderer(c.backend);
  r.setPixelRatio(1);
  r.setSize(SIZE, SIZE);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.setClearColor(0x000000, 0);
  document.body.replaceChildren(r.domElement);
  const scene = new THREE.Scene();
  const gpu = c.backend !== 'webgl';
  const lighting = setupLighting(r, scene, 'v2', undefined, gpu ? (x) => new PMREMGenerator(x as never) as unknown as THREE.PMREMGenerator : undefined);
  const s = c.view === 'cloth' ? await clothScene(c.piece!) : await headScene(c.tier, c.view);
  if (c.plain)
    for (const m of s.targets) {
      const mat = m.material as THREE.Material;
      mat.onBeforeCompile = () => {};
      mat.customProgramCacheKey = () => 'plain-' + mat.uuid; // a shared key makes WebGPURenderer reuse one mesh's morphs for another
    }
  if (gpu && c.port && !c.plain)
    for (const m of s.targets) m.material = nodeMaterial(m.material as THREE.Material);
  scene.add(s.model);
  lighting.fitShadow(s.box);
  lighting.setShadows(TIER_FEATURES[c.tier].shadow, c.tier === 'high' ? 1024 : 512);
  const camera = new THREE.PerspectiveCamera(28, 1, 0.01, 50);
  camera.position.copy(s.at).add(new THREE.Vector3(0, 0, s.dist));
  camera.lookAt(s.at);
  await new Promise((done) => setTimeout(done, 400));
  const shot = () => {
    r.render(scene, camera);
    return r.domElement.toDataURL('image/png');
  };
  shot();
  await new Promise((done) => requestAnimationFrame(done));
  const image = shot();
  for (const m of s.targets) m.visible = false;
  const without = shot();
  for (const m of s.targets) m.visible = true;
  // GPU time of a batch, waited for at the end
  const N = 120;
  const sync = async () => {
    const b = (r as unknown as { backend?: { device?: { queue: { onSubmittedWorkDone(): Promise<void> } }; gl?: WebGL2RenderingContext } }).backend;
    if (b?.device) return b.device.queue.onSubmittedWorkDone();
    const gl = b?.gl ?? r.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  };
  await sync();
  const t0 = performance.now();
  for (let i = 0; i < N; i++) r.render(scene, camera);
  await sync();
  const ms = (performance.now() - t0) / N;
  r.dispose();
  return { image, without, ms };
}

Object.assign(window, { parity: { run } });
