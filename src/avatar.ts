// The fullscreen head: renderer, portrait lighting, framing, and every per-frame face input (visemes from the player,
// idle life and state expression, gaze) combined onto the GLB's morph targets by name. Falls back to a placeholder
// sphere when /models/head.glb is missing. ?clay=1 swaps every material for untextured clay (for screenshots that
// must not show Owyn's face); ?clay=skin swaps only the photo-textured skin, keeping procedural eyes and hair.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DEFAULT_HEAD_URL, parseHeadGlb, type MorphMap } from './head';
import type { VisemeWeights } from './player';
import { Gaze, type Vec3 } from './gaze';
import { FaceLife } from './life';
import type { ConvState } from './state';

// how far each viseme opens the jaw (ARKit jawOpen) and the placeholder mouth
const JAW: Record<string, number> = {
  viseme_aa: 0.7, viseme_O: 0.5, viseme_E: 0.35, viseme_I: 0.25, viseme_U: 0.25, viseme_RR: 0.2, viseme_CH: 0.2,
  viseme_DD: 0.15, viseme_kk: 0.2, viseme_nn: 0.1, viseme_SS: 0.08, viseme_TH: 0.12, viseme_FF: 0.05, viseme_PP: 0,
};
const SMOOTH = 0.35; // per-frame approach toward the target mouth weights
const FOV = 28; // a portrait lens: little perspective distortion on a face

export type AvatarOptions = { clay?: boolean | 'skin'; headUrl?: string };

export type AvatarStats = { fps: number; drawCalls: number; triangles: number; morphs: number; pixelRatio: number; head: 'glb' | 'placeholder'; camera: string };

export function createAvatar(container: HTMLElement, opts: AvatarOptions = {}) {
  const mobile = matchMedia('(pointer: coarse)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0); // the background is CSS (cheap gradient + vignette)
  renderer.domElement.className = 'avatar-canvas';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 50);

  // procedural studio reflections (no download) at low intensity, for skin and eye speculars
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.35;
  pmrem.dispose();

  // portrait lighting: warm soft key high camera-left, cool fill camera-right, a rim from behind for separation
  const key = new THREE.DirectionalLight(0xfff1e0, 2.4);
  key.position.set(-1.2, 1.4, 1.6);
  const fill = new THREE.DirectionalLight(0xdbe6ff, 0.55);
  fill.position.set(1.5, 0.2, 1.2);
  const rim = new THREE.DirectionalLight(0xffffff, 2.2);
  rim.position.set(0.6, 1.2, -1.6);
  const rim2 = new THREE.DirectionalLight(0xffe2c8, 1.2);
  rim2.position.set(-0.8, 0.6, -1.4);
  scene.add(key, fill, rim, rim2, new THREE.HemisphereLight(0xe8eeff, 0x2a2420, 0.35));

  // the head hangs from a neck pivot so head rotations look natural
  const pivot = new THREE.Group();
  scene.add(pivot);
  const holder = new THREE.Group();
  pivot.add(holder);

  // placeholder head, replaced when a GLB head loads (sized like a real head, in metres)
  const placeholder = new THREE.Group();
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.1, 48, 32), new THREE.MeshStandardMaterial({ color: 0xd9c2b0, roughness: 0.6 }));
  skull.scale.set(0.8, 1.1, 0.95);
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.01, 0.01), new THREE.MeshStandardMaterial({ color: 0x3a1010 }));
  mouth.position.set(0, -0.045, 0.088);
  const eyeGeo = new THREE.SphereGeometry(0.012, 16, 12);
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.2 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x111111 });
  const mkEye = (x: number) => {
    const e = new THREE.Mesh(eyeGeo, eyeMat);
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.005, 12, 8), pupilMat);
    p.position.z = 0.009;
    e.add(p);
    e.position.set(x, 0.02, 0.078);
    return e;
  };
  const pEyeL = mkEye(0.03);
  const pEyeR = mkEye(-0.03);
  pEyeL.name = 'eye-L';
  pEyeR.name = 'eye-R';
  placeholder.add(skull, mouth, pEyeL, pEyeR);
  placeholder.position.y = 0.11;
  holder.add(placeholder);

  // morph target bindings of a loaded head: name -> list of [mesh, index]
  let morphs: MorphMap | null = null;
  let eyes: Array<{ node: THREE.Object3D; base: THREE.Quaternion }> = [];
  const mouthTarget: VisemeWeights = {};
  const mouthCurrent: VisemeWeights = {};
  let headBox = new THREE.Box3();
  const eyeMid = new THREE.Vector3(0, 0.13, 0.08);

  const gaze = new Gaze();
  const life = new FaceLife();
  let state: ConvState = 'intro';

  bindEyes(placeholder);
  frameHead(placeholder);

  const ready = loadHead().then(
    () => true,
    (err) => {
      console.info('head.glb not loaded, using placeholder:', err?.message ?? err);
      return false;
    },
  );

  async function loadHead() {
    const url = opts.headUrl ?? DEFAULT_HEAD_URL;
    const res = await fetch(url);
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) throw new Error(res.ok ? 'no GLB at ' + url : `HTTP ${res.status}`);
    const { scene: model, morphs: map } = await parseHeadGlb(await res.arrayBuffer(), '/models/');
    if (opts.clay) {
      const clay = new THREE.MeshStandardMaterial({ color: 0xb9aea4, roughness: 0.55 });
      const clayEye = new THREE.MeshStandardMaterial({ color: 0x4a4440, roughness: 0.3 });
      model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (opts.clay === 'skin') {
          if (mesh.name === 'head') mesh.material = clay;
        } else mesh.material = /eye/i.test(mesh.name) ? clayEye : clay;
      });
    }
    const gltf = { scene: model };
    holder.remove(placeholder);
    holder.add(gltf.scene);
    morphs = map;
    bindEyes(gltf.scene);
    frameHead(gltf.scene);
    console.info(`${url} loaded: ${map.size} morph targets`);
  }

  function bindEyes(root: THREE.Object3D) {
    eyes = [];
    for (const name of ['eye-L', 'eye-R']) {
      const node = root.getObjectByName(name);
      if (node) eyes.push({ node, base: node.quaternion.clone() });
    }
  }

  /** Puts the neck pivot under the head, then measures the head for framing. */
  function frameHead(root: THREE.Object3D) {
    holder.position.set(0, 0, 0);
    pivot.position.set(0, 0, 0);
    pivot.rotation.set(0, 0, 0);
    scene.updateMatrixWorld(true);
    const headMesh = root.getObjectByName('head') ?? root;
    const box = new THREE.Box3().setFromObject(headMesh);
    const centre = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    // neck pivot: low and slightly behind the centre of the head
    const neck = new THREE.Vector3(centre.x, box.min.y + size.y * 0.1, centre.z - size.z * 0.1);
    holder.position.copy(neck).negate();
    pivot.position.copy(neck);
    scene.updateMatrixWorld(true);
    headBox = box;
    if (eyes.length === 2) {
      eyeMid.copy(eyes[0]!.node.getWorldPosition(new THREE.Vector3())).add(eyes[1]!.node.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5);
    } else {
      eyeMid.set(centre.x, centre.y + size.y * 0.1, box.max.z);
    }
    onResize();
  }

  /** Fills the screen with the face: portrait screens fit the head's width, landscape fits its height (forehead to chin). */
  function onResize() {
    const w = container.clientWidth || innerWidth;
    const h = container.clientHeight || innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const size = headBox.getSize(new THREE.Vector3());
    const centre = headBox.getCenter(new THREE.Vector3());
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const tanH = tanV * camera.aspect;
    // frame the face: from just under the chin to the upper forehead (crown slightly cropped), centred on the face
    // the head mesh may include neck, crown and ears, so frame in units of the distance between the eyes
    // (measured on head-owyn-a: eye line to chin ~1.7, cheek to cheek ~1.9)
    const ipd = eyes.length === 2 ? eyes[0]!.node.getWorldPosition(new THREE.Vector3()).distanceTo(eyes[1]!.node.getWorldPosition(new THREE.Vector3())) : size.x * 0.4;
    const bottom = eyeMid.y - ipd * 1.8;
    const top = eyeMid.y + ipd * 1.05;
    const visibleH = top - bottom;
    const visibleW = ipd * 2.05; // portrait: cheek to cheek, edge to edge
    const front = headBox.max.z;
    const dist = Math.max(visibleH / 2 / tanV, visibleW / 2 / tanH);
    const lookY = (top + bottom) / 2;
    // the lens sits at eye height (eye contact) and tilts slightly down to the frame centre
    camera.position.set(centre.x, eyeMid.y, front + dist);
    camera.lookAt(centre.x, lookY, centre.z);
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(onResize);
  ro.observe(container);
  window.addEventListener('resize', onResize);

  /** Drives the mouth: viseme_* weights (0..1); jawOpen is derived. Missing names count as 0. */
  function setVisemes(weights: VisemeWeights) {
    for (const k of Object.keys(mouthTarget)) mouthTarget[k] = 0;
    let jaw = 0;
    for (const [k, v] of Object.entries(weights)) {
      mouthTarget[k] = v;
      jaw += (JAW[k] ?? 0) * v;
    }
    mouthTarget.jawOpen = Math.min(1, jaw);
  }

  const lastApplied = new Set<string>();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  function apply(dt: number) {
    for (const k of Object.keys(mouthTarget)) {
      const c = mouthCurrent[k] ?? 0;
      mouthCurrent[k] = c + (mouthTarget[k]! - c) * SMOOTH;
    }
    const speech = mouthCurrent.jawOpen ?? 0;
    const lf = life.update(dt, gaze, state === 'speaking' ? speech : 0);
    const gp = gaze.update(dt, eyeMid, performance.now() / 1000);

    const all: Record<string, number> = { ...lf.morphs };
    for (const [k, v] of Object.entries(gp.morphs)) all[k] = (all[k] ?? 0) + v;
    for (const [k, v] of Object.entries(mouthCurrent)) all[k] = (all[k] ?? 0) + v;
    // a smile fights the visemes; let speech win
    if (speech > 0.05) {
      all.mouthSmileLeft = (all.mouthSmileLeft ?? 0) * (1 - speech);
      all.mouthSmileRight = (all.mouthSmileRight ?? 0) * (1 - speech);
      all.mouthPressLeft = (all.mouthPressLeft ?? 0) * (1 - speech);
      all.mouthPressRight = (all.mouthPressRight ?? 0) * (1 - speech);
    }

    pivot.rotation.set(-(gp.headPitch + lf.headPitch), gp.headYaw + lf.headYaw, lf.headRoll, 'YXZ');
    pivot.position.y = -holder.position.y + lf.headY;
    pivot.position.z = -holder.position.z + lf.headZ;
    for (const { node, base } of eyes) {
      node.quaternion.copy(base).premultiply(q.setFromEuler(e.set(-gp.eyePitch, gp.eyeYaw, 0, 'YXZ')));
    }

    if (morphs) {
      for (const k of lastApplied) if (!(k in all)) for (const [mesh, idx] of morphs.get(k) ?? []) mesh.morphTargetInfluences![idx] = 0;
      lastApplied.clear();
      for (const [name, v] of Object.entries(all)) {
        const bind = morphs.get(name);
        if (!bind) continue;
        const w = Math.max(0, Math.min(1, v));
        for (const [mesh, idx] of bind) mesh.morphTargetInfluences![idx] = w;
        lastApplied.add(name);
      }
    } else {
      mouth.scale.y = 0.6 + speech * 4;
      mouth.scale.x = 1 - (mouthCurrent.viseme_U ?? 0) * 0.4 - (mouthCurrent.viseme_O ?? 0) * 0.3 + (mouthCurrent.viseme_E ?? 0) * 0.2;
      const blink = all.eyeBlinkLeft ?? 0;
      pEyeL.scale.y = pEyeR.scale.y = 1 - blink * 0.9;
    }
  }

  let frameHook: ((dt: number) => void) | null = null;
  let last = performance.now();
  let fps = 60;
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (dt > 0) fps += (1 / dt - fps) * 0.05;
    frameHook?.(dt);
    apply(dt);
    renderer.render(scene, camera);
  });

  /** A world point on the viewer's plane for a screen position (-1..1, y up): where the visitor's pointer is. */
  function screenToWorld(ndcX: number, ndcY: number): Vec3 {
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const d = camera.position.z - eyeMid.z;
    return { x: camera.position.x + ndcX * d * tanV * camera.aspect, y: camera.position.y + ndcY * d * tanV, z: camera.position.z };
  }

  return {
    canvas: renderer.domElement,
    ready,
    setVisemes,
    setState(s: ConvState) {
      state = s;
      life.setState(s);
    },
    /** Looks at a world-space point (metres, the head's space: +z toward the viewer); null = the viewer. */
    lookAt(target: Vec3 | null) {
      gaze.lookAt(target ?? { x: camera.position.x, y: camera.position.y, z: camera.position.z });
    },
    screenToWorld,
    /** debug overlays only (the camera debug window's gaze marker) */
    addOverlay(obj: THREE.Object3D) {
      scene.add(obj);
    },
    /** where the eyes are drawn in the page, CSS px from the viewport's top left (camera look-at origin) */
    eyesInPage(): { x: number; y: number } {
      const v = new THREE.Vector3();
      if (eyes.length) {
        for (const { node } of eyes) v.add(node.getWorldPosition(new THREE.Vector3()));
        v.multiplyScalar(1 / eyes.length);
      } else v.copy(eyeMid);
      v.project(camera);
      const r = renderer.domElement.getBoundingClientRect();
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    },
    /** world eye centres and the render camera position, for debug overlays */
    debugEyes(): { eyes: Vec3[]; lens: Vec3 } {
      const v = new THREE.Vector3();
      return {
        eyes: eyes.map(({ node }) => {
          node.getWorldPosition(v);
          return { x: v.x, y: v.y, z: v.z };
        }),
        lens: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      };
    },
    /** the thinking sub-phase (heard / thinking / considering), for the debug overlay and tests */
    thinkPhase: () => life.phase,
    stats(): AvatarStats {
      return {
        fps: Math.round(fps),
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        morphs: morphs?.size ?? 0,
        pixelRatio: renderer.getPixelRatio(),
        head: morphs ? 'glb' : 'placeholder',
        camera: camera.position.toArray().map((v) => +v.toFixed(3)).join(',') + ' fov ' + camera.fov + ' aspect ' + camera.aspect.toFixed(2),
      };
    },
    /** called once per frame before rendering (the app samples the audio clock here) */
    onFrame(fn: (dt: number) => void) {
      frameHook = fn;
    },
  };
}

export type Avatar = ReturnType<typeof createAvatar>;
