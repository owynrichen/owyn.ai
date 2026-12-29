// One material case rendered by one renderer path; driven by parity.ts. The head comes without its photo textures
// (parity.ts) and its skin is clay; wardrobe pieces have no textures of his either.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { PMREMGenerator, WebGPURenderer } from 'three/webgpu';
import { makeBeardShells, SHELLS_BY_TIER } from '../../src/beard';
import { setupEyes } from '../../src/eyes';
import { HAIR_MELANIN, makeWigCap, setHairLook, setWind, WIND_PRESETS, beardPaint, setGrease, setHairPaint } from '../../src/hair';
import { HAIR_LOOK } from '../../src/hairlook';
import { parseHeadGlb } from '../../src/head';
import { setupLighting, studio } from '../../src/lighting';
import { followLips, isOral, makeOralMaterial } from '../../src/oral';
import { bakeHead, DETAIL_URL, faceFrame, headWrinkles, isTeeth, makeSkinMaterial, patchAo, setWrinkles, TIER_FEATURES, type Tier } from '../../src/skin';
import { skinHead } from '../../src/body';
import { nodeMaterial, nodeObjects } from '../../src/tsl';
import { fabric } from '../../src/wear';
import { blobMaterial } from '../../src/blob-shadow';
import { CameraEnvLight } from '../../src/camera/env-light';
import { cameraEnvGpu } from '../../src/tsl/camenv';
import { Fire } from '../../src/scenedebug/fire';
import { loadModel, RoomView } from '../../src/scenedebug/roomview';
import { ROOMS } from '../../src/scenedebug/rooms';
import { heatMaterial } from '../../src/scenedebug/heat';
import { clothGrime, fillMasks, grimy, layerUniforms, NO_LAYERS, setSkinLayers } from '../../src/layers';

export type Backend = 'webgl' | 'webgpu' | 'webgpu-gl';
export type Case = { backend: Backend; view: 'eyes' | 'mouth' | 'cloth' | 'skin' | 'hair' | 'beard' | 'wigcap' | 'strands' | 'undercoat' | 'brows' | 'long' | 'wig' | 'clown' | 'shadow' | 'heat' | 'room' | 'fire' | 'camenv'; /** the room with its fire or show drawn */ flames?: boolean; /** the room's name */ room?: string; /** firelight and heat shimmer far stronger than the page's, to measure them */ strong?: boolean; /** no tone mapping on either renderer */ linear?: boolean; tier: Tier; piece?: string; /** the clothes' dirt */ grime?: boolean; /** greasy hair and paint on the beard */ greasy?: boolean; skin?: Skin; port: boolean; /** also a sequence of frames, for shimmer */ seq?: 'orbit' | 'wind'; /** the targets without their patches, to measure the renderers' own difference */ plain?: boolean };

const SIZE = 640;

/** clay as the page shows it; `maps`: a made-up skin image and normal map (nothing of his) for the paths that read them;
 * `baked`: the same with the eye lines taken to be in the normal map; `skinned`: clay on a turned head bone, as with a body */
export type Skin = 'clay' | 'maps' | 'baked' | 'skinned' | 'painted' | 'dirty' | 'dirty-body';

// a face that moves: smile, squint, brows up, so wrinkles and the lip line show
const POSE = { jawOpen: 0.12, mouthSmileLeft: 0.7, mouthSmileRight: 0.7, eyeSquintLeft: 0.7, eyeSquintRight: 0.7, browInnerUp: 0.8, browOuterUpLeft: 0.6, browOuterUpRight: 0.6, noseSneerLeft: 0.4, noseSneerRight: 0.4 };

/** seeded blotches and fine lines, as a colour image or as the normal map of the same height */
function madeUp(kind: 'colour' | 'normal', size = 512) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const h = new Float32Array(size * size).fill(0.5);
  for (let k = 0; k < 2600; k++) {
    const cx = rnd() * size, cy = rnd() * size, rx = 2 + rnd() * 14, ry = 1 + rnd() * 2.5, a = (rnd() - 0.5) * 0.5;
    for (let y = -16; y <= 16; y++)
      for (let x = -16; x <= 16; x++) {
        const d = ((x + y * a) / rx) ** 2 + (y / ry) ** 2;
        if (d < 1) h[((Math.floor(cy) + y + size) % size) * size + ((Math.floor(cx) + x + size) % size)]! -= a * (1 - d) * 0.5 + (1 - d) * 0.06;
      }
  }
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)]!;
  const data = new Uint8Array(size * size * 4).fill(255);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      if (kind === 'colour') data.set([185 * (0.5 + at(x, y)), 174 * (0.5 + at(x, y)), 164 * (0.5 + at(x, y))].map((v) => Math.min(255, v)), o);
      else {
        const n = new THREE.Vector3((at(x - 1, y) - at(x + 1, y)) * 2, (at(x, y - 1) - at(x, y + 1)) * 2, 1).normalize();
        data.set([(n.x * 0.5 + 0.5) * 255, (n.y * 0.5 + 0.5) * 255, (n.z * 0.5 + 0.5) * 255], o);
      }
    }
  const t = new THREE.DataTexture(data, size, size);
  if (kind === 'colour') t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const pose = (model: THREE.Object3D, weights: Record<string, number>) =>
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    for (const [k, w] of Object.entries(weights)) {
      const i = m.morphTargetDictionary?.[k];
      if (i !== undefined) m.morphTargetInfluences![i] = w;
    }
  });

/** the skin shader on the head, as avatar.ts sets it up */
async function skinScene(tier: Tier, variant: Skin) {
  const s = await headScene(tier, 'eyes');
  const head = s.model.getObjectByName('head') as THREE.Mesh;
  const detail = await new THREE.TextureLoader().loadAsync(DETAIL_URL);
  detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
  detail.anisotropy = 4;
  const f = TIER_FEATURES[tier];
  const frame = faceFrame(s.model)!;
  if (f.wrinkle) headWrinkles(head, frame);
  frame.eyeLines = variant === 'baked';
  const overlay = variant === 'painted' || variant === 'dirty' || variant === 'dirty-body';
  const clay = variant === 'clay' || variant === 'skinned' || overlay;
  let layers: { uniforms: ReturnType<typeof layerUniforms>; body?: boolean } | undefined;
  if (overlay) {
    layers = { uniforms: layerUniforms(), body: variant === 'dirty-body' };
    fillMasks(layers.uniforms, { x: 28, y: -66, z: 0 });
    setSkinLayers(layers.uniforms, { ...NO_LAYERS, facepaint: variant === 'painted' ? 1 : 0, soot: variant === 'painted' ? 0 : 0.8, sweat: 0.8 });
  }
  const base = new THREE.MeshStandardMaterial({ roughness: 0.55, map: clay ? null : madeUp('colour'), normalMap: clay ? null : madeUp('normal') });
  const material = makeSkinMaterial(base, f, frame, detail, clay ? new THREE.Color(0xb9aea4) : undefined, undefined, layers);
  head.material = material;
  let root = s.model, target = head;
  if (variant === 'skinned') {
    const holder = new THREE.Group(), bone = new THREE.Bone();
    holder.add(s.model, bone);
    target = skinHead(s.model, bone)!; // replaces the head mesh
    bone.rotation.set(0.05, 0.25, 0.04);
    root = holder;
  }
  pose(s.model, POSE);
  setWrinkles(material, POSE);
  root.updateMatrixWorld(true);
  const box = s.box;
  const size = box.getSize(new THREE.Vector3());
  return { model: root, targets: [target], at: box.getCenter(new THREE.Vector3()), dist: Math.max(size.x, size.y) * 1.25, box };
}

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
    pose(model, { jawOpen: 0.7, mouthSmileLeft: 0.4, mouthSmileRight: 0.4 });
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

async function clothScene(piece: string, grime?: boolean) {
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
    if (!done.has(mat)) {
      fabric(mat, m.matrixWorld.getMaxScaleOnAxis());
      if (grime) grimy(mat, m.matrixWorld.getMaxScaleOnAxis());
    }
    clothGrime.value = grime ? 1 : 0;
    done.add(mat);
    targets.push(m);
  });
  const box = new THREE.Box3().setFromObject(model);
  const at = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  return { model: model as THREE.Object3D, targets, at, dist: Math.max(size.x, size.y) * 2.2, box };
}

/** clay head with the hair as the page shows it (`hair`: the cards; `beard`: the fur shells; `wigcap`) */
async function hairScene(tier: Tier, view: 'hair' | 'beard' | 'wigcap' | 'strands' | 'undercoat' | 'brows' | 'long' | 'wig' | 'clown', greasy?: boolean) {
  const parsed = await parseHeadGlb(await (await fetch('/__glb')).arrayBuffer(), '/models/');
  const model = parsed.scene, hair = parsed.hair!; // parsing sets the hair up
  const head = model.getObjectByName('head') as THREE.Mesh;
  head.material = new THREE.MeshStandardMaterial({ color: 0xb9aea4, roughness: 0.55 });
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = !/^eye/i.test(m.name);
    m.receiveShadow = true;
  });
  const cards = ['hair', 'facial-hair'].map((n) => model.getObjectByName(n) as THREE.Mesh);
  hair.setSoft(TIER_FEATURES[tier].hairsoft);
  // under SHAVED_PAINT, so the beard is painted rather than shaved off
  const paint = greasy ? 0.4 : 0;
  setGrease(greasy ? 1 : 0);
  setHairPaint(paint);
  beardPaint.hairBeardPaint.value = paint;
  if (greasy) {
    const face = faceFrame(model)!, u = layerUniforms();
    fillMasks(u, { x: 28, y: -66, z: 0 });
    beardPaint.hairPaintMap.value = u.layerPaint.value;
    beardPaint.hairPaintFrame.value.set(face.eyeMid.x, face.eyeMid.y, face.eyeMid.z, face.ipd);
  }
  const strands = view === 'strands' || view === 'undercoat' || view === 'brows';
  if (strands) {
    bakeHead(model);
    hair.setBeard(tier);
    pose(model, POSE); // the roots follow the face keys through the root texture
  }
  const long = view === 'long' || view === 'wig' || view === 'clown';
  if (long) {
    // grown to the shoulders, or a wig over it
    if (view === 'long') setHairLook({ hairLength: 10 });
    hair.setBeard(tier);
    if (view !== 'long') hair.setWig({ melanin: HAIR_MELANIN.scalp, ...(view === 'wig' ? { colour: 'rainbow' } : { style: 'clown' }) });
  }
  const targets: THREE.Mesh[] = view === 'hair' ? cards.flatMap((c) => [c, ...(c.children as THREE.Mesh[])]) : [];
  if (view !== 'hair') for (const c of cards) c.visible = false;
  if (view === 'beard') {
    head.getObjectByName('beard-shells')!.removeFromParent();
    const shells = makeBeardShells(head, hair.uniforms)!;
    shells.setCount(SHELLS_BY_TIER[tier]);
    shells.setLook(HAIR_LOOK);
    targets.push(shells.mesh);
  }
  if (view === 'wigcap') {
    const cap = makeWigCap(head, HAIR_MELANIN.scalp)!;
    head.add(cap);
    targets.push(cap);
  }
  if (strands) {
    const name = { strands: 'beard-strands', undercoat: 'beard-undercoat', brows: 'brow-strands' }[view];
    targets.push(head.getObjectByName(name) as THREE.Mesh);
  }
  if (long) targets.push(head.getObjectByName('long-hair') as THREE.Mesh);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(head);
  if (view === 'brows') {
    const eye = (n: string) => model.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
    const at = eye('eye-L').add(eye('eye-R')).multiplyScalar(0.5);
    return { model: model as THREE.Object3D, targets, at, dist: eye('eye-L').distanceTo(eye('eye-R')) * 4, box, hair: hair as NonNullable<typeof hair>, scalp: cards[0]! };
  }
  const size = box.getSize(new THREE.Vector3());
  const at = box.getCenter(new THREE.Vector3());
  return { model: model as THREE.Object3D, targets, at, dist: Math.max(size.x, size.y) * (long ? 3.2 : 2.3), box, hair: hair as NonNullable<typeof hair>, scalp: cards[0]! };
}

/** the floor shadows as legs.ts and props.ts draw them, on a light floor */
function shadowScene() {
  const scene = new THREE.Scene();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xb9aea4 }));
  floor.position.y = -0.001;
  scene.add(floor);
  const targets = ([[-0.3, 0.26, 0.46, 0.85, 1.6], [0.35, 0.7, 0.6, 0.75, 1.4]] as const).map(([x, wide, deep, dark, power]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(wide, deep).rotateX(-Math.PI / 2), blobMaterial(dark, power));
    m.position.x = x;
    scene.add(m);
    return m;
  });
  const model = new THREE.Group().add(...scene.children);
  model.rotation.x = 0.7; // tipped to the camera, which looks level
  model.updateMatrixWorld(true);
  return { model: model as THREE.Object3D, targets, box: new THREE.Box3().setFromObject(model), at: new THREE.Vector3(), dist: 3.2 };
}

/** the pull editor's heat map over the head, as if every vertex had moved by its height */
async function heatScene() {
  const s = await skinScene('low', 'clay');
  const head = s.targets[0]!;
  const p = head.geometry.getAttribute('position');
  head.geometry.computeBoundingBox();
  const box = head.geometry.boundingBox!;
  head.geometry.setAttribute('pullHeat', new THREE.BufferAttribute(Float32Array.from({ length: p.count }, (_, i) => (8 * (p.getY(i) - box.min.y)) / (box.max.y - box.min.y)), 1));
  const over = new THREE.Mesh(head.geometry, heatMaterial(6));
  over.morphTargetInfluences = head.morphTargetInfluences;
  over.morphTargetDictionary = head.morphTargetDictionary;
  over.renderOrder = 5;
  head.add(over);
  return { ...s, targets: [over], under: head };
}

/** a room as the page draws it: its set blurred into the background (the fire and show's own shaders left out) */
async function roomScene(id: string, strong?: boolean, flames?: boolean) {
  const room = ROOMS[id]!;
  const view = new RoomView(await loadModel(id), room.blur, undefined, room.fire as [number, number, number] | undefined, room.show, room.floor);
  const inner = view as unknown as { quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; glow: { value: number }; fire: { group: THREE.Group } | null; show: { group: THREE.Group } | null };
  // still there to drive the heat shimmer and the spots, just not drawn
  if (inner.fire) inner.fire.group.visible = !!flames;
  if (inner.show) inner.show.group.visible = !!flames;
  if (strong) {
    // held against render()'s own values; the port shares both objects
    const hold = (o: { value: unknown }, v: number) => Object.defineProperty(o, 'value', { get: () => v, set: () => {} });
    hold(inner.glow, 3);
    hold(inner.quad.material.uniforms.bend!, 0.02);
  }
  const port = () => {
    for (const part of [inner.fire, inner.show]) if (part && flames) nodeObjects(part.group);
    const set = nodeMaterial(view.material);
    view.scene.traverse((o) => void ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).material === view.material && ((o as THREE.Mesh).material = set)));
    inner.quad.material = nodeMaterial(inner.quad.material) as THREE.ShaderMaterial;
  };
  const eye = new THREE.Vector3();
  return {
    model: new THREE.Group() as THREE.Object3D, targets: [] as THREE.Mesh[], box: new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)), port,
    // the fire is below the usual view: look at it
    at: flames && room.fire ? new THREE.Vector3(room.fire[0], room.fire[1]! + 0.3, room.fire[2]) : eye, dist: flames && room.fire ? 2 : 0.7,
    draw: (r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) => view.render(r, scene, camera, eye, 2.3),
  };
}

/** the drum's fire as props.ts draws it, straight to the canvas, on a dark backdrop */
function fireScene() {
  const fire = new Fire([0, -0.3, 0]);
  fire.update(2.3, SIZE);
  const model = new THREE.Group().add(fire.group);
  return { model: model as THREE.Object3D, targets: [] as THREE.Mesh[], box: new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)), at: new THREE.Vector3(), dist: 2.4, port: () => nodeObjects(fire.group, true), fire: true };
}

/** two spheres lit by the camera environment, the camera a made-up picture with a top, a bottom and two sides */
async function camenvScene(r: THREE.WebGLRenderer, scene: THREE.Scene, lighting: ReturnType<typeof setupLighting>, gpu: boolean) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
  const g = canvas.getContext('2d')!;
  const paint = () => {
    for (const [colour, x, y, w, h] of [['#d03020', 0, 0, 640, 240], ['#2040c0', 0, 240, 640, 240], ['#20c040', 0, 120, 200, 240], ['#f0f0f0', 420, 60, 120, 120]] as const) {
      g.fillStyle = colour;
      g.fillRect(x, y, w, h);
    }
  };
  paint();
  const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
  video.srcObject = canvas.captureStream(30);
  const timer = setInterval(paint, 33);
  await video.play();
  while (video.readyState < 2) await new Promise((done) => setTimeout(done, 30));
  // the first frames of a captured canvas are black
  for (let i = 0; i < 10; i++) await new Promise((done) => video.requestVideoFrameCallback(done));
  const env = new CameraEnvLight({ gpu: gpu ? cameraEnvGpu(r) : undefined, renderer: r, scene, studio, baseEnv: lighting.baseEnv, key: lighting.key, fill: lighting.fill }, { strength: 1 });
  env.wantThumb = true;
  env.setVideo(video);
  env.setEnabled(true);
  // far apart, so the smoothing keeps only the newest
  for (let i = 1; i <= 3; i++) {
    env.update(1000 * 1000 * i);
    await new Promise((done) => setTimeout(done, 400));
  }
  clearInterval(timer);
  if (!env.thumb) throw new Error('no thumbnail read back: ' + JSON.stringify(env.stats()) + ' gpu=' + gpu + ' ready=' + video.readyState);
  const model = new THREE.Group();
  const targets = ([[-0.11, 0.08, 1], [0.11, 0.6, 0]] as const).map(([x, roughness, metalness]) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 64, 48), new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness, metalness }));
    m.position.x = x;
    model.add(m);
    return m;
  });
  return { model: model as THREE.Object3D, targets, box: new THREE.Box3().setFromObject(model), at: new THREE.Vector3(), dist: 1, extra: { thumb: Array.from(env.thumb.data), mean: env.stats().mean } };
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
  const s = c.view === 'camenv' ? await camenvScene(r, scene, lighting, gpu) : c.view === 'fire' ? fireScene() : c.view === 'room' ? await roomScene(c.room!, c.strong, c.flames) : c.view === 'shadow' ? shadowScene() : c.view === 'heat' ? await heatScene() : c.view === 'cloth' ? await clothScene(c.piece!, c.grime) : c.view === 'skin' ? await skinScene(c.tier, c.skin!)
    : c.view === 'eyes' || c.view === 'mouth' ? await headScene(c.tier, c.view) : await hairScene(c.tier, c.view, c.greasy);
  if (c.plain)
    for (const m of s.targets) {
      const mat = m.material as THREE.Material;
      mat.onBeforeCompile = () => {};
      mat.customProgramCacheKey = () => 'plain-' + mat.uuid; // a shared key makes WebGPURenderer reuse one mesh's morphs for another
    }
  if (gpu && c.port && !c.plain) {
    // the hair views show other hair passes too, which only draw at all with their shaders
    const port = new Set<THREE.Mesh>(s.targets);
    if ('under' in s) port.add(s.under as THREE.Mesh);
    if ('hair' in s) s.model.traverse((o) => void ((o as THREE.Mesh).isMesh && o.userData.hairEdge && port.add(o as THREE.Mesh)));
    for (const m of port) m.material = nodeMaterial(m.material as THREE.Material);
  }
  if (c.linear) r.toneMapping = THREE.NoToneMapping;
  if (gpu && c.port && !c.plain && 'port' in s && typeof s.port === 'function') s.port();
  scene.add(s.model);
  lighting.fitShadow(s.box);
  lighting.setShadows(TIER_FEATURES[c.tier].shadow, c.tier === 'high' ? 1024 : 512);
  const camera = new THREE.PerspectiveCamera(28, 1, 0.01, 50);
  // hair is seen from a three-quarter view, as tools/likeness/hairqa-run.ts
  const aim = (deg: number) => {
    camera.position.copy(s.at).add(new THREE.Vector3(Math.sin((deg * Math.PI) / 180), 0, Math.cos((deg * Math.PI) / 180)).multiplyScalar(s.dist));
    camera.lookAt(s.at);
  };
  const hair = 'hair' in s ? (s as Awaited<ReturnType<typeof hairScene>>).hair : null;
  const yaw = hair ? 30 : 0;
  aim(yaw);
  await new Promise((done) => setTimeout(done, 400));
  let drawn = true;
  const render = () => {
    if (drawn && 'draw' in s && typeof s.draw === 'function') s.draw(r, scene, camera);
    r.render(scene, camera);
  };
  const shot = () => {
    render();
    return r.domElement.toDataURL('image/png');
  };
  shot();
  await new Promise((done) => requestAnimationFrame(done));
  const image = shot();
  // (the edge passes are hidden below the high tiers: leave them so)
  const visible = s.targets.map((m) => m.visible);
  for (const m of s.targets) m.visible = false;
  // a room is the background: without it, nothing
  const background = scene.background;
  if ('draw' in s) [drawn, scene.background] = [false, null];
  if ('fire' in s) s.model.visible = false;
  const without = shot();
  [drawn, scene.background] = [true, background];
  s.model.visible = true;
  s.targets.forEach((m, i) => (m.visible = visible[i]!));
  // shimmer: a slow orbit (0.5° a frame) or the hair in a steady fan (30 fps)
  const frames: Array<{ image: string; without?: string }> = [];
  if (c.seq && hair) {
    const shown = s.targets.map((m) => m.visible);
    const show = (on: boolean) => s.targets.forEach((m, i) => (m.visible = on && shown[i]!));
    if (c.seq === 'wind') setWind({ ...WIND_PRESETS.fan, strength: 1, gust: 0.7 });
    for (let i = 0; i < 24; i++) {
      if (c.seq === 'orbit') aim(yaw - 4 + 0.5 * i);
      else {
        hair.setTime(10 + i / 30);
        // (the hair's own update hangs off the scalp cards, which some views hide)
        hair.update((s as Awaited<ReturnType<typeof hairScene>>).scalp.matrixWorld);
      }
      shot();
      const frame: (typeof frames)[number] = { image: shot() };
      if (c.seq === 'orbit' || i === 0) {
        show(false);
        frame.without = shot();
        show(true);
      }
      frames.push(frame);
    }
    setWind(WIND_PRESETS.off);
    aim(yaw);
  }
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
  for (let i = 0; i < N; i++) render();
  await sync();
  const ms = (performance.now() - t0) / N;
  r.dispose();
  return { image, without, ms, frames, dist: s.dist, extra: 'extra' in s ? s.extra : undefined };
}

Object.assign(window, { parity: { run } });
