// The fullscreen head: renderer, portrait lighting, framing, and every per-frame face input (visemes from the player,
// idle life and state expression, gaze) combined onto the GLB's morph targets by name. Falls back to a placeholder
// sphere when /models/head.glb is missing. ?clay=1 swaps every material for untextured clay (for screenshots that
// must not show Owyn's face); ?clay=skin swaps only the photo-textured skin, keeping procedural eyes and hair.
import { Curtain, painted } from './curtain';
import { contactsOf, PROPS, type HandJoints, type Prop } from './props';
import { clothUnder, hangHems, weightsAt } from './seat';
import { bone, shortBone } from './rig';
import { placed, PoseLife, rubbed, HANDS as POSE_HANDS, UPRIGHT, type PoseDef } from './pose';
import { asset } from './assets';
import * as THREE from 'three';
import { DEFAULT_HEAD_URL, parseHeadGlb, type MorphMap } from './head';
import type { StyleHost, StyleMask } from './style-control';
import type { Gpu } from './tsl/renderer';
import { rigOf, type Rig, type VisemeWeights } from './lipsync';
import { faceRig, smileOf } from './facerig';
import { Mirror } from './camera/mirror';
import { MouthDriver } from './mouth';
import { NO_PROSODY, type Prosody } from './prosody';
import { ExpressionDirector } from './expressions';
import { restrain, softFace } from './register';
import { HeadPulls, PullStore } from './facepulls';
import { Gaze, type Vec3 } from './gaze';
import { FaceLife } from './life';
import { drunkSway } from './sway';
import type { ConvState } from './state';
import { setupEyes } from './eyes';
import { lodReady } from './lod';
import { fitShadowCamera, setupLighting, studio, type ToneMap, type ShadowBounds } from './lighting';
import { eyesTo60 } from './eyespan';
import { gapsText, LEAST_FPS, LEAST_FPS_LONG_HAIR, ratioStepper, tierGuard, TierLog, type Window } from './tier-guard';
import { bakeBody, bakeHands, bakeHead, DETAIL_URL, faceFrame, headWrinkles, isTeeth, makeSkinMaterial, patchAo, setWrinkles, TIER_FEATURES, type SkinFeatures, type SkinVersion, type Tier } from './skin';
import { followLips, isOral, makeOralMaterial } from './oral';
import { measureNeck } from './orbit-frame';
import { fetchBody, HANDS, joinBody, neckRing, parseBody, placeBody, poseNeck, skinHead, stillRing, type BodyParts } from './body';
import { clothGrime, clownNose, fillMasks, grimy, layerUniforms, NO_LAYERS, noseTip, setSkinLayers, skinLayered, type Layers } from './layers';
import { mouthPlace } from './wrinkles';
import { getWind, setGrease, setHairPaint, type WigLook, beardPaint, hairChest } from './hair';
import { setClip, type Clip, type ClipUniforms } from './hairclip';
import { anchored, ArmRig, FINGERS, type V } from './arms';
import { loadClip, retarget, type Source } from './clips';
import { Gestures, type GestureInput, type Rest } from './gesture';
import { fromClip, loadMotion, MotionLayer, type Carriage, type Clips } from './motion';
import { extrasOf, hangGarment, headPiece, loadPieces, showDetail, type Piece, fetchWear, weavesReady } from './wear';
import { Cloth, hangCloth, type ClothWind, type Seat } from './cloth';
import { hangCollars, type Flap } from './collar';
import { frameTime, Pacer, showTime } from './pacer';
import { collect, span, type Spans } from './spans';
import { windDirWorld, windTime } from './wind';
import { dangling, LegRig, Stance, STILL, planted, withHips } from './legs';
import { HEAD_TIPS, STRAIGHT, TorsoRig, TrunkLife, type TrunkPose } from './torso';
import { OUTFITS, PLAIN_WEAR, WIGS, type Wear, type Framing } from './wardrobe';

/** ms a frame of cloth may take, and may take while the picture is under 45 a second, and the frames it is judged over */
const CLOTH_MOST = 4, CLOTH_SLOW = 1.5, CLOTH_FRAMES = 120;

/** the hair's wind, for cloth */
function clothWind(still: boolean): ClothWind | null {
  const w = getWind();
  return still || !w.strength ? null : { dir: windDirWorld(w.dir), strength: w.strength, gust: w.gust, t: windTime() };
}

const FOV = 28; // a portrait lens: little perspective distortion on a face
/** hair covered by a wig's base: above his hairline and down to the nape (a plane, face mm) */
const WIG_CLIP = [0, 0.83, -0.56, 36];

export type AvatarOptions = {
  clay?: boolean | 'skin';
  blink?: 'quick' | 'his';
  /** the head to load first (a promise: the app checks ?head= against GET /api/models first) */
  headUrl?: string | Promise<string>;
  /** shading model: v2 (default) = skin shader + portrait rig with shadows; v1 = plain glTF materials, old rig */
  skin?: SkinVersion;
  /** quality tier; 'auto' starts high (mid on touch devices) and steps down while the frame rate stays low */
  tier?: Tier | 'auto';
  /** per-feature overrides on top of the tier (debug A/B) */
  features?: Partial<SkinFeatures>;
  tone?: ToneMap;
  /** the upper body under the head (src/body.ts) */
  body?: boolean;
  /** how much of him is shown: the face with what little of the body that includes, to the waist, the knees or head to foot */
  framing?: Framing;
  /** hems, skirts, jackets and scarf ends that hang and swing (src/cloth.ts); off on the low tier */
  cloth?: boolean;
  /** the height of the screen he is shown on, cm: for the life-size framing (the kiosk) */
  screenHeight?: number;
  /** WebGPU in place of WebGL (src/gpu.ts) */
  gpu?: Gpu | null;
  /** drawn on a beat of the screen's refreshes (src/pacer.ts) */
  pacing?: boolean;
};

/** One call of the browser's that he was worked out for. ms; `late`: how long the call came after the time the browser gave it. */
export type Picture = { at: number; gap: number; drawn: boolean; late: number; ms: number; spans: Spans };

export type { Framing };
/** face mm below the eyes where his soles stand, until the shoes say (tools/wardrobe/legs.ts) */
const FLOOR = -1641;
/** face mm from the eyes: top and bottom of the wider framings, and the least width they show (`full`: below the floor) */
const WIDE = { waist: { top: 170, bottom: -655, width: 660 }, knees: { top: 185, bottom: -1190, width: 700 }, full: { top: 200, bottom: -75, width: 700 } };

/** face mm: how far below the eyes shadows reach (null = the floor) and how far from the neck's axis, per framing */
const SHADOWED = { bust: { down: -480, radius: 330 }, waist: { down: -720, radius: 450 }, knees: { down: -1250, radius: 450 }, full: { down: null, radius: 450 }, life: { down: null, radius: 450 } };

export type AvatarStats = { renderer: 'webgl' | 'webgpu'; hands: string; wear: string; cloth: string; /** why the tier is what it is, oldest first */ tiers: string[]; fps: number; /** src/pacer.ts */ pace: { refresh: number; every: number; clock: number; work: number; held: number; free: number | null }; drawCalls: number; triangles: number; morphs: number; pixelRatio: number; head: 'glb' | 'placeholder'; camera: string; shading: string; body: 'off' | 'loading' | 'on' | 'none' };

const TIERS: Tier[] = ['high', 'mid', 'low'];
const SHADOW_MAP: Record<Tier, number> = { high: 1024, mid: 512, low: 512 };

/** Lets the page take input and draw before the next piece of work. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve));

const AXIS_X = new THREE.Vector3(1, 0, 0), AXIS_Y = new THREE.Vector3(0, 1, 0), AXIS_Z = new THREE.Vector3(0, 0, 1);

export function createAvatar(container: HTMLElement, opts: AvatarOptions = {}) {
  const mobile = matchMedia('(pointer: coarse)').matches;
  const gpu = opts.gpu ?? null;
  const renderer = gpu?.renderer ?? new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0); // the background is CSS (cheap gradient + vignette)
  renderer.domElement.className = 'avatar-canvas';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 50);

  const version: SkinVersion = opts.skin ?? 'v2';
  const lighting = setupLighting(renderer, scene, version, opts.tone, gpu?.makePmrem);
  let tier: Tier = opts.tier && opts.tier !== 'auto' ? opts.tier : mobile ? 'mid' : 'high';
  const autoTier = !opts.tier || opts.tier === 'auto';
  const tierLog = new TierLog();
  tierLog.add(performance.now(), `${tier}: ${autoTier ? `first choice, ${mobile ? 'touch' : 'no touch'}` : 'set by hand'}, dpr ${renderer.getPixelRatio()} of ${devicePixelRatio}`);
  const features = (): SkinFeatures => ({ ...TIER_FEATURES[tier], ...opts.features });
  let applyShading: () => void = () => {};

  // the head hangs from a neck pivot so head rotations look natural
  const pivot = new THREE.Group();
  scene.add(pivot);
  const holder = new THREE.Group();
  pivot.add(holder);
  // with a body, the head's skin hangs from this bone: it is the pivot itself, so what is fixed to it moves as the head always has
  const headBone = new THREE.Bone();
  headBone.name = 'head-bone'; // `head` is the mesh
  holder.add(headBone);

  // Orbit (View > Orbit, ?orbit=1): turn the head in front of the fixed lights to see it from every side. Drag to
  // turn (yaw all the way round, pitch ±60°), wheel or +/- to zoom, arrows to turn, double-click or 0 to reset; Spin
  // (?spin=<deg/s>) turns it on its own. Lights stay put, so the hair is lit as visitors would see it if he turned.
  // Both are live (setOrbit/setSpin); turning orbit off eases the view back to the front.
  let orbitYaw = 0;
  let orbitPitch = 0;
  let orbitZoom = 1;
  let orbitSpin = 0;
  let easing = false; // easing back to the front view
  let drag: { x: number; y: number; yaw: number; pitch: number } | null = null;
  let detachOrbit: (() => void) | null = null;
  const typingIn = (t: EventTarget | null) =>
    t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || !!t.closest('.settings'));
  function zoomBy(f: number) {
    easing = false;
    orbitZoom = THREE.MathUtils.clamp(orbitZoom * f, 0.4, 3);
    onResize();
  }
  function resetView() {
    // the shortest way back: yaw within ±180° first
    orbitYaw = Math.atan2(Math.sin(orbitYaw), Math.cos(orbitYaw));
    easing = true;
  }
  function setOrbit(on: boolean) {
    if (on === !!detachOrbit) return;
    const el = renderer.domElement;
    if (!on) {
      detachOrbit!();
      detachOrbit = null;
      drag = null;
      resetView();
      return;
    }
    const ac = new AbortController();
    const o = { signal: ac.signal };
    el.style.touchAction = 'none';
    el.style.cursor = 'grab';
    el.addEventListener('pointerdown', (ev) => {
      if (el.dataset.noOrbit) return; // the scene debug editor is dragging a light gizmo
      easing = false;
      drag = { x: ev.clientX, y: ev.clientY, yaw: orbitYaw, pitch: orbitPitch };
      el.setPointerCapture(ev.pointerId);
      el.style.cursor = 'grabbing';
    }, o);
    el.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      const s = (Math.PI * 1.5) / Math.max(320, el.clientWidth);
      orbitYaw = drag.yaw + (ev.clientX - drag.x) * s;
      orbitPitch = THREE.MathUtils.clamp(drag.pitch + (ev.clientY - drag.y) * s, -Math.PI / 3, Math.PI / 3);
    }, o);
    const end = () => {
      drag = null;
      el.style.cursor = 'grab';
    };
    el.addEventListener('pointerup', end, o);
    el.addEventListener('pointercancel', end, o);
    el.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      zoomBy(Math.exp(ev.deltaY * 0.001));
    }, { passive: false, signal: ac.signal });
    el.addEventListener('dblclick', resetView, o);
    window.addEventListener('keydown', (ev) => {
      if (typingIn(ev.target) || typingIn(document.activeElement) || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key === '+' || ev.key === '=') zoomBy(0.9);
      else if (ev.key === '-') zoomBy(1.1);
      else if (ev.key === '0') resetView();
      else if (ev.key === 'ArrowLeft') orbitYaw -= Math.PI / 12;
      else if (ev.key === 'ArrowRight') orbitYaw += Math.PI / 12;
      else return;
      if (ev.key.startsWith('Arrow')) easing = false;
    }, o);
    detachOrbit = () => {
      ac.abort();
      el.style.touchAction = '';
      el.style.cursor = '';
    };
  }
  /** per frame: spin, and the ease back to the front view */
  function stepOrbit(dt: number) {
    if (orbitSpin && !drag) orbitYaw += orbitSpin * dt;
    if (!easing) return;
    const k = 1 - Math.exp(-dt * 6);
    if (!orbitSpin) orbitYaw += (0 - orbitYaw) * k;
    orbitPitch += (0 - orbitPitch) * k;
    orbitZoom += (1 - orbitZoom) * k;
    onResize();
    if (Math.abs(orbitPitch) < 1e-3 && Math.abs(orbitZoom - 1) < 1e-3 && (orbitSpin || Math.abs(orbitYaw) < 1e-3)) {
      if (!orbitSpin) orbitYaw = 0;
      orbitPitch = 0;
      orbitZoom = 1;
      easing = false;
      onResize();
    }
  }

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
  let body: BodyParts | null = null;
  let bodyState: AvatarStats['body'] = opts.body ? 'loading' : 'off';
  let bodyFile: Promise<ArrayBuffer> | null = null;
  let bodyFade = 1; // comes up from the dark, as it loads after the head
  const pivotRest = new THREE.Vector3();
  // his hands (src/arms.ts, src/gesture.ts): only moved when the framing shows them
  let framing: Framing = opts.framing ?? 'bust';
  let arms: ArmRig | null = null;
  const gestures = new Gestures();
  // the clips under it all (src/motion.ts), once the body is there to lay them on; `?clip=` tries another in their place
  let wantedClip: string | null = null, source: Source | null = null, clips: Clips | null = null, layer: MotionLayer | null = null;
  /** what keeps his eyes where they are with the trunk held as the clip and the pose have it: how far the hips move (metres) */
  const under = new THREE.Vector3();
  let clipsAsked = false;
  let heard: GestureInput['speech'] = null;
  // trousers and shoes (src/legs.ts): loaded and shown when the framing reaches them
  let legs: LegRig | null = null;
  const stance = new Stance();
  /** how much of the chest's turn the pelvis takes along, standing */
  const HIPS_GO = 0.3;
  let went: TrunkPose = STRAIGHT;
  const turnOf = new THREE.Quaternion(), tilted = new THREE.Quaternion();
  let propsYaw = 0;
  let dangled = 0;
  // the spine between the two (src/torso.ts)
  let torso: TorsoRig | null = null;
  const trunkLife = new TrunkLife();
  let waiting = false;
  // how the scene has him stand or sit (src/pose.ts); his eyes stay where they are
  let posed: PoseDef | null = null;
  const poseLife = new PoseLife();
  const props = new THREE.Group();
  props.name = 'props';
  let things: Prop[] = [];
  let inHand: Array<{ thing: Prop; side: 'L' | 'R' }> = [];
  scene.add(props);
  let screenHeight = opts.screenHeight ?? 144;
  /** face mm from the eyes to the floor he stands on by his shoes, and to the floor of the pose */
  let soles = FLOOR;
  let floorMm = FLOOR;
  let floorY: number | null = null; // world height of the floor under him
  // the wardrobe (src/wear.ts): what is wanted, what hangs on the head now, and the hair it covers
  let wanted: Wear = { ...PLAIN_WEAR };
  let worn = '';
  let wearSeq = 0;
  let garments: THREE.Group[] = [];
  // their loose parts as cloth (src/cloth.ts), and the tier it was made for
  let clothOn = opts.cloth ?? false, clothTier: Tier | null = null;
  let cloths: Array<Cloth | Flap> = [];
  // turned off for this visit when it costs too much; what it has cost since it was hung (the first frames, which lay it, apart)
  let clothSlow = false, clothFrames = 0, clothMs = 0;
  const seat: Seat & { at: THREE.Object3D | null } = { at: null, into: new THREE.Matrix4(), half: [0, 0] };
  let headItems: THREE.Group[] = [];
  let clip: Clip | null = null;
  let headHair: { uniforms: object; onNew(fn: (o: THREE.Object3D) => Promise<unknown>): void; setWig(w: WigLook | null): void; setHat(plane: number[] | null): void; longShare(): number; changing(): boolean } | null = null;
  let unitNow = 0.001; // metres per face mm of the head shown
  const view = new THREE.Matrix4();
  // overlays on skin, hair and clothes (src/layers.ts)
  let layers: Layers = { ...NO_LAYERS };
  const layerU = layerUniforms();
  let masksFor: THREE.Object3D | null = null;
  let nose: THREE.Mesh | null = null;
  let eyes: Array<{ node: THREE.Object3D; base: THREE.Quaternion }> = [];
  const driver = new MouthDriver();
  /** the head has the face correctives of tools/blender/face_keys.py */
  let rigged = false;
  let skinMaterial: THREE.Material | null = null;
  let wrinkleMap: THREE.Texture | null = null;
  let pose: Record<string, number> | null = null;
  let poseTurn = 0;
  let poseNod = 0;
  let headBox = new THREE.Box3();
  const eyeMid = new THREE.Vector3(0, 0.13, 0.08);

  const gaze = new Gaze();
  const life = new FaceLife();
  life.quickBlink = opts.blink !== 'his';
  let drunk = 0;
  let drunkWanted = 0;
  let drunkTime = 0;
  const director = new ExpressionDirector();
  let shown: string | null = null;
  let state: ConvState = 'intro';

  // Rooms (src/scenedebug/rooms.ts): the camera drifts a few cm (idle, and toward the pointer) so near and far part
  const framed = new THREE.Vector3();
  const rest = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const sway = new THREE.Vector2();
  const pointer = new THREE.Vector2();
  let roomShown = false;
  let parallax = true;
  let renderHook: () => void = () => {};
  const onPointer = (ev: PointerEvent) => pointer.set((ev.clientX / innerWidth) * 2 - 1, 1 - (ev.clientY / innerHeight) * 2).clampScalar(-1, 1);
  window.addEventListener('pointermove', onPointer, { passive: true });
  function stepSway(dt: number, t: number) {
    const on = roomShown && parallax;
    if (!on && !sway.lengthSq()) return;
    const k = 1 - Math.exp(-dt * 3);
    const x = on ? pointer.x * 0.022 + Math.sin(t * 0.23) * 0.006 : 0;
    const y = on ? pointer.y * 0.012 + Math.sin(t * 0.17) * 0.003 : 0;
    sway.set(sway.x + (x - sway.x) * k, sway.y + (y - sway.y) * k);
    if (!on && sway.length() < 1e-4) sway.set(0, 0);
    camera.position.set(framed.x + sway.x, framed.y + sway.y, framed.z);
    camera.lookAt(aim);
  }

  bindEyes(placeholder);
  frameHead(placeholder);

  let model: THREE.Object3D = placeholder;
  let detailLoaded: THREE.Texture | null = null;
  let headUrlNow = '';
  // shape keys changed by hand (the scene editor's Face pulls), saved per head on this device
  const pullStore = new PullStore();
  let pulls: HeadPulls | null = null;
  let headChanged: () => void = () => {};
  let loadSeq = 0;
  let detailTex: Promise<THREE.Texture | null> | null = null;
  const ready = Promise.resolve(opts.headUrl ?? DEFAULT_HEAD_URL)
    .then((url) => loadHead(url))
    .then(
      () => true,
      (err) => {
        console.info('head.glb not loaded, using placeholder:', err?.message ?? err);
        return false;
      },
    );

  /** Loads a head GLB and swaps it in (the old one is disposed): re-frames, re-bakes the skin and AO, re-binds eyes and hair. */
  async function loadHead(url: string) {
    const seq = ++loadSeq;
    const res = await fetch(asset(url));
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) throw new Error(res.ok ? 'no GLB at ' + url : `HTTP ${res.status}`);
    if (version === 'v2') detailTex ??= loadDetail();
    const showBody = !!opts.body;
    const saved = pullStore.get(modelOf(url));
    let edited: HeadPulls | null = null;
    const edit = (s: THREE.Object3D) => {
      if (showBody) {
        const f = faceFrame(s), head = s.getObjectByName('head');
        if (f && head) stillRing(s, (f.ipd * head.getWorldScale(new THREE.Vector3()).x) / 60);
        skinHead(s, headBone);
      }
      if (Object.keys(saved).length) (edited = HeadPulls.of(s))?.set(saved);
    };
    const [{ scene: next, morphs: map, hair }, detail] = await Promise.all([res.arrayBuffer().then((b) => parseHeadGlb(b, '/models/', edit)), detailTex]);
    if (seq !== loadSeq) {
      disposeModel(next);
      return; // a newer head was asked for meanwhile
    }
    if (opts.clay) {
      const clay = new THREE.MeshStandardMaterial({ color: 0xb9aea4, roughness: 0.55 });
      const clayEye = new THREE.MeshStandardMaterial({ color: 0x4a4440, roughness: 0.3 });
      next.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (mesh.userData.hairEdge && opts.clay === true) mesh.visible = false; // clay cards are opaque
        else if (opts.clay === 'skin') {
          if (mesh.name === 'head') mesh.material = clay;
        } else mesh.material = /eye/i.test(mesh.name) ? clayEye : clay;
      });
    }
    // the slow steps of a new head, each in a task of its own so that the page keeps answering meanwhile
    hair?.onNew(buildHidden);
    await breathe();
    if (seq !== loadSeq) return void disposeModel(next);
    const baked = version === 'v2' ? bakeHead(next) : null;
    await breathe();
    const frame = version === 'v2' ? faceFrame(next) : null;
    const face = next.getObjectByName('head') as THREE.Mesh | undefined;
    if (frame && face && features().wrinkle && map.has('corrWorry')) headWrinkles(face, frame);
    await breathe();
    if (seq !== loadSeq) return void disposeModel(next);
    if (opts.clay !== true) hair?.setBeard(version === 'v2' ? tier : 'mid');
    await breathe();
    if (seq !== loadSeq) return void disposeModel(next);
    dropBody();
    dropWear();
    dropNose();
    masksFor = null;
    headHair = hair;
    rigged = map.has('corrWorry');
    skinMaterial = null;
    if (version === 'v2') setupShading(next, detail, hair, baked, frame);
    holder.remove(model);
    if (model !== placeholder) disposeModel(model);
    model = next;
    holder.add(next);
    morphs = map;
    lastApplied.clear();
    bindEyes(next);
    frameHead(next);
    headUrlNow = url;
    pulls = edited;
    headChanged();
    wearNose();
    void warm();
    if (showBody) void addBody(seq);
    else void dressUp();
    console.info(`${url} loaded: ${map.size} morph targets`);
  }

  function dropNose() {
    if (!nose) return;
    nose.removeFromParent();
    nose.geometry.dispose();
    (nose.material as THREE.Material).dispose();
    nose = null;
  }

  /** The clown's nose over his own, on the head bone; its size is the setting. */
  function wearNose() {
    dropNose();
    const head = model.getObjectByName('head') as THREE.Mesh | undefined;
    const frame = faceFrame(model);
    if (!layers.rednose || !head || !frame || !morphs) return;
    atRest(() => {
      const unit = (frame.ipd * head.getWorldScale(new THREE.Vector3()).x) / 60;
      const at = head.localToWorld(noseTip(head, frame.eyeMid, frame.ipd));
      at.z -= 3 * unit;
      nose = clownNose(headBone.worldToLocal(at), (8 + 8 * layers.rednose) * unit);
      nose.castShadow = version === 'v2' && features().shadow;
      headBone.add(nose);
    });
  }

  /** The mask textures for the head shown, when an overlay first needs them. */
  function drawMasks() {
    const head = model.getObjectByName('head') as THREE.Mesh | undefined;
    if (masksFor === model || !head) return;
    // (turned, his eyes are elsewhere, and the paint would miss his mouth by a little)
    const frame = atRest(() => faceFrame(model));
    if (!frame) return;
    masksFor = model;
    const lips = mouthPlace(head, frame.eyeMid, frame.ipd);
    const tip = noseTip(head, frame.eyeMid, frame.ipd);
    // the lips' front is a little behind the nose's tip
    fillMasks(layerU, { ...lips, z: ((tip.z - frame.eyeMid.z) / frame.ipd) * 60 - 16 });
    beardPaint.hairPaintMap.value = layerU.layerPaint.value;
    beardPaint.hairPaintFrame.value.set(frame.eyeMid.x, frame.eyeMid.y, frame.eyeMid.z, frame.ipd);
  }

  function dropBody() {
    if (!body) return;
    body.group.removeFromParent();
    disposeModel(body.group);
    body = null;
    arms = null;
    torso = null;
    layer = null;
  }

  function dropWear() {
    wearSeq++;
    for (const g of [...garments, ...headItems]) {
      g.removeFromParent();
      disposeModel(g);
    }
    garments = [];
    headItems = [];
    dropLegs();
    clip = null;
    worn = '';
  }

  function dropLegs() {
    dropCloth();
    if (!legs) return;
    legs.reset();
    legs.group.removeFromParent();
    disposeModel(legs.group);
    legs = null;
  }

  /** What he holds goes where his hand is: the thing places itself by the hand's joints. */
  function handJoints(side: 'L' | 'R'): HandJoints | null {
    const at = (name: string) => {
      const b = body?.skeleton.bones.find((x) => x.name === bone(name + side));
      return b && props.worldToLocal(b.getWorldPosition(new THREE.Vector3()));
    };
    const wrist = at('hand');
    const fingers = FINGERS.map((f) => [1, 2, 3].map((i) => at(`${f}${i}`)));
    if (!wrist || fingers.flat().some((p) => !p)) return null;
    // (the tips have no bone: the last joint's length on)
    return { wrist, fingers: (fingers as THREE.Vector3[][]).map((f) => [...f, f[2]!.clone().multiplyScalar(1.9).addScaledVector(f[1]!, -0.9)]) };
  }
  function holdThings() {
    for (const { thing, side } of inHand) {
      const hand = handJoints(side);
      if (hand) thing.hold?.(hand);
    }
  }

  function dropCloth() {
    for (const c of cloths.splice(0)) c.takeOff();
    clothTier = null;
    clothFrames = -30;
    clothMs = 0;
  }

  /** The loose parts of what he wears as cloth: standing, and where the picture shows them. */
  function hangLoose() {
    dropCloth();
    clothTier = tier;
    if (!clothOn || clothSlow || !body) return;
    // (hems hang over trousers, so only where those are; collars in any framing)
    const under = legs?.group;
    const worn = garments.map((root) => ({ name: root.name, root: root as THREE.Object3D, lower: root.parent === under }));
    // (the T-shirt only with nothing over it)
    if (body.shirt.visible && worn.every((w) => w.lower)) worn.push({ name: body.shirt.name, root: body.shirt, lower: false });
    const sits = !!posed?.seated && framing !== 'bust';
    cloths = [...(legs ? hangCloth(worn, body.skeleton, { eyeMid, unit: unitNow }, tier, sits) : []), ...hangCollars(worn, unitNow, tier)];
  }

  /** The frame-time guard (docs/art/cloth.md): cloth goes when it alone takes too long, or takes its share of a slow picture. */
  function guardCloth(ms: number) {
    if (++clothFrames <= 0) return;
    clothMs += ms;
    if (clothFrames < CLOTH_FRAMES) return;
    const mean = clothMs / clothFrames;
    clothFrames = 0;
    clothMs = 0;
    if (document.hidden || (mean <= CLOTH_MOST && (freeFps() >= 45 || mean <= CLOTH_SLOW))) return;
    clothSlow = true;
    console.info(`cloth takes ${mean.toFixed(1)} ms a frame at ${freeFps().toFixed(0)} fps: off for this visit`);
    dropCloth();
  }

  /** Where the top of what he sits on is now, for the cloth; null standing. */
  function seatNow(): Seat | null {
    if (!posed?.seated || !props.visible || !seat.at) return null;
    seat.at.updateWorldMatrix(true, false);
    seat.into.copy(seat.at.matrixWorld).invert();
    return seat;
  }

  /** What hangs over his hips goes with them, and seated with his thighs (src/seat.ts); standing, it may hang as cloth. */
  function layHems() {
    dropCloth();
    weighHems();
    hangLoose();
  }

  function weighHems() {
    const b = body;
    if (!b) return;
    const bones = b.skeleton.bones, short = bones.map((x) => shortBone(x.name));
    const thighs: [number, number] = [short.indexOf('thighL'), short.indexOf('thighR')];
    if (thighs.includes(-1)) return;
    const hang = { hips: short.indexOf('hips'), spine: ['root', 'spine', 'chest'].map((n) => short.indexOf(n)), thighs, arm: (k: number) => /^(upperarm|forearm|twist|hand|thumb|index|middle|ring|pinky|clavicle)/.test(short[k]!) };
    const seated = !!posed?.seated && framing !== 'bust';
    atRest(() => {
      const v = new THREE.Vector3(), cloth: Parameters<typeof clothUnder>[0] = [];
      const place = (m: THREE.Mesh) => (i: number) => v.fromBufferAttribute(m.geometry.getAttribute('position'), i).applyMatrix4(m.matrix).sub(eyeMid).divideScalar(unitNow);
      if (seated)
        for (const g of garments) if (g.parent === legs?.group) g.traverse((o) => {
          if (!o.name.endsWith('_lo')) return;
          const m = o as THREE.SkinnedMesh, at = place(m);
          for (let i = 0; i < m.geometry.getAttribute('position').count; i++) cloth.push({ at: at(i).clone(), own: weightsAt(m.geometry, i) });
        });
      const under = clothUnder(cloth);
      // (the trousers are weighted to the legs already; the state coat's skirts hang from the hips, so they are hems)
      for (const root of [b.shirt, ...garments.filter((g) => g.parent === b.group || g.name === 'coat-royal-skirt')])
        root.traverse((o) => {
          const m = o as THREE.SkinnedMesh;
          if (!m.isSkinnedMesh) return;
          hangHems(m, seated, place(m), hang, under);
        });
    });
  }

  /** face mm from the eyes to the set's floor: under his feet, or below the dais he stands on */
  function setFloor() {
    return floorMm - (posed?.lift ?? 0) * 1000;
  }

  /** The pose's things, on its floor, where the picture shows more than his face. */
  function placeProps() {
    props.visible = !!body;
    for (const t of things) t.group.visible = framing !== 'bust' || !!t.always;
    // (turned with him when the view is orbited, about his neck)
    props.position.set(eyeMid.x, eyeMid.y + floorMm * unitNow, eyeMid.z).sub(pivotRest).applyAxisAngle(AXIS_Y, orbitYaw).add(pivotRest);
    props.quaternion.setFromAxisAngle(AXIS_Y, orbitYaw);
    props.scale.setScalar(unitNow * 1000);
  }

  function buildProps() {
    for (const t of things) {
      t.group.removeFromParent();
      disposeModel(t.group);
    }
    inHand = [];
    things = (posed?.props ?? []).flatMap(({ id, at = [0, 0], turn = 0, tilt = 0, hand }) => {
      const t = PROPS[id]?.();
      if (!t) return [];
      t.group.position.set(at[0], 0, at[1]);
      t.group.rotation.set(THREE.MathUtils.degToRad(tilt), THREE.MathUtils.degToRad(turn), 0);
      if (hand) inHand.push({ thing: t, side: hand === 'left' ? 'L' : 'R' });
      props.add(t.group);
      return [t];
    });
    seat.at = null;
    for (const t of things) {
      const at = t.seat && t.group.getObjectByName('contact.seat');
      if (at) Object.assign(seat, { at, half: t.seat!.half, round: t.seat!.round });
    }
    placeProps();
  }

  /** The body and what is on it at `k` of their colours: they come up from the dark. */
  function fadeIn(k: number) {
    for (const root of body ? [body.skin, body.shirt, ...Object.values(body.hands), ...garments, ...(legs ? [legs.group] : [])] : [])
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.userData.colour) (m.material as THREE.MeshStandardMaterial).color.copy(m.userData.colour as THREE.Color).multiplyScalar(k);
      });
  }

  /** Runs `fn` with the head at rest (as it was fitted), whatever it is doing just now. */
  function atRest<T>(fn: () => T): T {
    const now = { p: pivot.position.clone(), q: pivot.quaternion.clone() };
    pivot.position.copy(pivotRest);
    pivot.quaternion.identity();
    scene.updateMatrixWorld(true);
    const out = fn();
    pivot.position.copy(now.p);
    pivot.quaternion.copy(now.q);
    return out;
  }

  /** Puts on what is wanted (docs/art/wardrobe.md): all of it at once, when its files are there. */
  // a change of clothes is faded over (src/curtain.ts); the first ones put on, and a change of framing, are not
  const curtain = new Curtain(renderer.domElement, () => director.player.reducedMotion, () => onScreen());
  const changing = () => !!morphs && !!worn && worn !== Object.values(wanted).join(' ');
  let layersDue: Layers | null = null; // what goes with the new clothes (the clown's paint)
  let dressing: Promise<void> = Promise.resolve();
  let changes = 0; // of clothes under way
  const dressUp = () => (dressing = changeClothes().catch((err) => console.info('wardrobe:', (err as Error)?.message ?? err)).finally(() => changes--), changes++, dressing);

  async function changeClothes() {
    if (!morphs) return;
    const seq = ++wearSeq, wear = { ...wanted };
    const [pieces] = await Promise.all([loadPieces(wear, !!body, framing !== 'bust'), lodReady]);
    if (seq !== wearSeq) return;
    const swap = () => {
      if (seq !== wearSeq) return;
      putOn(wear, pieces);
      if (layersDue) applyLayers(layersDue);
    };
    if (!changing()) return swap();
    await curtain.cover(swap);
  }

  function putOn(wear: Wear, pieces: Piece[]) {
    for (const g of [...garments, ...headItems]) {
      g.removeFromParent();
      disposeModel(g);
    }
    garments = [];
    headItems = [];
    dropLegs();
    clip = null;
    floorY = null;
    const head = model.getObjectByName('head') as THREE.SkinnedMesh | undefined;
    const frame = faceFrame(model);
    atRest(() => {
      if (!head || !frame) return;
      const unit = (unitNow = (frame.ipd * head.getWorldScale(new THREE.Vector3()).x) / 60);
      for (const p of pieces) {
        if (p.garment) {
          if (!body) continue;
          const ring = neckRing(head);
          if (!ring) continue;
          const at = new THREE.Vector3(), mean = ring.reduce((s, v) => s.add(head.localToWorld(at.fromBufferAttribute(head.geometry.getAttribute('position'), v[0]!))), new THREE.Vector3()).divideScalar(ring.length);
          if (p.lower) {
            if (!legs) {
              torso?.setHips(new THREE.Vector3(), new THREE.Quaternion());
              legs = new LegRig(body.skeleton.bones);
              scene.add(legs.group);
              soles = extrasOf(p).floor ?? FLOOR;
              floorMm = standingOn();
              floorY = eyeMid.y + floorMm * unit;
              legs.shadow(floorY);
              legs.group.updateMatrixWorld(true);
            }
            const g = hangGarment(p, body, head, mean);
            legs.group.add(g);
            garments.push(g);
            continue;
          }
          const g = hangGarment(p, body, head, mean);
          body.group.add(g);
          garments.push(g);
        } else {
          const g = headPiece(p, eyeMid, unit);
          headBone.add(g);
          headItems.push(g);
          const c = extrasOf(p).clip;
          if (c && Object.keys(c).length) clip = c;
        }
      }
    });
    const wig = WIGS[wear.wig];
    // under a wig his own hairline and nape go too
    if (wig?.melanin) clip = { plane: WIG_CLIP };
    headHair?.setHat(wig?.melanin ? null : clip?.plane ?? null);
    headHair?.setWig(wig?.melanin ? { melanin: wig.melanin, colour: wig.colour, style: wig.style } : null);
    if (opts.clay === true) for (const g of headItems) g.traverse((o) => void (o.name === 'lens-shine' && (o.visible = false)));
    if (body) body.shirt.visible = !(garments.length && OUTFITS[wear.outfit]!.hideShirt);
    for (const g of [...garments, ...headItems]) {
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const soft = m.name.startsWith('lens');
        if (version === 'v2' && !soft) m.castShadow = m.receiveShadow = true;
        m.userData.colour ??= (m.material as THREE.MeshStandardMaterial).color.clone();
      });
    }
    showBodyDetail();
    layHems();
    placeProps();
    refitShadows();
    worn = Object.values(wear).join(' ');
    if (framing !== 'bust') onResize();
  }

  /** Puts the body under the head shown; without one (or one that doesn't fit) the page stays as it is. */
  async function addBody(seq: number) {
    try {
      // with what he is to wear, so he never shows up in the wrong clothes first
      const wear = { ...wanted }, ws = ++wearSeq;
      const lower = framing !== 'bust';
      if (!clipsAsked) {
        clipsAsked = true;
        void loadMotion().then((c) => ((clips = c), layClip())).catch((err) => console.info('no motion:', (err as Error).message));
      }
      const [parts, pieces] = await Promise.all([(bodyFile ??= fetchBody()).then(parseBody), loadPieces(wear, true, lower), lodReady]);
      if (seq !== loadSeq) return;
      const head = model.getObjectByName('head') as THREE.SkinnedMesh;
      // joined at rest, whatever the head is doing just now
      const now = { p: pivot.position.clone(), q: pivot.quaternion.clone() };
      pivot.position.copy(pivotRest);
      pivot.quaternion.identity();
      scene.updateMatrixWorld(true);
      const frame = faceFrame(model);
      const unit = frame && (frame.ipd * head.getWorldScale(new THREE.Vector3()).x) / 60;
      body = unit ? joinBody(parts, head, headBone, eyeMid, unit) : null;
      if (body) {
        scene.add(body.group);
        scene.updateMatrixWorld(true);
        if (version === 'v2' && head.geometry.getAttribute('skinBake')) bakeBody(body.skin, body.shirt, head, eyeMid, unit!);
        dressBody(body, head);
        arms = armRig(body, unit!);
        torso = TorsoRig.fits(body.skeleton.bones) ? new TorsoRig(body.skeleton.bones) : null;
        const hips = body.skeleton.bones.find((b) => b.name === bone('hips'));
        body.group.updateMatrixWorld(true);
        hipsBack.copy(hips?.matrixWorld ?? hipsBack.identity()).invert();
        layClip();
        grimy(body.shirt.material as THREE.Material, head.getWorldScale(new THREE.Vector3()).x);
      }
      pivot.position.copy(now.p);
      pivot.quaternion.copy(now.q);
      if (ws === wearSeq && lower === (framing !== 'bust')) putOn(wear, pieces);
      else void dressUp();
      bodyState = body ? 'on' : 'none';
      bodyFade = 0;
      if (body) {
        applyShading();
        for (const m of [body.skin, body.shirt, ...Object.values(body.hands)]) m.userData.colour = (m.material as THREE.MeshStandardMaterial).color.clone();
        fadeIn(0);
        void warm();
      } else console.info('the body does not fit this head');
    } catch (err) {
      bodyState = 'none';
      console.info('no body:', (err as Error)?.message ?? err);
    }
  }

  /** The body and garments at the tier's level of detail (the hands have their own meshes, showHands). */
  function showBodyDetail() {
    for (const root of [...(body ? [body.skin, body.shirt] : []), ...garments]) showDetail(root, tier, unitNow);
    if (clothTier && clothTier !== tier) hangLoose();
  }

  /** What the shadows cover: with a body, what the framing shows of him (and some more); else the head, as lighting.fitShadow left it. */
  function shadowBounds(): ShadowBounds | null {
    if (!body) return null;
    const { down, radius } = SHADOWED[framing];
    const y0 = eyeMid.y + (down ?? setFloor() - 20) * unitNow;
    const around = framing !== 'bust' && things.length ? 750 : radius;
    return { x: pivotRest.x, z: pivotRest.z, y0, y1: headBox.max.y + 40 * unitNow, radius: around * unitNow };
  }

  function refitShadows() {
    const bounds = shadowBounds();
    if (bounds) scene.traverse((o) => void ((o as THREE.DirectionalLight).isDirectionalLight && o.castShadow && fitShadowCamera(o as THREE.DirectionalLight, bounds)));
    renderer.shadowMap.needsUpdate = true;
  }

  /** What a bone has done since rest, face mm, in the space of the set (which an orbited view turns along). */
  const hipsBack = new THREE.Matrix4();
  function sinceRest(b: THREE.Bone, back: THREE.Matrix4) {
    const mm = new THREE.Matrix4().makeScale(unitNow, unitNow, unitNow).setPosition(eyeMid);
    const set = new THREE.Matrix4().makeTranslation(pivotRest).multiply(new THREE.Matrix4().makeRotationY(orbitYaw)).multiply(new THREE.Matrix4().makeTranslation(pivotRest.clone().negate()));
    return set.multiply(mm).invert().multiply(b.matrixWorld).multiply(back).multiply(mm);
  }

  /** The arms' rig, measured on the body as joined (at rest). */
  function armRig(b: BodyParts, unit: number): ArmRig | null {
    const mm = (w: THREE.Vector3) => w.sub(eyeMid).divideScalar(unit);
    const p = new THREE.Vector3(), n = b.shirt.geometry.getAttribute('position').count;
    b.group.updateMatrixWorld(true);
    b.skeleton.update();
    const trunk = Array.from({ length: n }, (_, i): V => mm(b.shirt.getVertexPosition(i, p).applyMatrix4(b.shirt.matrixWorld)).toArray());
    return ArmRig.of(b.skeleton.bones, mm, trunk);
  }

  /** The scene's clips on this body, and the hips' place that keeps his eyes still over them. */
  function layClip() {
    layer = null;
    under.set(0, 0, 0);
    if (!body || !torso) return;
    const own = clips && source && arms && atRest(() => {
      const bones = body!.skeleton.bones, was = bones.map((b) => b.quaternion.clone());
      for (const b of bones) b.quaternion.identity();
      body!.group.updateMatrixWorld(true);
      const clip = fromClip(retarget(source!, bones), clips!.stand!.curls, clips!.stand!.feet);
      bones.forEach((b, i) => b.quaternion.copy(was[i]!));
      return { own: clip };
    });
    const def = own ? { ...posed?.clip, idle: 'own', talk: undefined } : posed?.clip;
    if (clips && def) layer = new MotionLayer({ ...clips, ...own }, def);
    const hips = withHips(STILL, posed?.hips), s = posed?.spine;
    turnOf.setFromAxisAngle(AXIS_Y, hips.yaw).multiply(q.setFromAxisAngle(AXIS_Z, hips.roll)).multiply(hips.pelvis ?? q.identity());
    const d = THREE.MathUtils.degToRad;
    if (posed) under.copy(torso.under(pivotRest, { ...STRAIGHT, pitch: d(s?.pitch ?? 0), yaw: d(s?.turn ?? 0), roll: d(s?.roll ?? 0) }, turnOf, layer?.held));
    standOn();
  }

  /** face mm from the eyes to the floor: as the pose says, else as far below the hips as a man standing on nearly straight legs has it */
  function standingOn() {
    if (posed?.eye) return -posed.eye * 1000;
    return soles + (layer ? under.y / unitNow - 8 : 0);
  }
  function standOn() {
    floorMm = standingOn();
    if (legs && floorY !== null) {
      floorY = eyeMid.y + floorMm * unitNow;
      legs.shadow(floorY);
    }
    placeProps();
  }

  /** The hands' places of the pose, those on its props looked up. */
  function styleHands() {
    const d = new THREE.Vector3(), found = contactsOf(things, props);
    const where = (n: string): V | null => {
      const c = found[n];
      return c ? (d.fromArray(c.at).multiplyScalar(1000).setY(c.at[1] * 1000 + floorMm).toArray() as V) : null;
    };
    const key = (n: string, side: 1 | -1): Rest => (n === 'clip' ? 'clip' : placed(POSE_HANDS[n] ?? POSE_HANDS.hang!, side, where) ?? 'clip');
    gestures.setStyle({ rests: posed?.rests?.map(([l, r]) => [key(l, 1), key(r, -1)]), held: posed?.held, size: posed?.gesture, arms: posed?.clip?.arms });
  }

  /** View > Animation clip */
  async function setAnimation(name: string | null) {
    if (name === wantedClip) return;
    wantedClip = name;
    const got = name ? await loadClip(name).catch((err) => void console.info('no clip:', (err as Error).message)) : null;
    if (wantedClip !== name) return;
    source = got ?? null;
    layClip();
  }

  /** the hands' mesh for the tier; in clay as the rest of the skin */
  function showHands() {
    if (!body) return;
    const want = body.hands[tier] ? tier : 'high';
    for (const [t, mesh] of Object.entries(body.hands)) mesh.visible = t === want;
  }

  /** The neck takes the colours along the head's edge, evened out below it; the shirt keeps its own. */
  function dressBody(b: BodyParts, head: THREE.Mesh) {
    const clay = opts.clay ? new THREE.Color(0xb9aea4) : null;
    const n = b.skin.geometry.getAttribute('position').count, near = b.skin.geometry.getAttribute('ringFar');
    const tint = clay ? null : edgeColours(head, b.ring);
    if (tint) {
      const colour = new Float32Array(3 * n), c = new THREE.Color();
      const at = new Map(b.ring.flatMap((v, k) => v.map((i) => [i, k] as const)));
      const mean = tint.reduce((a, t) => a.add(t), new THREE.Color(0, 0, 0)).multiplyScalar(1 / tint.length);
      for (let i = 0; i < n; i++) c.copy(tint[at.get(near.getX(i))!]!).lerp(mean, THREE.MathUtils.smoothstep(near.getY(i), 0, 40)).toArray(colour, 3 * i);
      b.skin.geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
    }
    // the hands: the edge's mean colour, with their own nails and creases over it (all that shows in clay)
    const mean = tint?.reduce((a, t) => a.add(t), new THREE.Color(0, 0, 0)).multiplyScalar(1 / tint.length);
    for (const hand of Object.values(b.hands)) {
      const own = hand.geometry.getAttribute('_tint'), count = hand.geometry.getAttribute('position').count;
      const colour = new Float32Array(3 * count), base = mean ?? new THREE.Color(1, 1, 1);
      for (let i = 0; i < count; i++) colour.set([base.r * (own?.getX(i) ?? 1), base.g * (own?.getY(i) ?? 1), base.b * (own?.getZ(i) ?? 1)], 3 * i);
      hand.geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
      const m = hand.material as THREE.MeshStandardMaterial;
      m.vertexColors = true;
      m.color.copy(!tint && clay ? clay : new THREE.Color(0xffffff));
    }
    const skin = b.skin.material as THREE.MeshStandardMaterial;
    skin.vertexColors = !!tint;
    if (tint) skin.color.set(0xffffff);
    else if (clay) skin.color.copy(clay);
    showHands();
    if (opts.clay === true) (b.shirt.material as THREE.MeshStandardMaterial).color.set(0x8f8a86);
    if (version !== 'v2' || !b.skin.geometry.getAttribute('skinBake')) return;
    for (const hand of Object.values(b.hands)) bakeHands(hand);
    for (const m of [b.skin, b.shirt, ...Object.values(b.hands)]) m.castShadow = m.receiveShadow = true;
    patchAo(b.shirt.material as THREE.Material, 0.4);
  }

  /** The head's skin colour (linear) at each point of its edge; null when it can't be read. */
  function edgeColours(head: THREE.Mesh, ring: number[][]): THREE.Color[] | null {
    const map = (skinMaterial as THREE.MeshStandardMaterial | null)?.map ?? (head.material as THREE.MeshStandardMaterial).map;
    const uv = head.geometry.getAttribute('uv');
    const size = 256; // of the whole skin image: each pixel is a few mm of skin
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    if (!map?.image || !uv || !g) return null;
    g.drawImage(map.image as CanvasImageSource, 0, 0, size, size);
    const px = g.getImageData(0, 0, size, size).data, p = new THREE.Vector2();
    return ring.map((v) => {
      p.fromBufferAttribute(uv as THREE.BufferAttribute, v[0]!);
      map.transformUv(p); // flips y too, when the texture does
      const at = 4 * (Math.min(size - 1, Math.floor(p.y * size)) * size + Math.min(size - 1, Math.floor(p.x * size)));
      return new THREE.Color().setRGB(px[at]! / 255, px[at + 1]! / 255, px[at + 2]! / 255, THREE.SRGBColorSpace);
    });
  }

  function disposeModel(root: THREE.Object3D) {
    const done = new Set<unknown>();
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (!m || done.has(m)) continue;
        done.add(m);
        for (const v of Object.values(m)) {
          if (!(v instanceof THREE.Texture) || done.has(v) || v === detailLoaded) continue;
          done.add(v);
          v.dispose();
        }
        m.dispose();
      }
    });
  }

  function loadDetail() {
    return new THREE.TextureLoader().loadAsync(asset(DETAIL_URL)).then(
      (t) => {
        detailLoaded = t;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = THREE.NoColorSpace;
        t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
        return t;
      },
      () => null,
    );
  }

  /** v2: bakes AO/curvature/thickness, swaps the skin for the skin shader, enables shadows; rerun on tier change. */
  function setupShading(model: THREE.Object3D, detail: THREE.Texture | null, hair: { setSoft(on: boolean): void; setBeard(tier: Tier | 'off'): void } | null, baked: ReturnType<typeof bakeHead>, frame: ReturnType<typeof faceFrame>) {
    const head = model.getObjectByName('head') as THREE.Mesh | undefined;
    if (!baked || !frame || !head) return;
    console.info(`skin bake: ${baked.vertices} vertices in ${baked.ms} ms, front AO ${baked.aoFront}`);
    const base = head.material as THREE.MeshStandardMaterial;
    wrinkleMap?.dispose();
    wrinkleMap = null;
    const clay = opts.clay ? new THREE.Color(0xb9aea4) : undefined;
    const others: THREE.Mesh[] = [];
    const oral: THREE.Mesh[] = [];
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      // clay hair is opaque cards (no alpha test), so it would cast solid slabs
      // eyes only receive (a cornea sphere shadowing itself acnes)
      mesh.castShadow = !(opts.clay === true && /hair/i.test(mesh.name)) && !/^eye/i.test(mesh.name) && !mesh.userData.hairEdge && !mesh.userData.eyeBand;
      // the shadow map is too coarse for a mouth: the lips' shadow blacks out the front teeth, so they use the baked AO
      mesh.receiveShadow = !isTeeth(mesh) && !isOral(mesh);
      if (opts.clay !== true && isOral(mesh)) {
        oral.push(mesh);
        followLips(mesh, head);
      } else if (mesh !== head && mesh.geometry.getAttribute('aoBake')) others.push(mesh);
    });
    const eyeOcc = setupEyes(model);
    let aoPatched = false;
    applyShading = () => {
      const f = features();
      const old = head.material as THREE.Material;
      if (f.wrinkle && rigged) wrinkleMap = headWrinkles(head, frame);
      const layered = skinLayered(layers);
      if (layered) drawMasks();
      head.material = makeSkinMaterial(base, f, frame, detail, clay, undefined, layered ? { uniforms: layerU } : undefined);
      skinMaterial = head.material as THREE.Material;
      if (old !== base) old.dispose();
      for (const m of oral) {
        const was = m.material as THREE.Material;
        m.material = makeOralMaterial(m, f);
        was.dispose();
      }
      if (body && body.skin.geometry.getAttribute('skinBake')) {
        const was = body.skin.material as THREE.MeshStandardMaterial;
        const plain = new THREE.MeshStandardMaterial({ color: was.color, roughness: base.roughness, side: base.side });
        body.skin.material = makeSkinMaterial(plain, { ...f, wrinkle: false, trans: false }, frame, detail, clay, undefined, layered ? { uniforms: layerU, body: true } : undefined);
        (body.skin.material as THREE.MeshStandardMaterial).vertexColors = was.vertexColors;
        was.dispose();
      }
      for (const hand of Object.values(body?.hands ?? {})) {
        if (!hand.geometry.getAttribute('skinBake')) continue;
        const was = hand.material as THREE.MeshStandardMaterial;
        const plain = new THREE.MeshStandardMaterial({ color: was.color, roughness: base.roughness, side: base.side });
        hand.material = makeSkinMaterial(plain, { ...f, wrinkle: false, trans: false }, frame, detail, clay, undefined, layered ? { uniforms: layerU, body: true } : undefined);
        (hand.material as THREE.MeshStandardMaterial).vertexColors = true;
        was.dispose();
      }
      showHands();
      showBodyDetail();
      if (f.ao && !aoPatched) {
        aoPatched = true;
        const done = new Set<THREE.Material>();
        for (const m of others) {
          const mat = m.material as THREE.Material;
          if (done.has(mat)) continue;
          done.add(mat);
          patchAo(mat, isTeeth(m) ? 0.8 : 0.4);
        }
      }
      eyeOcc?.set(f);
      if (opts.clay !== true) hair?.setSoft(f.hairsoft);
      hair?.setBeard(opts.clay === true ? 'off' : tier);
      lighting.setShadows(f.shadow, SHADOW_MAP[tier]);
      model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.needsUpdate = true;
      });
    };
    applyShading();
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
    const skinned = root.getObjectByName('head') as THREE.SkinnedMesh | undefined;
    if (skinned?.isSkinnedMesh) skinned.bind(skinned.skeleton, skinned.matrixWorld.clone());
    const headMesh = root.getObjectByName('head') ?? root;
    // Keep the portrait framing unchanged, but derive the pivot from actual vertices. Cached geometry bounds
    // include all morph-target extremes and can put the neck far below and behind the real head.
    const box = new THREE.Box3().setFromObject(headMesh);
    const { neck } = measureNeck(headMesh);
    // neck pivot: low and slightly behind the centre of the head
    holder.position.copy(neck).negate();
    pivot.position.copy(neck);
    pivotRest.copy(neck);
    scene.updateMatrixWorld(true);
    headBox = box;
    lighting.fitShadow(new THREE.Box3().setFromObject(root, true)); // at rest, without the reach of the shape keys
    if (eyes.length === 2) {
      eyeMid.copy(eyes[0]!.node.getWorldPosition(new THREE.Vector3())).add(eyes[1]!.node.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5);
    } else {
      const centre = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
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
    const ipd = eyes.length === 2 ? eyes[0]!.node.getWorldPosition(new THREE.Vector3()).distanceTo(eyes[1]!.node.getWorldPosition(new THREE.Vector3())) * eyesTo60(holder.getObjectByName('head')) : size.x * 0.4;
    const wide = framing !== 'bust' && !!opts.body ? framing : null;
    const mm = ipd / 60;
    let bottom = eyeMid.y - ipd * 1.8;
    let top = eyeMid.y + ipd * 1.05;
    let visibleH = top - bottom;
    let visibleW = ipd * 2.05; // portrait: cheek to cheek, edge to edge
    if (wide === 'life') {
      // as large as he is: the screen's height in face mm (the head is built 0.9 of life), the floor at its lower edge where
      // all of him fits, else the top of his head at its upper one
      visibleH = screenHeight * 9 * mm;
      bottom = Math.max(eyeMid.y + setFloor() * mm, eyeMid.y + 180 * mm - visibleH);
      visibleW = 0;
      top = bottom + visibleH;
    } else if (wide) {
      // the bottom stays put, so a tall screen gets headroom and never shows where the body ends
      const box = WIDE[wide], ahead = Math.max(0, ...(posed?.feet ?? []).map((f) => f.fwd ?? 0));
      // (seated or leaning back, his feet are nearer the lens than he is: more floor under them)
      bottom = eyeMid.y + (box.bottom + (wide === 'full' ? setFloor() - (ahead > 0.25 ? 110 + 650 * Math.max(ahead - 0.55, 0) : 0) - (posed?.lift ? 130 : 0) : 0)) * mm;
      visibleW = box.width * mm;
      visibleH = Math.max(eyeMid.y + box.top * mm - bottom, visibleW / camera.aspect);
      top = bottom + visibleH;
    }
    // three.js adds up the reach of all morph targets in a mesh's box, so more or longer keys would push the camera back:
    // heads with the face keys get the distances b5 has
    // (in the wider framings, what has to fit is at the chest, hands and legs, about level with the eyes)
    const front = wide ? eyeMid.z : rigged ? eyeMid.z + 2.686 * ipd : headBox.max.z;
    const depth = wide ? eyeMid.z - 1.5 * ipd : rigged ? eyeMid.z - 1.904 * ipd : centre.z;
    const dist = Math.max(visibleH / 2 / tanV, visibleW / 2 / tanH) * orbitZoom;
    const lookY = (top + bottom) / 2;
    // the lens sits at eye height (eye contact) and tilts slightly down to the frame centre
    framed.set(centre.x, eyeMid.y, front + dist);
    rest.set(centre.x, eyeMid.y, front + dist / orbitZoom);
    aim.set(centre.x, lookY, depth);
    camera.position.copy(framed);
    camera.lookAt(aim);
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(onResize);
  ro.observe(container);
  window.addEventListener('resize', onResize);

  /**
   * Drives the mouth: morph weights (0..1) for this head's rig (src/lipsync.ts). Missing names count as 0.
   * `smoothMs`: anti-jitter time constant.
   */
  function setVisemes(weights: VisemeWeights, smoothMs?: number, flowing = false) {
    driver.setTarget(weights, smoothMs, flowing);
  }
  let prosody: Prosody = NO_PROSODY;
  // last applied mouth weights (debug view)
  const mouthApplied: VisemeWeights = {};

  const lastApplied = new Set<string>();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const lean = new THREE.Quaternion(), tmpHip = new THREE.Vector3(), tmpMove = new THREE.Vector3();
  const mirror = new Mirror();
  function apply(dt: number) {
    // how open the mouth is (0..1): drives speech brows/nods and the placeholder
    const speech = driver.step(dt);
    const mouthCurrent = driver.current;
    // emphasis plays with whatever is being heard, a filler included
    // drunk mode eases in and out; reduced motion keeps the lids and drops the sway
    drunk += (drunkWanted - drunk) * (1 - Math.exp(-dt / 0.8));
    life.droop = drunk;
    life.tone = director.tone;
    const sw = drunkSway((drunkTime += dt), director.player.reducedMotion ? 0 : drunk);
    const lf = life.update(dt, gaze, prosody);
    const gp = gaze.update(dt, eyeMid, frameTime());
    director.hasSmirk = !!morphs?.has('mouthSmirkRight');
    const ex = director.update(dt, state, life.phase);
    if (director.player.current !== shown) {
      shown = director.player.current;
      if (shown && Math.random() < 0.5) life.blink();
    }

    const all: Record<string, number> = restrain({ ...lf.morphs }, director.tone);
    for (const [k, v] of Object.entries(gp.morphs)) all[k] = (all[k] ?? 0) + v;
    // mirror mode layers like an expression (lip-sync wins over the mouth); blinks add to his own, never stack
    const mi = mirror.update(dt, state === 'speaking', director.player.reducedMotion);
    const face = { ...ex.morphs };
    for (const [k, v] of Object.entries(mi.morphs)) if (!k.startsWith('eyeBlink')) face[k] = Math.max(face[k] ?? 0, v);
    restrain(face, director.tone);
    for (const [k, v] of Object.entries(softFace(director.tone))) face[k] = Math.max(face[k] ?? 0, v);
    const smile = smileOf(all, face);
    const mouthW = driver.combine(all, face);
    for (const k of ['eyeBlinkLeft', 'eyeBlinkRight']) if (mi.morphs[k]) all[k] = Math.max(all[k] ?? 0, mi.morphs[k]);
    if (pose) {
      for (const k of Object.keys(all)) delete all[k];
      Object.assign(all, pose);
    }
    faceRig(all, pose ? smileOf(all) : smile, rigged);
    if (skinMaterial && rigged) setWrinkles(skinMaterial, all);
    for (const k of Object.keys(mouthApplied)) delete mouthApplied[k];
    for (const [k, v] of Object.entries(mouthW)) if (v > 0.002) mouthApplied[k] = v;

    pivot.rotation.set(-(gp.headPitch + lf.headPitch + ex.pitch + sw.pitch) + mi.pitch + orbitPitch, gp.headYaw + lf.headYaw + ex.yaw + sw.yaw + mi.yaw + orbitYaw, lf.headRoll + ex.roll + sw.roll + mi.roll, 'YXZ');
    if (pose) pivot.rotation.set(orbitPitch + poseNod, orbitYaw + poseTurn, 0, 'YXZ');
    pivot.position.x = -holder.position.x + (pose ? 0 : sw.x); // (his weight's shift is added below)
    pivot.position.y = -holder.position.y + (pose ? 0 : lf.headY);
    pivot.position.z = -holder.position.z + (pose ? 0 : lf.headZ);
    if (body) {
      legs?.reset();
      const still = !!pose || director.player.reducedMotion;
      const wide = framing !== 'bust';
      // (the head alone: the trunk turns and leans as the pose says, and moves only where it shows)
      const tr = posed && !pose ? poseLife.update(dt, posed, still || !wide, state === 'hearing', state === 'speaking') : UPRIGHT;
      pivot.rotation.x += tr.nod + tr.bow;
      pivot.rotation.z += tr.tip;
      // a bow turns about his hips, the lean about his neck
      const hip = tmpHip.set(0, -650 * unitNow, 0);
      const bowed = tmpMove.copy(hip).negate().applyAxisAngle(AXIS_X, tr.bow).add(hip);
      lean.setFromEuler(e.set(orbitPitch + tr.pitch + tr.bow, 0, tr.roll, 'YXZ'));
      const yaw = q.setFromAxisAngle(AXIS_Y, orbitYaw + tr.turn);
      const move = bowed.applyQuaternion(yaw);
      placeBody(body, pivotRest, yaw.clone().multiply(lean), move);
      if (orbitYaw !== propsYaw) (propsYaw = orbitYaw), placeProps();
      const flow: Carriage | null = layer && !pose ? layer.update(dt, { speaking: state === 'speaking', still, size: wide ? 1 : 0.5 }) : null;
      const read = (s: 'L' | 'R') => ({ ...arms!.read(s, flow!.arms[s]), ...flow!.arms[s].shape });
      const hands = wide && arms ? gestures.update(dt, { state, speech: pose ? null : heard, reduced: still, clip: flow ? [read('L'), read('R')] : undefined }) : null;
      let shift = STILL;
      if (legs) {
        // his weight: the hips carry the whole of him, the knees give, the feet stay but for a step now and then
        const lively = state === 'speaking';
        if (posed?.feet && !pose) {
          shift = withHips(planted(posed.feet), posed.hips);
          if (!still) shift = dangling(shift, (dangled += dt));
          const size = posed.shift ?? (posed.seated ? 0 : 0.6);
          if (!still && size) shift = stance.lean(dt, shift, size, lively);
        } else {
          if (!still) shift = stance.update(dt, false, lively);
          // the feet as the clip has them, his own small steps from there
          const base = layer && posed && !pose ? planted(layer.feet) : null;
          if (base) shift = withHips({ ...shift, feet: shift.feet.map((f, i) => ({ ...f, x: f.x + base.feet[i]!.x + under.x, z: f.z + base.feet[i]!.z + under.z, yaw: f.yaw + base.feet[i]!.yaw })) as typeof shift.feet }, posed!.hips);
        }
        if (posed && !pose) shift = { ...shift, x: shift.x + under.x, y: shift.y + under.y, z: shift.z + under.z };
        if (flow) {
          shift = { ...shift, x: shift.x + flow.hips.x, y: shift.y + flow.hips.y, z: shift.z + flow.hips.z, pelvis: tilted.copy(shift.pelvis ?? tilted.identity()).multiply(flow.pelvis) };
          // standing, the pelvis goes some of the way with what the chest does
          if (!posed!.seated) shift.yaw += HIPS_GO * (went.yaw - THREE.MathUtils.degToRad(posed!.spine?.turn ?? 0));
        }
        const bounce = tr.bounce ? { ...shift, y: shift.y + tr.bounce, feet: shift.feet.map((f) => ({ ...f, heel: f.heel + tr.bounce * 12 })) as typeof shift.feet } : shift;
        legs.group.matrix.copy(body.group.matrix);
        legs.group.matrixWorldNeedsUpdate = true;
        const inYaw = move.clone().applyQuaternion(yaw.clone().invert());
        legs.pose(bounce, { lean, about: pivotRest, move: inYaw, raise: (floorMm - soles) * unitNow });
      }
      // the chest over the hips; in the close-up, where it carries the face, half as much
      let trunk: TrunkPose = STRAIGHT;
      if (torso && !pose)
        trunk = trunkLife.update(dt, { hips: shift, base: posed?.spine, turned: tr.turn, clip: flow ? e.setFromQuaternion(flow.spine[2], 'YXZ').y : 0, head: gp.headYaw - tr.turn, hands: hands ?? undefined, size: (posed?.life ?? 1) * (wide ? 1 : 0.5), speaking: state === 'speaking', waiting, still });
      went = trunk;
      if (torso) {
        turnOf.setFromAxisAngle(AXIS_Y, shift.yaw).multiply(q.setFromAxisAngle(AXIS_Z, shift.roll)).multiply(q.setFromAxisAngle(AXIS_X, THREE.MathUtils.degToRad(posed?.hips?.pitch ?? 0)));
        if (!legs) torso.setHips(!posed || pose ? tmpHip.set(0, 0, 0) : tmpHip.set(under.x + (flow?.hips.x ?? 0), under.y + (flow?.hips.y ?? 0), under.z + (flow?.hips.z ?? 0)), flow ? turnOf.clone().multiply(flow.pelvis) : turnOf);
        torso.pose(trunk, flow ?? undefined, turnOf);
      }
      if (wide) pivot.rotation.z += HEAD_TIPS * trunk.roll;
      body.group.updateMatrixWorld(true);
      legs?.group.updateMatrixWorld(true);
      poseNeck(body, pivot, pivotRest);
      const clavicles = flow ? ([flow.arms.L.clavicle, flow.arms.R.clavicle] as [THREE.Quaternion, THREE.Quaternion]) : undefined;
      if (arms && !hands) arms.shoulders(trunk.lift, trunk.fwd, clavicles);
      if (arms && hands) {
        const [atL, atR] = rubbed([hands.left.at, hands.right.at], tr.rub);
        const [chest, hips] = body.skeleton.bones.reduce<[THREE.Matrix4, THREE.Matrix4]>((m, b) => (b.name === bone('chest') ? [sinceRest(b, body!.chestBack), m[1]] : b.name === bone('hips') ? [m[0], sinceRest(b, hipsBack)] : m), [new THREE.Matrix4(), new THREE.Matrix4()]);
        // a hand with something in it keeps hold of it, whatever the arm is doing
        const holding = (h: typeof hands.left, side: 'L' | 'R') => {
          const g = inHand.find((x) => x.side === side)?.thing.grip;
          return g ? { ...h, ...g } : h;
        };
        arms.apply({ ...anchored({ left: holding({ ...hands.left, at: atL }, 'L'), right: holding({ ...hands.right, at: atR }, 'R'), shrug: hands.shrug }, chest, hips), lift: trunk.lift, fwd: trunk.fwd, clavicles }, still ? undefined : dt);
      }
      if (cloths.length) {
        const w = clothWind(director.player.reducedMotion), on = seatNow(), t0 = performance.now();
        span('cloth', () => {
          for (const c of cloths) {
            if (c instanceof Cloth) c.seat = on;
            c.step(dt, w);
          }
        });
        guardCloth(performance.now() - t0);
      }
      if (bodyFade < 1) {
        bodyFade = Math.min(1, bodyFade + dt / 0.6);
        fadeIn(bodyFade);
      }
    }
    // what a hat or a wig covers, followed with the head
    if (headHair) {
      headBone.updateWorldMatrix(true, false);
      // what the chest (the neck bone's parent) has moved, as the head's hair sees it; the shirt's matrix is the head's at rest
      const chest = body?.neck.parent as THREE.Bone | undefined;
      const headMesh = chest ? model.getObjectByName('head') : undefined;
      if (body && chest && headMesh)
        hairChest.value.copy(headMesh.matrixWorld).invert().multiply(chest.matrixWorld).multiply(body.skeleton.boneInverses[body.skeleton.bones.indexOf(chest)]!).multiply(body.shirt.matrix);
      else hairChest.value.identity();
      camera.updateMatrixWorld();
      setClip(headHair.uniforms as ClipUniforms, clip, view.multiplyMatrices(camera.matrixWorldInverse, headBone.matrixWorld), eyeMid, unitNow);
    }
    for (const { node, base } of eyes) {
      node.quaternion.copy(base).premultiply(q.setFromEuler(pose ? e.set(0, 0, 0) : e.set(-gp.eyePitch - mi.pitch, gp.eyeYaw - mi.yaw, 0, 'YXZ')));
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
      mouth.scale.x = 1 - (mouthCurrent.mouthPucker ?? 0) * 0.4 - (mouthCurrent.mouthFunnel ?? 0) * 0.3 + (mouthCurrent.mouthStretchLeft ?? 0) * 0.2;
      const blink = all.eyeBlinkLeft ?? 0;
      pEyeL.scale.y = pEyeR.scale.y = 1 - blink * 0.9;
    }
  }

  const within = (ms: number, work: Promise<unknown>) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise((resolve) => (timer = setTimeout(resolve, ms)));
    return Promise.race([work, slow]).catch((err) => console.info('warm-up:', err)).finally(() => clearTimeout(timer));
  };

  // Shaders are built when a material is first drawn, which would hold up the page: they are made ready a few at a time, and
  // the picture stays as it is meanwhile
  let warming = 0;
  async function build(ms: number) {
    warming++;
    await within(ms, renderer.compileAsync(scene, camera));
    warming--;
  }
  const warm = async () => void (gpu && (await build(8000)));

  /** The same for one thing not drawn yet, while the page draws on without it. */
  async function buildHidden(o: THREE.Object3D) {
    await null; // asked for in the middle of a frame, which has to end first
    o.visible = true; // what is hidden is passed over, and the list is made before this returns
    const made = renderer.compileAsync(o, camera, scene);
    o.visible = false;
    return within(5000, made);
  }

  /**
   * Once all of what is in the scene now has been drawn: its shaders built, a frame of it sent, and the graphics chip done
   * with that frame. Until then the canvas may still hold the picture from before, on a phone for a second or more.
   */
  async function onScreen() {
    await Promise.all([build(5000), within(2000, weavesReady())]);
    if (document.hidden) return;
    await within(3000, new Promise<void>((resolve) => onceDrawn.push(resolve)).then(() => (gpu ? gpu.finished() : glFinished(renderer.getContext()))));
    await painted();
  }
  let onceDrawn: Array<() => void> = [];

  let frameHook: ((dt: number) => void) | null = null;
  // the style stack (src/style-control.ts): drawn over the finished picture, and holds the tier while it steps itself down
  let afterDraw: ((dt: number) => void) | null = null;
  let tierHeld = () => false;
  let drawn = { calls: 0, triangles: 0 };
  let last = performance.now();
  let fps = 60;
  const pacer = new Pacer();
  pacer.steady = opts.pacing !== false;
  /** frames a second without the pacer's waiting: what the guards go by */
  const freeFps = () => (pacer.free ? 1000 / pacer.free : fps);
  let shownAt = last / 1000;
  let onPicture: ((p: Picture) => void) | null = null;
  let wasBusy = false;
  const busy = () => warming > 0 || curtain.dark || bodyState === 'loading' || changes > 0 || !!headHair?.changing();
  renderer.setAnimationLoop((time?: number) => {
    const began = performance.now(), now = time ?? began;
    if (!pacer.call(now, busy())) return;
    const gap = now - last;
    const dt = Math.min(0.1, Math.max(0, pacer.clock - shownAt));
    shownAt = pacer.clock;
    showTime(pacer.clock);
    last = now;
    if (gap > 0) fps += (1000 / gap - fps) * 0.05;
    if (wasBusy !== (wasBusy = busy()) && !wasBusy) pacer.changed();
    const spans: Spans | null = onPicture ? {} : null;
    collect(spans);
    const sent = picture(now, gap, dt);
    collect(null);
    if (sent && gpu) pacer.sent(began, gpu.finished());
    if (spans) onPicture?.({ at: now, gap, drawn: sent, late: began - now, ms: performance.now() - began, spans });
  });
  /** one picture; false when none was drawn */
  function picture(now: number, gap: number, dt: number): boolean {
    stepOrbit(dt);
    if (autoTier && morphs && !capped && !tierHeld()) watchFps(now, pacer.free ?? gap);
    else guard.reset();
    if (frameHook) span('page', () => frameHook!(dt));
    stepSway(dt, frameTime());
    span('pose', () => apply(dt));
    if (props.visible) {
      holdThings();
      for (const t of things) t.update?.(frameTime(), renderer.domElement.height, director.player.reducedMotion);
    }
    if (warming || curtain.dark) return false;
    // (here only: a canvas is blank from a new size until it is drawn)
    const ratio = renderer.getPixelRatio(), next = nextRatio(now, ratio, tierRatio, headHair?.longShare() ?? 0);
    if (next !== ratio) renderer.setPixelRatio(next);
    span('room', renderHook);
    span('draw', () => renderer.render(scene, camera));
    const info = renderer.info.render as { calls: number; drawCalls?: number };
    drawn = { calls: info.drawCalls ?? info.calls, triangles: renderer.info.render.triangles };
    if (afterDraw) span('style', () => afterDraw!(dt));
    const waiting = onceDrawn;
    onceDrawn = [];
    for (const fn of waiting) fn();
    return true;
  }

  /** Where the face, eyes and mouth are in the picture, for the styles to go lightly there. */
  function styleMask(): StyleMask {
    const at = new THREE.Vector3(), mid = new THREE.Vector3(), axis = new THREE.Vector3(0, -1, 0).applyQuaternion(pivot.quaternion);
    const found = eyes.map(({ node }) => node.getWorldPosition(new THREE.Vector3()));
    if (found.length === 2) mid.addVectors(found[0]!, found[1]!).multiplyScalar(0.5);
    else mid.copy(eyeMid);
    const ipd = found.length === 2 ? found[0]!.distanceTo(found[1]!) : 0.063 * unitNow * 1000;
    const d = Math.max(0.01, camera.position.distanceTo(mid));
    // the interpupillary distance as a share of the picture's height
    const r = ipd / (2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const place = (p: THREE.Vector3, rx: number, ry: number): [number, number, number, number] => {
      at.copy(p).project(camera);
      return [(at.x + 1) / 2, (at.y + 1) / 2, rx * r, ry * r];
    };
    const down = (k: number) => axis.clone().multiplyScalar(k * ipd).add(mid);
    return {
      // gone once he is turned well away, where an ellipse means nothing
      weight: THREE.MathUtils.clamp((Math.cos(orbitYaw) - 0.25) * 2, 0, 1),
      face: place(down(0.5), 1.35, 1.9),
      eyeL: place(found[0] ?? mid, 0.34, 0.24),
      eyeR: place(found[1] ?? mid, 0.34, 0.24),
      mouth: place(down(1.15), 0.62, 0.4),
    };
  }

  // auto quality: a settled picture that stays under 45 fps (src/tier-guard.ts) steps the tier down. A lower tier that is
  // no faster means the frame rate is capped (a 30 fps power saver), not the GPU: back to the first tier, for good
  // (only the same hair compares: long hair on the low tier can be as slow as short hair was before)
  let before: { tier: Tier; fps: number; long: boolean } | null = null;
  let capped = false;
  // the tier before long hair made it step down: it comes back once the hair is short
  let beforeHair: Tier | null = null;
  let hadLong = false;
  const fullRatio = renderer.getPixelRatio();
  let tierRatio = fullRatio;
  const nextRatio = ratioStepper(mobile);
  const guard = tierGuard();
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    const at = performance.now();
    if (document.hidden) hiddenAt = at;
    else tierLog.add(at, `back after ${((at - hiddenAt) / 1000).toFixed(0)} s hidden`);
  });
  function setTier(next: Tier, why: string, w?: Window) {
    const was = tier;
    tier = next;
    tierRatio = tier === 'low' ? Math.min(fullRatio, 1.25) : fullRatio;
    tierLog.add(performance.now(), `${was} -> ${tier}: ${why}${w ? `, ${gapsText(w)}` : ''}; ${headHair?.longShare() ? 'long' : 'short'} hair, ${framing}, ${state}`);
    console.info(`quality tier ${was} -> ${tier}: ${why}`);
    applyShading();
    void warm(); // the new shaders are built without holding up the page
    guard.reset();
    pacer.reset();
  }
  /** what the guard saw last */
  function guardSays() {
    const w = guard.last();
    return `guard${capped ? ' off (capped)' : tierHeld() ? ' waiting for the style' : ''}: ${w ? `${w.fps.toFixed(0)} fps, ${gapsText(w)}` : 'nothing judged yet'}`;
  }
  function watchFps(now: number, gap: number) {
    const long = !!headHair?.longShare(), changing = !!headHair?.changing();
    if (long !== hadLong && !changing) {
      hadLong = long;
      tierLog.add(now, long ? 'long hair on' : 'long hair gone');
      if (!long && beforeHair) {
        const back = beforeHair;
        beforeHair = null;
        if (before?.tier === back) before = null;
        return setTier(back, 'the hair is short again');
      }
    }
    const i = TIERS.indexOf(tier);
    const slow = guard.frame(now, gap, busy(), long && TIERS[i + 1] === 'low' ? LEAST_FPS_LONG_HAIR : LEAST_FPS);
    if (!slow || document.hidden) return;
    const fps = slow.fps.toFixed(0);
    if (before && before.long === long && tier === 'low' && slow.fps <= before.fps * 1.15) {
      capped = true;
      beforeHair = null;
      return setTier(before.tier, `still ${fps} fps, so the frame rate is capped`, slow);
    }
    if (i >= TIERS.length - 1) return;
    before ??= { tier, fps: slow.fps, long };
    if (long) beforeHair ??= tier;
    setTier(TIERS[i + 1]!, `${fps} fps`, slow);
  }

  /** A world point on the viewer's plane for a screen position (-1..1, y up): where the visitor's pointer is. */
  function screenToWorld(ndcX: number, ndcY: number): Vec3 {
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const d = camera.position.z - eyeMid.z;
    return { x: camera.position.x + ndcX * d * tanV * camera.aspect, y: camera.position.y + ndcY * d * tanV, z: camera.position.z };
  }

  /** What he wears (src/wardrobe.ts); loads a body first if a garment needs one. */
  function setWear(w: Wear) {
    if (Object.entries(w).every(([k, v]) => wanted[k as keyof Wear] === v)) return;
    wanted = { ...w };
    if (!morphs) return; // loadHead dresses him
    else void dressUp();
  }

  /** How much of each overlay (src/layers.ts). */
  function setLayers(l: Layers) {
    layersDue = changing() ? { ...l } : null;
    if (!layersDue) applyLayers(l);
  }

  function applyLayers(l: Layers) {
    layersDue = null;
    const was = layers;
    layers = { ...l };
    setSkinLayers(layerU, l);
    setGrease(l.greasyhair);
    setHairPaint(l.facepaint);
    beardPaint.hairBeardPaint.value = l.paintbeard * l.facepaint;
    clothGrime.value = l.clothesgrime;
    // the skin shader carries the overlays only when one is on
    if (skinLayered(was) !== skinLayered(l)) applyShading();
    if (was.rednose !== l.rednose) wearNose();
  }

  return {
    canvas: renderer.domElement,
    ready,
    /** what the style stack (src/style-control.ts) needs */
    styleHost(): StyleHost {
      return {
        renderer,
        tier: () => tier,
        fps: freeFps,
        slowed: () => (pacer.free ? pacer.free / 1000 : null),
        reducedMotion: () => director.player.reducedMotion,
        mask: styleMask,
        onDrawn: (fn) => void (afterDraw = fn),
        holdTier: (fn) => void (tierHeld = fn),
      };
    },
    setWear,
    curtain,
    /** once the clothes last asked for are on him and on screen */
    dressed: () => dressing,
    /** fetches what he would wear, ahead of a change of room */
    preloadWear: (w: Wear) => fetchWear(w, !!body, framing !== 'bust'),
    /** the cloth on him now (scripts/check-cloth.ts) */
    cloths: () => cloths,
    /** View > Cloth (src/cloth.ts) */
    setCloth(on: boolean) {
      if (on === clothOn) return;
      clothOn = on;
      clothSlow = false;
      hangLoose();
    },
    setLayers,
    setVisemes,
    /** which lip-sync keys the head shown has */
    rig: (): Rig => rigOf((k) => !!morphs?.has(k)),
    /** brow and nod emphasis for this frame (src/prosody.ts) */
    setProsody(p: Prosody) {
      prosody = p;
    },
    /** the reply being heard, for the hands (src/player.ts speech()) */
    setSpeech(s: GestureInput['speech']) {
      heard = s;
    },
    /** the reply's text and turns, and the gesture forced for reviews */
    gestures,
    /** the props' named contacts and where his arms' joints are, both in metres on the pose's floor (for posing and checks) */
    contacts() {
      const joints: Record<string, number[]> = {};
      for (const name of ['upperarm', 'forearm', 'hand', 'middle1', 'thigh', 'shin', 'foot', 'toe'])
        for (const side of ['L', 'R']) {
          const b = body?.skeleton.bones.find((x) => x.name === bone(name + side));
          if (b) joints[name + side] = props.worldToLocal(b.getWorldPosition(new THREE.Vector3())).toArray();
        }
      // and the lowest point of each hand's fingers (bones: the flesh is some 9 mm further)
      for (const side of ['L', 'R'] as const) {
        const low = handJoints(side)?.fingers.flat().reduce((a, b) => (b.y < a.y ? b : a));
        if (low) joints[`lowest${side}`] = low.toArray();
      }
      return { contacts: contactsOf(things, props), joints };
    },
    setAnimation,
    /** how the scene has him stand or sit (src/pose.ts); null: as modelled */
    setStance(next: PoseDef | null) {
      if (next === posed) return;
      posed = next;
      layClip();
      standOn();
      if (body) bodyFade = 0;
      buildProps();
      styleHands();
      layHems();
      refitShadows();
      onResize();
    },
    /** a bow, where the pose takes one */
    bow() {
      if (posed?.bow && !director.player.reducedMotion) poseLife.bow();
    },
    /** the screen's height in cm, for the life-size framing */
    setScreenHeight(cm: number) {
      screenHeight = cm;
      onResize();
    },
    /** View > Framing */
    setFraming(f: Framing) {
      if (f === framing) return;
      framing = f;
      placeProps();
      layHems();
      // out of the frame the arms hang as modelled
      if (f === 'bust') body?.skeleton.bones.forEach((b) => /Shoulder|Arm|Hand/.test(b.name) && b.quaternion.identity());
      // trousers and shoes come and go with the framing
      if ((f === 'bust') === !!legs) void dressUp();
      refitShadows();
      onResize();
    },
    setState(s: ConvState) {
      if (s === 'speaking' && state !== s && director.longReply && !director.player.reducedMotion) {
        life.setState(s);
        life.glance();
      }
      state = s;
      life.setState(s);
    },
    /** debug: exactly these weights (correctives included), no idle life, gaze or speech; null = back to normal. `yaw` turns the view, `turn` and `nod` (degrees, + = his left, down) only the head */
    setPose(w: Record<string, number> | null, view?: { yaw?: number; zoom?: number; turn?: number; nod?: number }) {
      pose = w;
      poseTurn = THREE.MathUtils.degToRad(view?.turn ?? 0);
      poseNod = THREE.MathUtils.degToRad(view?.nod ?? 0);
      if (!view) return;
      orbitYaw = THREE.MathUtils.degToRad(view.yaw ?? 0);
      orbitZoom = view.zoom ?? 1;
      onResize();
    },
    /** mirror mode (src/camera/mirror.ts) */
    mirror,
    /** when the face shows which expression (src/expressions.ts) */
    expressions: director,
    /** drunk mode: sway and heavy lids (src/sway.ts) */
    setDrunk: (on: boolean) => void (drunkWanted = on ? 1 : 0),
    /** attract mode: nobody there (the waiting idle) */
    setWaiting(on: boolean) {
      waiting = on;
      life.setWaiting(on);
    },
    /** attract mode: the greeting / nudge face */
    greet: (kind: 'greet' | 'nudge' = 'greet') => {
      director.register.reset();
      life.greet(kind);
    },
    /** Looks at a world-space point (metres, the head's space: +z toward the viewer); null = the viewer. */
    lookAt(target: Vec3 | null) {
      gaze.lookAt(target ?? { x: camera.position.x, y: camera.position.y, z: camera.position.z });
    },
    screenToWorld,
    /** what the camera-lit environment (src/camera/env-light.ts) needs; null for v1 shading */
    envHost() {
      return version === 'v1' ? null : { renderer, scene, studio, baseEnv: lighting.baseEnv, key: lighting.key, fill: lighting.fill, gpu: gpu?.cameraEnv };
    },
    /** the Face pulls panel (src/scenedebug/): the shown head's keys as pulls, made on first use (null: no head) */
    facePulls: {
      store: pullStore,
      name: () => modelOf(headUrlNow),
      current: () => (morphs ? (pulls ??= HeadPulls.of(model)) : null),
      /** shows what the store has for this head */
      refresh: () => pulls?.set(pullStore.get(modelOf(headUrlNow)), true),
      onHead(fn: () => void) {
        headChanged = fn;
      },
    },
    /** the scene debug editor's handles (src/scenedebug/, debug only) */
    sceneDebugHost() {
      return {
        renderer, gpu, scene, camera, lighting, version, studio, headBox: () => headBox, shadowBounds,
        setRoomShown: (on: boolean) => void (roomShown = on),
        eyePoint: () => eyeMid,
        standFloor: () => (legs && floorY !== null && framing !== 'bust' ? floorY - eyeMid.y - (posed?.lift ?? 0) * 1000 * unitNow : null),
        onRender: (fn: () => void) => void (renderHook = fn),
      };
    },
    /** View > Room parallax (off with reduced motion) */
    setParallax(on: boolean) {
      parallax = on;
    },
    /** View > Orbit: drag/zoom/keys on or off (off eases back to the front view) */
    setOrbit,
    /** View > Spin, degrees per second (0 = off) */
    setSpin(degPerSec: number) {
      orbitSpin = THREE.MathUtils.degToRad(degPerSec || 0);
      if (!orbitSpin && easing) orbitYaw = Math.atan2(Math.sin(orbitYaw), Math.cos(orbitYaw));
    },
    /** eases yaw, pitch and zoom back to the front view */
    resetView,
    /** true while an orbit drag is in progress (pointer gaze pauses) */
    dragging: () => !!drag,
    /** orbit state, for tests (?debug=1 exposes the avatar) */
    viewDebug: () => ({ orbit: !!detachOrbit, yaw: orbitYaw, pitch: orbitPitch, zoom: orbitZoom, spin: THREE.MathUtils.radToDeg(orbitSpin), head: headUrlNow }),
    /** View > Head model: loads another head live (rejects if it fails; the current head stays) */
    loadHead,
    /** current quality tier */
    tier: () => tier,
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
    /** world eye centres, their midpoint with the head at rest, and the render camera position, for debug overlays */
    debugEyes(): { eyes: Vec3[]; rest: Vec3; lens: Vec3 } {
      const v = new THREE.Vector3();
      return {
        eyes: eyes.map(({ node }) => {
          node.getWorldPosition(v);
          return { x: v.x, y: v.y, z: v.z };
        }),
        rest: { x: eyeMid.x, y: eyeMid.y, z: eyeMid.z },
        lens: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      };
    },
    /** the thinking sub-phase (heard / thinking / considering), for the debug overlay and tests */
    thinkPhase: () => life.phase,
    /** mouth weights applied last frame (after smoothing and any ARKit fallback), for the ?debug=1 plot */
    mouthDebug: (): VisemeWeights => ({ ...mouthApplied }),
    stats(): AvatarStats {
      return {
        renderer: gpu ? 'webgpu' : 'webgl',
        fps: Math.round(fps),
        pace: { refresh: pacer.refresh, every: pacer.every, clock: pacer.clock, work: pacer.work, held: pacer.held, free: pacer.free },
        tiers: [...tierLog.list(), ...(autoTier ? [guardSays()] : [])],
        drawCalls: drawn.calls,
        triangles: drawn.triangles,
        morphs: morphs?.size ?? 0,
        pixelRatio: renderer.getPixelRatio(),
        head: morphs ? 'glb' : 'placeholder',
        body: bodyState,
        hands: framing !== 'bust' && arms ? gestures.current : 'off',
        wear: worn,
        cloth: clothSlow ? 'off: too slow here' : cloths.length ? `${cloths.reduce((s, c) => s + c.points, 0)} points ${(clothMs / Math.max(clothFrames, 1)).toFixed(1)} ms` : 'off',
        shading: version === 'v1' ? 'v1' : `v2 ${tier}${autoTier ? ' (auto)' : ''} ${Object.entries(features()).filter(([, v]) => !v).map(([k]) => '-' + k).join(' ')}`,
        camera: camera.position.toArray().map((v) => +v.toFixed(3)).join(',') + ' fov ' + camera.fov + ' aspect ' + camera.aspect.toFixed(2),
      };
    },
    /** a line for the history in ?perf=1 */
    note: (what: string) => tierLog.add(performance.now(), what),
    /** hears of each picture, its parts timed (src/perf-overlay.ts); null: no more */
    onPicture(fn: ((p: Picture) => void) | null) {
      onPicture = fn;
    },
    /** called once per frame before rendering (the app samples the audio clock here) */
    onFrame(fn: (dt: number) => void) {
      frameHook = fn;
    },
  };
}

/** once the graphics chip has done what it was given; asking outright (gl.finish) would hold up the page */
async function glFinished(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const sync = 'fenceSync' in gl ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
  if (!sync) return;
  const { clientWaitSync, SYNC_FLUSH_COMMANDS_BIT, TIMEOUT_EXPIRED } = gl as WebGL2RenderingContext;
  while (clientWaitSync.call(gl, sync, SYNC_FLUSH_COMMANDS_BIT, 0) === TIMEOUT_EXPIRED) await new Promise((r) => setTimeout(r, 4));
  (gl as WebGL2RenderingContext).deleteSync(sync);
}

const modelOf = (url: string) => url.replace(/^.*\/|\.glb$/g, '');

export type Avatar = ReturnType<typeof createAvatar>;
