import * as THREE from 'three';
import { makeBeardShells, SHELLS_BY_TIER } from './beard';
import { makeBrows } from './brows';
import { clipUniforms, HAIR_CLIP, HAIR_CLIP_PARS } from './hairclip';
import { atOnce, Job, Morph, type Steps } from './morph';
import { beardAt, CARD_BUILT, CARD_MAX, greyAt, greyHair, HAIR_LOOK, NO_EDGE, unroll, type HairLook, hairLengthAt, longestHair } from './hairlook';
import { LONG_BY_TIER, longHairSteps, makeLongHair, type LongHairDrawing, type LongTier } from './longhair';
import { eyeMid, makeStrands, STRANDS_BY_TIER } from './strands';
import { WIND_GLSL, windDirWorld, windTime } from './wind';

/*
 * Hair shading and secondary motion for the strand-card hair in head GLBs (head-owyn-a4+, tools/blender/head_a4_*.py).
 *
 * Contract with the atlas (head_a4_hairtex.py): 16 columns x 4 rows of 128 x 512 px tiles; along the card is
 * 1 - fract(4 uv.y) (0 at the root, 1 at the tip). The column (uv.x) gives the region: < 10/16 scalp (sways: base
 * < 5/16, mid < 8/16, flyaways), < 14/16 beard (nearly stiff), >= 14/16 brows/lashes (only follow the face keys).
 *
 * Shading (onBeforeCompile on the glTF MeshStandardMaterial, so morph targets, vertex colours and lights stay
 * three's): Marschner-style R / TT / TRT lobes (Karis 2016's fit) plus a wrapped multiple-scattering diffuse along
 * a strand tangent mostly from a smooth flow field over neighbouring cards (addFlow; per-card tangents made each
 * card glint on its own) with lobes widened for card geometry, per-strand shift/roughness jitter from the texel's luminance,
 * fibre colour from per-region melanin (HAIR_MELANIN) on heads with neutral vertex colours (a8+), root occlusion,
 * and mip-aware sharpened alpha-to-coverage (strands stay
 * visible in lower mips; no sorting, depth is written). setSoft(true) (v2 high/mid) adds an alpha-blended edge pass
 * for the fringe below a raised core cutoff (scalp only: beard and moustache keep the GLB's cutoff) and the lashes
 * (tapered, lighter toward the tips); brows fade in at the root.
 *
 * Motion: a few damped springs at reference points around the hair (crown, front, sides, back, chin). Each spring's
 * tip lags its point on the moving head; the lag, in world metres and clamped, bends the cards in the vertex shader
 * (weighted by distance to each point, region and (along the card)^2; never into the scalp). Positions, falloff and
 * clamp are all world metres, however the mesh is quantised or the head turned (owyn-9ah.77). Semi-implicit fixed-step
 * integration: stable, no explosions; resets after a stall. Off with prefers-reduced-motion.
 * Wind (setWind, src/wind.ts) adds a stateless gust field in the same vertex shader, weighted per card (addWindWeights).
 */

const N_SPRINGS = 6;
const FREQ = 3.2; // Hz, short hair
const ZETA = 0.38;
const GAIN = 0.3; // of the physical lag: idle life barely moves it, a nod or a quick turn of the head 1-2 mm (short hair)
const MAX_LAG = 0.005; // m
const SPREAD = 0.06; // m, how far each spring's point reaches

/**
 * The springs in the vertex shader: `f` is the vertex's frame (src/wind.ts hairWindFrame), `hairCentre` the points on
 * the head (world), `hairBend` their lag (world, m). The object-space offset at full weight, the part into the scalp
 * dropped.
 */
export const HAIR_SPRING_GLSL = `
uniform vec3 hairBend[${N_SPRINGS}];
uniform vec3 hairCentre[${N_SPRINGS}];
vec3 hairSpringOffset(HairWindFrame f, float weight) {
  vec3 bend = vec3(0.0);
  float wsum = 1e-4;
  for (int i = 0; i < ${N_SPRINGS}; i++) {
    vec3 dd = f.pos - hairCentre[i];
    float wi = exp(-dot(dd, dd) / ${SPREAD * SPREAD});
    bend += wi * hairBend[i];
    wsum += wi;
  }
  bend *= weight / wsum;
  bend -= f.nrm * min(dot(bend, f.nrm), 0.0);
  return f.toObject * bend;
}
`;

/**
 * Melanin per hair region as [eumelanin, pheomelanin] concentrations on Chiang et al.'s absorption basis (fibre colour
 * = exp(-5.888 sqrt(sigma_a)); see hairMelaninColour in the shader). Used by heads with neutral hair vertex colours
 * (head-owyn-a8+); older heads keep their painted vertex colours. Fitted to Owyn's a7 colours (his review:
 * light brown, darker than the photo medians), moustache lighter than the beard so the denser moustache reads the
 * same colour, grey for the chin patches.
 */
export const HAIR_MELANIN: Record<MelaninRegion, [number, number]> = {
  scalp: [0.17, 0.03],
  beard: [0.15, 0.06], // owyn-9ah.80: a little darker, as measured beside his cheek skin
  moustache: [0.02, 0.018],
  brows: [0.125, 0.014],
  lashes: [0.28, 0.02],
  grey: [0.005, 0.0025],
};
/** Share of the melanin colour's saturation the scalp hair keeps (measured, owyn-9ah.80). */
const HAIR_ASH = 0.58;
export const MELANIN_REGIONS = ['scalp', 'beard', 'moustache', 'brows', 'lashes', 'grey'] as const;
export type MelaninRegion = (typeof MELANIN_REGIONS)[number];

/** True when a hair mesh's vertex colours are neutral (per-strand brightness only): colour comes from melanin. */
function neutralColours(mesh: THREE.Mesh) {
  const c = mesh.geometry.getAttribute('color');
  if (!c) return false;
  let chroma = 0;
  const n = Math.min(c.count, 4000);
  for (let i = 0; i < n; i++) {
    const k = Math.floor((i * c.count) / n);
    const r = c.getX(k), g = c.getY(k), b = c.getZ(k);
    chroma += Math.max(r, g, b) - Math.min(r, g, b);
  }
  return chroma / n < 0.02;
}

type Spring = { ref: THREE.Vector3; p: THREE.Vector3; v: THREE.Vector3; init: boolean };

/** True for materials of the hair cards (art-glb.mjs fix names them `...hair`, alpha MASK). */
export function isHairMaterial(m: THREE.Material | null | undefined): m is THREE.MeshStandardMaterial {
  return !!m && /hair$/i.test(m.name) && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial === true;
}

/** Installs the hair shader on the hair materials of a parsed head and drives its motion. No-op without a4-style cards. */
let motionOverride: boolean | null = null;
/** The Motion setting: true = reduced, false = full, null = the device's prefers-reduced-motion. */
export function setReducedMotion(v: boolean | null) {
  motionOverride = v;
}

/**
 * Procedural wind (owyn-9ah.46; docs/architecture/client.md § Hair): `strength` 0..1 (1 = WIND_MAX at a scalp card's
 * tip), `dir` the azimuth the wind comes from in degrees (0 = from the front, toward the face; 90 = from the
 * head's left, i.e. the viewer's right), `gust` 0..1 (0 = a steady push, 1 = strong gusts and lulls).
 */
export type Wind = { strength: number; dir: number; gust: number };
export const WIND_PRESETS = {
  off: { strength: 0, dir: 0, gust: 0 },
  breeze: { strength: 0.3, dir: 35, gust: 0.7 }, // subtle idle breeze
  fan: { strength: 0.7, dir: 0, gust: 0.1 }, // debug: a steady breeze from the front
  custom: { strength: 0.5, dir: 0, gust: 0.4 }, // the base under the View sliders (set when one is moved while Off)
} as const satisfies Record<string, Wind>;
const WIND_MAX = 0.008; // m of tip displacement at strength 1 (short hair)
let wind: Wind = { ...WIND_PRESETS.off };
/** The wind settings (live); strength 0 = off. */
/** The wind in effect (for the debug visual, src/windviz.ts). */
export const getWind = (): Wind => ({ ...wind });
export function setWind(w: Wind) {
  wind = { ...w };
}

/** how matted and greasy the hair is, 0..1 (src/layers.ts), for every hair material */
export const hairGrease = { value: 0 };
export const setGrease = (v: number) => void (hairGrease.value = v);
/** face paint over the stubble (src/layers.ts); from half paint up he is shaved: no beard or moustache */
export const hairPaint = { value: 0 };
export const hairShaved = { value: 0 };
export const SHAVED_PAINT = 0.5;
export const setHairPaint = (v: number) => void ((hairPaint.value = v), (hairShaved.value = v >= SHAVED_PAINT ? 1 : 0));
/** the paint taken onto the beard's tips: how much, the paint's mask (src/layers.ts), and the eyes' midpoint and distance */
export const beardPaint = { hairBeardPaint: { value: 0 }, hairPaintMap: { value: null as THREE.Texture | null }, hairPaintFrame: { value: new THREE.Vector4(0, 0, 0, 1) } };
/** what of long hair hangs below the chin stays with the chest: the chest's movement as the head sees it */
export const hairChest = { value: new THREE.Matrix4() };

let look: HairLook = { ...HAIR_LOOK };
let lookVersion = 0;
let morphAsked = 0; // seconds
/** of each frame, for working out a look asked for by voice, ms */
const JOB_MS = 4;
/**
 * Length, density and colour of hair and beard (src/hairlook.ts), live: the head on screen picks it up next frame.
 * `seconds`: ease there over that long (src/morph.ts), unless motion is reduced.
 */
export function setHairLook(l: Partial<HairLook>, seconds = 0) {
  look = { ...look, ...l };
  lookVersion++;
  morphAsked = seconds;
}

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
    hairGrease,
    hairPaint,
    hairShaved,
    ...beardPaint,
    hairChest,
    hairSpec: { value: 0.35 }, // Marschner R/TT/TRT gain (Owyn: matte-ish, not glossy)
    hairScatter: { value: 1 }, // multiple-scattering diffuse gain
    hairMorph: { value: 1 }, // cards: 1 = `hairMod`; below, on the way there from `hairMod.zw`
    hairFlowMix: { value: 0.25 }, // share of the card's own tangent in the shading tangent (the rest: flow field)
    hairSpecWidth: { value: 0.22 }, // rad, extra longitudinal lobe width for card hair
    hairMel: { value: MELANIN_REGIONS.map((r) => new THREE.Vector2(...HAIR_MELANIN[r])) },
    hairWarm: { value: new THREE.Vector2(1, 1) }, // scalp, beard: colour strength
    hairTips: { value: new THREE.Vector2() }, // tips lighter / darker than the roots
    hairVary: { value: new THREE.Vector2(1, 1) }, // brightness differences between hairs
    hairGreyTone: { value: 1 },
    hairEyes: { value: [new THREE.Vector3(1e3, 0, 0), new THREE.Vector3(1e3, 0, 0)] }, // world; lashes lie near them
    hairWind: { value: new THREE.Vector4() }, // xyz: wind displacement at a scalp tip (world, m); w: gustiness
    hairTime: { value: 0 }, // s, wrapped
    ...clipUniforms(),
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
  const springs: Spring[] = refs.map((ref) => ({ ref, p: new THREE.Vector3(), v: new THREE.Vector3(), init: false }));

  for (const m of meshes) addFlow(m.geometry);
  for (const m of meshes) addWindWeights(m.geometry, b.min.y + 0.15 * s.y, b.min.y + 0.35 * s.y);
  const headNode = root.getObjectByName('head') as THREE.Mesh | undefined;
  const cardLooks = meshes.map((m) => addCardLook(m, headNode?.isMesh ? headNode : m, root, uniforms.hairMorph));
  const mats = new Set<THREE.MeshStandardMaterial>();
  for (const m of meshes) mats.add(m.material as THREE.MeshStandardMaterial);
  const melanin = meshes.every(neutralColours);
  for (const m of mats) {
    if (melanin) m.defines = { ...(m.defines ?? {}), HAIR_MELANIN: '' };
    patchMaterial(m, uniforms);
  }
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
      // (core's: MeshStandardMaterial.copy resets the defines, which dropped HAIR_MELANIN)
      em.defines = { ...core.defines, HAIR_EDGE: '' };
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
  // for the node materials (src/tsl/hair.ts); set after the clones, which would copy the uniforms as JSON
  for (const [list, edge] of [[mats, false], [edgeMats.values(), true]] as const)
    for (const m of list) m.userData.hair = { uniforms, melanin: m.defines?.HAIR_MELANIN !== undefined, edge };
  const baseCut = uniforms.hairCut.value;
  function setSoft(on: boolean) {
    for (const e of edges) e.visible = on;
    uniforms.hairSoft.value = on ? 1 : 0;
    uniforms.hairCut.value = on ? Math.max(baseCut, 0.55) : baseCut;
  }

  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const still = () => opts.reducedMotion ?? motionOverride ?? mq?.matches ?? false;

  const K = (2 * Math.PI * FREQ) ** 2;
  const C = 2 * ZETA * 2 * Math.PI * FREQ;
  const STEP = 1 / 120;
  const w = new THREE.Vector3();
  const d = new THREE.Vector3();
  let last = -1;
  let acc = 0;
  let fixedTime: number | null = null;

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
    // wind: world direction (horizontal, toward where it blows); the shaders take it into each mesh's space
    uniforms.hairTime.value = fixedTime ?? windTime(now * 1000);
    const wd = windDirWorld(wind.dir);
    d.set(wd.x, wd.y, wd.z).multiplyScalar(WIND_MAX * Math.min(Math.max(wind.strength, 0), 1.5));
    uniforms.hairWind.value.set(d.x, d.y, d.z, Math.min(Math.max(wind.gust, 0), 1));
    if (dt > 0.25) for (const sp of springs) sp.init = false; // tab was hidden: don't fling the hair
    dt = Math.min(dt, 0.1);
    acc += dt;
    springs.forEach((sp, i) => {
      w.copy(sp.ref).applyMatrix4(world);
      uniforms.hairCentre.value[i]!.copy(w);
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
      d.subVectors(sp.p, w).multiplyScalar(GAIN);
      if (d.length() > MAX_LAG) d.setLength(MAX_LAG);
      uniforms.hairBend.value[i]!.copy(d);
    });
    acc %= STEP;
  }

  let stepped = 0;
  // one update per frame, from the scalp mesh (its matrixWorld is current in onBeforeRender)
  let frame = -1;
  scalp.onBeforeRender = (renderer) => {
    // WebGPURenderer has no render.frame; its render.calls counts render() calls the same way
    const info = renderer.info.render as { frame?: number; calls: number };
    const f = info.frame ?? info.calls;
    if (f === frame) return;
    frame = f;
    if (applied !== lookVersion) {
      if (morphAsked > 0 && !still()) ask();
      else applyLook();
    }
    if (job?.run(JOB_MS)) job = null;
    const now = performance.now() / 1000;
    if (morph.step(now - stepped)) setMorph(morph.t);
    stepped = now;
    update(scalp.matrixWorld);
  };
  // beard fur shells from the head mesh (heads with `_beard` attributes, a8b+)
  const headMesh = headNode;
  const shells = headMesh?.isMesh ? makeBeardShells(headMesh, uniforms) : null;
  // the same beard as real strands (owyn-9ah.62); while they are drawn, the beard and moustache cards are not
  const facial = meshes.find((m) => m.name === 'facial-hair');
  let strands: ReturnType<typeof makeStrands> = null;
  let brows: ReturnType<typeof makeBrows> | undefined;
  // facial-hair triangles: brows and lashes first, so either part can be left out where strands replace it
  const fineCards = facial?.geometry.index ? beardLast(facial.geometry) : 0;
  let applied = -1;
  let melanin0: Record<MelaninRegion, [number, number]> = HAIR_MELANIN;
  // long curling hair (owyn-9ah.100): grown only once the length asks for it, per tier
  let long: LongHairDrawing | null = null;
  let longTier: 'high' | 'mid' | 'low' | 'off' = 'off';
  let shownLong = 0; // the longest length factor the long hair is laid down at
  let longFrom = 1, longTo = 1; // its share showing, before and after a change
  let longAfter = false; // trimmed: lay it down at the new length once it has drawn back
  /** the tier's long hair if a hair this long needs it; what another tier left goes, what is only not needed now is hidden */
  function wantLong(length: number): LongTier | null {
    const tier = longTier === 'off' || !headMesh?.isMesh ? null : LONG_BY_TIER[longTier];
    if (long && long.hair.tier !== tier) {
      long.dispose();
      long = null;
    }
    const want = !wig && length > CARD_MAX ? tier : null;
    if (long && !want) long.mesh.visible = false;
    return want;
  }
  function applyLong(length = longestHair(look)) {
    const want = wantLong(length);
    if (!want) return;
    long ??= makeLongHair(headMesh!, want, uniforms);
    long?.setHat(hat);
    long?.setLook(look);
    shownLong = longestHair(look);
  }
  /** what it draws first is made ready while the page draws on (src/avatar.ts), so the first frame with it isn't a long one */
  let build: ((o: THREE.Object3D) => Promise<unknown>) | null = null;
  let built: Promise<unknown> | undefined;
  /** how long the long hair reaches now; the cards' longest without it */
  const reach = () => (long?.mesh.visible ? shownLong * long.grow.value : CARD_MAX);
  /** Long hair grows out along where it will lie, or draws back along where it lies now. */
  function* longSteps(l: HairLook): Steps<() => void> {
    const next = Math.max(longestHair(l), CARD_MAX);
    if (long?.mesh.visible && next < reach())
      return () => {
        longAfter = true;
        longFrom = long!.grow.value;
        longTo = next / shownLong;
      };
    const want = !wig && next > CARD_MAX && longTier !== 'off' && headMesh?.isMesh ? LONG_BY_TIER[longTier] : null;
    if (want && !long) {
      long = yield* longHairSteps(headMesh!, want, uniforms);
      built = long ? build?.(long.mesh) : undefined;
    }
    long?.setHat(hat);
    const lay = want && long ? yield* long.prepare(l) : null;
    if (lay && built) yield built;
    return () => {
      const now = reach();
      longAfter = false;
      if (lay) {
        lay();
        shownLong = longestHair(l);
      } else wantLong(longestHair(l));
      longFrom = lay ? Math.min(now / shownLong, 1) : 1;
      longTo = 1;
    };
  }
  const morph = new Morph();
  /** every drawing's share of the way to the new look */
  function setMorph(t: number) {
    uniforms.hairMorph.value = t;
    strands?.setMorph(t);
    if (long) long.grow.value = longFrom + (longTo - longFrom) * t;
    if (t >= 1 && longAfter) {
      longAfter = false;
      // (a new look being worked out goes on from here)
      job ??= new Job(trimSteps(look));
    }
  }
  // a wig (docs/art/wardrobe.md): his scalp hair goes, and long curls with a cap under them take its place
  let wig: WigLook | null = null;
  let wigHair: ReturnType<typeof makeLongHair> = null;
  let wigCap: THREE.Mesh | null = null;
  function applyWig() {
    const tier = !wig || longTier === 'off' || !headMesh?.isMesh ? null : (wig.style === 'clown' ? CLOWN_BY_TIER : WIG_BY_TIER)[longTier];
    scalp.geometry.setDrawRange(0, wig ? 0 : Infinity);
    if (wigHair && (wigHair.hair.tier !== tier || wigCap!.userData.wig !== JSON.stringify(wig))) {
      wigHair.dispose();
      wigHair = null;
      wigCap!.removeFromParent();
      wigCap!.geometry.dispose();
      (wigCap!.material as THREE.Material).dispose();
      wigCap = null;
    }
    if (!wig || !tier || wigHair) return;
    const mel = uniforms.hairMel.value.map((v) => v.clone());
    mel[0]!.set(wig.melanin[0]!, wig.melanin[1]!);
    // its own colour, and nothing of it under the clip that hides his
    const dye = new THREE.Color(wig.colour === 'rainbow' || !wig.colour ? 0x804080 : wig.colour);
    const tint = new THREE.Vector4(dye.r, dye.g, dye.b, !wig.colour ? 0 : wig.colour === 'rainbow' ? 2 : 1);
    const clown = wig.style === 'clown';
    wigHair = makeLongHair(headMesh!, tier, { ...uniforms, ...clipUniforms(), hairMel: { value: mel }, hairWarm: { value: new THREE.Vector2(1, 1) }, hairTint: { value: tint } }, clown ? 'clown' : 'wig');
    wigHair?.setLook({ ...look, ...(clown ? CLOWN_LOOK : WIG_LOOK) });
    wigCap = wigHair && makeWigCap(headMesh!, wig.melanin, wig.colour ? dye : null, clown);
    if (wigCap) wigCap.userData.wig = JSON.stringify(wig);
    if (wigCap) headMesh!.add(wigCap);
  }
  /** Drawn back to its new length: laid down again at it, or away. */
  function* trimSteps(l: HairLook): Steps<void> {
    const lay = long && longestHair(l) > CARD_MAX ? yield* long.prepare(l) : null;
    if (!long) return;
    if (lay) lay();
    else long.mesh.visible = false;
    if (lay) shownLong = longestHair(l);
    long.grow.value = longFrom = longTo = 1;
  }
  let job: Job | null = null;
  /** Works out the look asked for over the next frames, then starts easing to it. */
  function ask() {
    applied = lookVersion;
    const l = look, seconds = morphAsked;
    morphAsked = 0;
    job = new Job((function* () {
      const cards: Array<(ease: boolean) => void> = [];
      for (const c of cardLooks) if (c) cards.push(yield* c(l));
      const beard = strands && (yield* strands.prepare(l));
      const lengthen = yield* longSteps(l);
      setLookValues();
      for (const put of cards) put(true);
      beard?.(true);
      lengthen();
      applyWig();
      brows?.setLook(l);
      if (shells?.mesh.visible) shells.setLook(l);
      morph.start(seconds);
      setMorph(morph.t);
    })());
  }
  /** what hangs on a change still being worked out is put on at once */
  function settleNow() {
    if (job) applyLook();
  }
  let hat: number[] | null = null;
  /** A hat's cover as a plane in mm from between the eyes, or none: long hair lies flat under it. */
  function setHat(plane: number[] | null) {
    settleNow();
    hat = plane && [plane[0]!, plane[1]!, plane[2]!, plane[3]! / 1000];
    long?.setHat(hat);
    applyLong();
  }
  /** Puts a wig on or takes it off. */
  function setWig(w: WigLook | null) {
    settleNow();
    wig = w;
    applyLong();
    applyWig();
  }
  function setLookValues() {
    const dark = { scalp: look.hairDark, beard: look.beardDark, moustache: look.beardDark, brows: look.browDark, lashes: look.lashDark, grey: 1 };
    MELANIN_REGIONS.forEach((r, i) => uniforms.hairMel.value[i]!.set(...melanin0[r]).multiplyScalar(dark[r]));
    uniforms.hairWarm.value.set(look.hairWarm, look.beardWarm);
    uniforms.hairTips.value.set(look.hairTips, look.beardTips);
    uniforms.hairVary.value.set(look.hairVary, look.beardVary);
    uniforms.hairGreyTone.value = look.greyTone;
  }
  /** The hair look into uniforms and per-hair attributes, all at once (a long frame); only when it changed. */
  function applyLook() {
    applied = lookVersion;
    morphAsked = 0;
    job = null;
    longAfter = false;
    setLookValues();
    for (const c of cardLooks) if (c) atOnce(c(look))(false);
    strands?.setLook(look);
    if (long) long.grow.value = 1;
    longFrom = longTo = 1;
    applyLong();
    applyWig();
    brows?.setLook(look);
    if (shells?.mesh.visible) shells.setLook(look);
    morph.start(0);
    setMorph(1);
  }
  let drawn = 0; // strands of the tier shown last
  /**
   * Beard coat per quality tier: strands (the fur shells only for a head no strands can be grown on); brows and lashes are
   * strands on every tier; 'off' = cards only. Nothing is
   * drawn until the first call; the strands are grown then, as many as the tier needs.
   */
  function setBeard(tier: 'high' | 'mid' | 'low' | 'off') {
    // stepping down to low drops segments, not hairs: the beard would visibly thin
    let n: number = tier === 'off' ? 0 : tier === 'low' ? Math.max(STRANDS_BY_TIER.low, drawn) : STRANDS_BY_TIER[tier];
    if (n && shells && (!strands || strands.count < 0.9 * n)) {
      strands?.dispose();
      strands = makeStrands(headMesh!, facial, uniforms, n, look);
    }
    if (!strands) n = 0;
    drawn = n;
    strands?.setCount(n, tier === 'low' ? 'mid' : undefined);
    longTier = tier;
    shells?.setCount(tier === 'off' || n ? 0 : SHELLS_BY_TIER[tier]);
    if (tier !== 'off' && brows === undefined) {
      const at = eyeNodes.flatMap((e) => (e && headMesh?.isMesh ? [headMesh.worldToLocal(e.getWorldPosition(new THREE.Vector3()))] : []));
      brows = headMesh && at.length === 2 ? makeBrows(headMesh, facial, at, uniforms) : null;
    }
    brows?.setTier(tier);
    const from = brows && tier !== 'off' ? fineCards : 0;
    facial?.geometry.setDrawRange(from, n ? fineCards - from : Infinity);
    applyLook();
  }
  /** Melanin knobs per region (dev tuning): [eumelanin, pheomelanin]; no effect on heads with painted colours. */
  function setMelanin(region: MelaninRegion, eu: number, pheo: number) {
    melanin0 = { ...melanin0, [region]: [eu, pheo] };
    applyLook();
  }
  /** Fixes the wind clock (s) for deterministic renders (the likeness suite); null = real time. */
  function setTime(t: number | null) {
    fixedTime = t;
  }
  return { uniforms, update, setSoft, setBeard, setMelanin, setTime, setWig, setHat, onNew: (fn: typeof build) => void (build = fn), melanin, shells: !!shells, edges };
}

/** A wig: its fibre's [eumelanin, pheomelanin], or a dye; 'clown' is a ball of tight curls. */
export type WigLook = { melanin: number[]; colour?: string; style?: string };

const CLOWN_LOOK: Partial<HairLook> = { hairLength: 3.6, hairTop: 1, hairSides: 1.3, hairBack: 1.2, curlOnset: 0.5, curlFull: 2, curlSize: 17, curlPitch: 17, curlClump: 0.85, curlFrizz: 0.15, curlPoof: 2.2, curlNape: 1 };

/** Strands of a wig per quality tier: long ringlets need segments, not numbers. */
const WIG_BY_TIER: Record<'high' | 'mid' | 'low', LongTier> = {
  high: { strands: 8000, segments: 60, guides: 340, points: 28, width: 0.00045, cards: false },
  mid: { strands: 3600, segments: 40, guides: 260, points: 20, width: 0.0009, cards: false },
  low: { strands: 750, segments: 24, guides: 200, points: 14, width: 0.0055, cards: true },
};
const WIG_LOOK: Partial<HairLook> = { hairLength: 30, hairTop: 0.75, hairSides: 1.15, hairBack: 1.1, curlOnset: 2, curlFull: 7, curlSize: 19, curlPitch: 40, curlClump: 0.9, curlFrizz: 0.12, curlPoof: 0.9, curlNape: 1.1 };

/** A clown's curls are coarse synthetic fibre: fewer and much thicker, so they read as a mass. */
const CLOWN_BY_TIER: Record<'high' | 'mid' | 'low', LongTier> = {
  high: { strands: 9000, segments: 40, guides: 340, points: 16, width: 0.0013, cards: false },
  mid: { strands: 4500, segments: 28, guides: 260, points: 12, width: 0.0022, cards: false },
  // (ribbons cut into strands by the fragment shader: as few triangles, without the flat zigzag)
  low: { strands: 2000, segments: 18, guides: 220, points: 12, width: 0.0095, cards: true },
};

/** The wig's own base over the scalp, so no skin or painted hair shows between its strands. */
export function makeWigCap(head: THREE.Mesh, melanin: number[], dye: THREE.Color | null = null, arced = false) {
  const g = head.geometry, scalp = g.getAttribute('_shellscalp'), pos = g.getAttribute('position'), nrm = g.getAttribute('normal'), idx = g.index;
  if (!scalp || !idx) return null;
  const unit = Math.abs(head.scale.x) || 1;
  const n = pos.count, at = new Float32Array(3 * n), nn = new Float32Array(3 * n), on = new Float32Array(n);
  const v = new THREE.Vector3(), m = new THREE.Vector3(), mid = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute).getCenter(new THREE.Vector3());
  for (let i = 0; i < n; i++) {
    m.fromBufferAttribute(nrm, i).normalize().toArray(nn, 3 * i);
    v.fromBufferAttribute(pos, i).addScaledVector(m, 0.004 / unit).toArray(at, 3 * i);
    // (the maps also mark a few points inside the mouth)
    on[i] = scalp.getX(i) > 0.5 && !(pos.getY(i) <= mid.y && pos.getZ(i) >= mid.z) ? 1 : 0;
  }
  // the scalp's edge follows its triangles in steps: across the forehead the cap is cut along a curve fitted to it
  const edge: Array<[number, number, number]> = []; // x², height, depth of the forehead's hairline points, m
  for (let t = 0; t < idx.count; t += 3) {
    const tri = [0, 1, 2].map((k) => idx.getX(t + k));
    if (!tri.some((i) => !on[i])) continue;
    for (const i of tri) {
      const [x, y, z] = [pos.getX(i) * unit, pos.getY(i) * unit, pos.getZ(i) * unit];
      if (on[i] && Math.abs(x) < 0.05 && y > mid.y * unit && z > mid.z * unit + 0.04) edge.push([x * x, y, z]);
    }
  }
  const mean = (k: number) => edge.reduce((v, e) => v + e[k]!, 0) / (edge.length || 1);
  const [mx, my] = [mean(0), mean(1)];
  const rise = edge.reduce((v, e) => v + (e[0] - mx) * (e[1] - my), 0) / (edge.reduce((v, e) => v + (e[0] - mx) ** 2, 0) || 1);
  const off = edge.map((e) => e[1] - my - rise * (e[0] - mx)).sort((a, b) => a - b)[Math.floor(0.8 * edge.length)] ?? 0;
  // (only under paint: without it, the scalp above the curve would show)
  const line = arced && edge.length ? [my - rise * mx + off, rise, Math.min(...edge.map((e) => e[2])) - 0.005] : [-1, 0, 1];
  const tris: number[] = [];
  for (let t = 0; t < idx.count; t += 3) {
    const tri = [0, 1, 2].map((k) => idx.getX(t + k));
    if (tri.some((i) => on[i])) tris.push(...tri);
  }
  const geo = new THREE.BufferGeometry().setIndex(tris);
  geo.setAttribute('position', new THREE.BufferAttribute(at, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
  geo.setAttribute('wigOn', new THREE.BufferAttribute(on, 1));
  const [e, p] = melanin as [number, number];
  const c = new THREE.Color(...([0.419, 0.697, 1.37].map((k, i) => Math.exp(-5.888 * Math.sqrt(e * k + p * [0.187, 0.4, 1.05][i]!))) as [number, number, number]));
  const grey = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
  c.lerp(new THREE.Color(grey, grey, grey), 0.65).multiplyScalar(0.7);
  if (dye) c.copy(dye).multiplyScalar(0.55);
  const mat = new THREE.MeshStandardMaterial({ color: c, roughness: 1 });
  mat.userData.wigCap = { line, unit };
  // an even edge: cut between the scalp's points and the face's
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float wigOn;\nvarying float vWigOn;\nvarying vec3 vWigAt;').replace('#include <begin_vertex>', `#include <begin_vertex>\nvWigOn = wigOn;\nvWigAt = position * ${unit.toFixed(8)};`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vWigOn;\nvarying vec3 vWigAt;').replace('#include <alphatest_fragment>', `if (vWigOn < 0.6 || (vWigAt.z > ${line[2]!.toFixed(4)} && abs(vWigAt.x) < 0.058 && vWigAt.y < ${line[0]!.toFixed(4)} + ${line[1]!.toFixed(3)} * vWigAt.x * vWigAt.x)) discard;
// rows of small curls, so it reads as hair where it shows between the locks
vec3 q = vWigAt * 900.0 + 1.6 * sin(vWigAt.zxy * 500.0);
diffuseColor.rgb *= 0.8 + 0.35 * sin(q.x) * sin(q.y) * sin(q.z) + 0.2 * sin(q.y * 2.3 + q.x);`);
  };
  mat.customProgramCacheKey = () => `owyn-wig-cap-${line.join(' ')}`;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'wig-cap';
  mesh.userData.hairEdge = true; // as the strands: not baked, hidden in clay
  mesh.raycast = () => {};
  return mesh;
}

/**
 * Length and grey of the cards: `hairAxis` (from the card's root to the middle of the vertex's own row, so a card gets
 * shorter without getting narrower) and `hairMod` (length factor, grey), rewritten by the returned function. Null for
 * meshes without the atlas.
 */
function addCardLook(mesh: THREE.Mesh, head: THREE.Mesh, root: THREE.Object3D, morph: THREE.IUniform<number>) {
  const g = mesh.geometry;
  const pos = g.getAttribute('position'), uv = g.getAttribute('uv'), idx = g.index;
  if (!pos || !uv || !idx || g.getAttribute('hairMod')) return null;
  const n = pos.count;
  const card = cardsOf(idx, n);
  const along = (i: number) => 1 - (((4 * uv.getY(i)) % 1) + 1) % 1;
  const rows = new Map<number, Map<number, number[]>>();
  for (let i = 0; i < n; i++) {
    const c = rows.get(card[i]!) ?? rows.set(card[i]!, new Map()).get(card[i]!)!;
    const a = Math.round(along(i) * 200);
    (c.get(a) ?? c.set(a, []).get(a)!).push(i);
  }
  mesh.updateWorldMatrix(true, false);
  head.updateWorldMatrix(true, false);
  const eye = head.localToWorld(new THREE.Vector3(...eyeMid(head, root)));
  const axis = new Float32Array(3 * n);
  const cards: Array<{ is: number[]; x: number; y: number; z: number; u: number; v: number; col: number; h: number }> = [];
  const mean = (is: number[]) => is.reduce((v, i) => v.add(new THREE.Vector3().fromBufferAttribute(pos, i)), new THREE.Vector3()).divideScalar(is.length);
  for (const [id, byRow] of rows) {
    const first = byRow.get(Math.min(...byRow.keys()))!;
    const r = mean(first);
    for (const is of byRow.values()) {
      const c = mean(is).sub(r);
      for (const i of is) c.toArray(axis, 3 * i);
    }
    const p = r.applyMatrix4(mesh.matrixWorld).sub(eye);
    const [u, v] = unroll(p.x, p.y, p.z);
    cards.push({ is: [...byRow.values()].flat(), x: p.x, y: p.y, z: p.z, u, v, col: Math.floor(uv.getX(first[0]!) * 16), h: (((Math.sin(id * 78.233) * 43758.5453) % 1) + 1) % 1 });
  }
  // (length, grey) and what they were before, in one attribute (WebGPU allows 8 vertex buffers)
  const mod = new THREE.BufferAttribute(new Float32Array(4 * n), 4);
  g.setAttribute('hairAxis', new THREE.BufferAttribute(axis, 3));
  g.setAttribute('hairMod', mod);
  const next = new Float32Array(2 * n);
  /** Works out a look; what it returns puts it on. */
  return function* (l: HairLook): Steps<(ease: boolean) => void> {
    for (const [k, { is, x, y, z, u, v, col, h }] of cards.entries()) {
      if (k % 128 === 127) yield;
      let len = 1, grey = 0;
      // columns: scalp < 10, beard and grey beard 10-11 and 13, moustache 12, brows and lashes from 14 (left alone)
      if (col < 10) len = Math.min(hairLengthAt(l, x, y, z), CARD_MAX);
      else if (col < 14) {
        const at = beardAt(l, u, v, 0, NO_EDGE, col === 12);
        // the moustache was cleared against the lips at its own length
        len = h < at.density ? (col === 12 ? Math.min(at.length, 1) : at.length) : 0;
      }
      if (col < 14) grey = greyHair(l, greyAt(l, u, v), h);
      for (const i of is) (next[2 * i] = len), (next[2 * i + 1] = grey);
    }
    return (ease) => {
      for (let i = 0; i < n; i++) {
        if (ease) {
          mod.setZ(i, mod.getZ(i) + (mod.getX(i) - mod.getZ(i)) * morph.value);
          mod.setW(i, mod.getW(i) + (mod.getY(i) - mod.getW(i)) * morph.value);
        }
        mod.setXY(i, next[2 * i]!, next[2 * i + 1]!);
      }
      mod.needsUpdate = true;
    };
  };
}

/** The card (connected triangles) of each vertex, as the index of one of its vertices. */
function cardsOf(idx: THREE.BufferAttribute, n: number): Int32Array {
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  for (let t = 0; t < idx.count; t += 3) {
    const a = find(idx.getX(t));
    for (const k of [1, 2]) {
      const r = find(idx.getX(t + k));
      if (r !== a) parent[r] = a;
    }
  }
  return parent.map((_, i) => find(i));
}

/** Reorders the facial-hair triangles to brows and lashes first; returns how many indices those take. */
function beardLast(g: THREE.BufferGeometry) {
  const idx = g.index!, uv = g.getAttribute('uv');
  const keep: number[] = [], beard: number[] = [];
  for (let t = 0; t < idx.count; t += 3) {
    const a = idx.getX(t), col = Math.floor(uv.getX(a) * 16); // atlas columns 10-13: beard and moustache
    (col < 14 ? beard : keep).push(a, idx.getX(t + 1), idx.getX(t + 2));
  }
  g.setIndex([...keep, ...beard]);
  return keep.length;
}

/**
 * Per-card wind weight and phase as a `hairWindW` vertex attribute (x: weight, y: phase 0..1), constant over a card
 * (connected triangles) so it bends as one. Weight by region (atlas column): scalp 1 (base 0.7, flyaways 1.3),
 * scalp cards rooted low (sideburns, nape: below `lo`..`hi` in mesh y) down to 0.4, beard 0.1, moustache, brows and
 * lashes 0. The phase is a per-card hash: small jitter on the shared gust field.
 */
function addWindWeights(g: THREE.BufferGeometry, lo: number, hi: number) {
  const pos = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  const idx = g.index;
  if (!uv || !idx || g.getAttribute('hairWindW')) return;
  const n = pos.count;
  const card = cardsOf(idx, n);
  // the root vertex of each card: smallest along-card coordinate
  const rootOf = new Map<number, number>();
  const along = (i: number) => 1 - (((4 * uv.getY(i)) % 1) + 1) % 1;
  for (let i = 0; i < n; i++) {
    const c = card[i]!;
    const r = rootOf.get(c);
    if (r === undefined || along(i) < along(r)) rootOf.set(c, i);
  }
  const out = new Float32Array(2 * n);
  const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  for (let i = 0; i < n; i++) {
    const c = card[i]!;
    const r = rootOf.get(c)!;
    const u = uv.getX(r);
    let w: number;
    if (u < 0.625) w = (u < 0.3125 ? 0.7 : u < 0.5 ? 1.0 : 1.3) * (0.4 + 0.6 * smooth((pos.getY(r) - lo) / (hi - lo)));
    else if (u < 0.875) w = u >= 0.75 && u < 0.8125 ? 0 : 0.1; // column 12: moustache
    else w = 0;
    out[2 * i] = w;
    out[2 * i + 1] = ((Math.sin(c * 12.9898) * 43758.5453) % 1 + 1) % 1;
  }
  g.setAttribute('hairWindW', new THREE.BufferAttribute(out, 2));
}

/**
 * Each scalp vertex's direction averaged over the vertices within `r` of it (gaussian weight); brows and lashes keep
 * their own. Tens of millions of pairs on a full head, at load: plain arrays, the vertices laid out cell by cell, and
 * each pair met once (half of a cell's neighbours), which took this from seconds to a few hundred ms.
 */
function smoothFlow(pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, own: Float32Array, r: number) {
  const n = pos.count;
  const flow = new Float32Array(3 * n);
  const grid = new Map<string, { x: number; y: number; z: number; list: number[] }>();
  for (let i = 0; i < n; i++) {
    if (uv.getX(i) >= 0.875) continue;
    const x = Math.floor(pos.getX(i) / r), y = Math.floor(pos.getY(i) / r), z = Math.floor(pos.getZ(i) / r);
    const k = `${x},${y},${z}`;
    (grid.get(k) ?? grid.set(k, { x, y, z, list: [] }).get(k)!).list.push(i);
  }
  const cells = [...grid.values()];
  const start = new Map<object, number>();
  let m = 0;
  for (const c of cells) {
    start.set(c, m);
    m += c.list.length;
  }
  const at = new Float64Array(3 * m), dir = new Float64Array(3 * m), sum = new Float64Array(3 * m);
  const index = new Uint32Array(m);
  let w = 0;
  for (const c of cells)
    for (const i of c.list) {
      at[3 * w] = pos.getX(i), at[3 * w + 1] = pos.getY(i), at[3 * w + 2] = pos.getZ(i);
      for (let k = 0; k < 3; k++) sum[3 * w + k] = dir[3 * w + k] = own[3 * i + k]!; // itself, weight 1
      index[w++] = i;
    }
  const r2 = r * r, fall = -3 / r2;
  for (const c of cells) {
    const from = start.get(c)!, to = from + c.list.length;
    for (let dx = 0; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      // this cell and the 13 "after" it; the other 13 meet this one from their side
      if (!dx && (dy < 0 || (!dy && dz < 0))) continue;
      const d = !dx && !dy && !dz ? c : grid.get(`${c.x + dx},${c.y + dy},${c.z + dz}`);
      if (!d) continue;
      const first = start.get(d)!, end = first + d.list.length;
      for (let i = from; i < to; i++) {
        const a = 3 * i, x = at[a]!, y = at[a + 1]!, z = at[a + 2]!, ox = dir[a]!, oy = dir[a + 1]!, oz = dir[a + 2]!;
        let fx = 0, fy = 0, fz = 0;
        for (let j = d === c ? i + 1 : first; j < end; j++) {
          const b = 3 * j, ex = at[b]! - x, ey = at[b + 1]! - y, ez = at[b + 2]! - z;
          const d2 = ex * ex + ey * ey + ez * ez;
          if (d2 > r2) continue;
          const weight = Math.exp(fall * d2);
          fx += weight * dir[b]!;
          fy += weight * dir[b + 1]!;
          fz += weight * dir[b + 2]!;
          sum[b] = sum[b]! + weight * ox;
          sum[b + 1] = sum[b + 1]! + weight * oy;
          sum[b + 2] = sum[b + 2]! + weight * oz;
        }
        sum[a] = sum[a]! + fx;
        sum[a + 1] = sum[a + 1]! + fy;
        sum[a + 2] = sum[a + 2]! + fz;
      }
    }
  }
  const f = new THREE.Vector3(), o = new THREE.Vector3();
  for (let i = 0; i < n; i++) if (uv.getX(i) >= 0.875) o.fromArray(own, 3 * i).normalize().toArray(flow, 3 * i);
  for (let v = 0; v < m; v++) {
    const i = index[v]!;
    f.fromArray(sum as unknown as number[], 3 * v);
    (f.lengthSq() > 1e-12 ? f.normalize() : f.fromArray(own, 3 * i).normalize()).toArray(flow, 3 * i);
  }
  return flow;
}

/**
 * Smooth strand-flow field as a `hairFlow` vertex attribute (mesh space, root -> tip). Each card's own direction
 * (from the gradient of the along-card UV over its triangles) varies ~17° from its neighbours' (median, a7), far more
 * than the R lobe's width, so a per-card tangent gives every card its own highlight: the flakes. Averaging the card
 * directions over a few mm of neighbours gives a field that is continuous across cards; brows and lashes keep their
 * own direction.
 */
function addFlow(g: THREE.BufferGeometry) {
  const pos = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  const idx = g.index;
  if (!uv || !idx || g.getAttribute('hairFlow')) return;
  const n = pos.count;
  const own = new Float32Array(3 * n);
  const a = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (let t = 0; t < idx.count; t += 3) {
    const i0 = idx.getX(t), i1 = idx.getX(t + 1), i2 = idx.getX(t + 2);
    a.fromBufferAttribute(pos, i0);
    e1.fromBufferAttribute(pos, i1).sub(a);
    e2.fromBufferAttribute(pos, i2).sub(a);
    const s1 = uv.getX(i1) - uv.getX(i0), s2 = uv.getX(i2) - uv.getX(i0);
    const t1 = uv.getY(i1) - uv.getY(i0), t2 = uv.getY(i2) - uv.getY(i0);
    const det = t1 * s2 - t2 * s1;
    if (Math.abs(det) < 1e-12) continue;
    // d(position)/d(v); along the card is 1 - fract(4v), so root -> tip is -d/dv
    e1.multiplyScalar(s2).sub(e2.multiplyScalar(s1)).multiplyScalar(-1 / det).normalize();
    for (const i of [i0, i1, i2]) for (let k = 0; k < 3; k++) own[3 * i + k] = own[3 * i + k]! + e1.getComponent(k);
  }
  g.computeBoundingBox();
  const size = g.boundingBox!.getSize(new THREE.Vector3());
  const r = 0.05 * Math.max(size.x, size.y, size.z); // ~8 mm on the scalp
  const flow = smoothFlow(pos, uv, own, r);
  g.setAttribute('hairFlow', new THREE.BufferAttribute(flow, 3));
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
  m.customProgramCacheKey = () => (edge ? 'owyn-hair-edge-14' : 'owyn-hair-14');
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float hairGain;
uniform vec3 hairEyes[2];
attribute vec3 hairFlow;
attribute vec2 hairWindW;
attribute vec3 hairAxis;
attribute vec4 hairMod; // length factor, grey, and the pair before the last change
uniform float hairMorph;
varying float vHairGrey;
${WIND_GLSL}
${HAIR_SPRING_GLSL}
varying vec3 vHairFlow;
varying float vHairLash;
varying float vHairLow;`,
      )
      .replace(
        '#include <morphtarget_vertex>',
        `#include <morphtarget_vertex>
{
  // length: rows slide along the card; the scalp curves (~9 cm), so a shorter or longer card is lifted back onto it
  vec2 hairNow = mix(hairMod.zw, hairMod.xy, hairMorph);
  transformed += hairAxis * (hairNow.x - 1.0);
  if (uv.x < 0.625) transformed += objectNormal * dot(hairAxis, hairAxis) * hairNow.x * (1.0 - hairNow.x) * length(modelMatrix[0].xyz) / 0.18;
  // past the built length the extra stands off the scalp, most on top, so longer card hair reads as longer
  if (uv.x < 0.625) transformed += objectNormal * max(hairNow.x - ${CARD_BUILT.toFixed(2)}, 0.0) * length(hairAxis) * (0.15 + 0.55 * max(objectNormal.y, 0.0));
  vHairGrey = hairNow.y;
  vHairFlow = normalize((modelViewMatrix * vec4(hairFlow, 0.0)).xyz);
  float along = 1.0 - fract(4.0 * uv.y);
  float region = uv.x < 0.3125 ? 0.6 : uv.x < 0.5 ? 1.0 : uv.x < 0.625 ? 1.4 : uv.x < 0.875 ? 0.12 : 0.0;
  HairWindFrame hf = hairWindFrame(modelMatrix, transformed, objectNormal);
  transformed += hairSpringOffset(hf, region * along * along * hairGain);
  // wind (owyn-9ah.46), fixed in the room (src/wind.ts): per-card weight (region) x along^2
  transformed += hairCardWind(hf, hairWindW.x * hairGain, along, hairWindW.y);
  // lashes: atlas column 15, rows 0-1 (head_a4_hairtex.py; row 0 is at the top, uv.y near 1), on cards around an eye (not brows higher up)
  vec3 wp = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vec3 eye = distance(wp, hairEyes[0]) < distance(wp, hairEyes[1]) ? hairEyes[0] : hairEyes[1];
  vHairLow = smoothstep(0.002, -0.004, wp.y - eye.y); // lower lashes: finer and fainter
  vHairLash = uv.x >= 0.9375 && uv.y >= 0.5 ? (1.0 - smoothstep(0.03, 0.035, distance(wp, eye))) * (1.0 - smoothstep(0.016, 0.02, wp.y - eye.y)) : 0.0;
}`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float hairCut;
uniform float hairBaseCut;
uniform float hairSoft;
uniform float hairSpec;
uniform float hairGrease;
uniform float hairShaved;
uniform float hairScatter;
uniform vec2 hairMel[6]; // eumelanin, pheomelanin: scalp, beard, moustache, brows, lashes, grey
uniform vec2 hairWarm;
uniform vec2 hairTips;
uniform vec2 hairVary;
uniform float hairGreyTone;
varying float vHairGrey;
uniform float hairFlowMix;
uniform float hairSpecWidth;
varying vec3 vHairFlow;
varying float vHairLash;
varying float vHairLow;
${HAIR_CLIP_PARS}
float hairG(float b, float x) { return exp(-0.5 * x * x / (b * b)) / (2.5066 * b); }
float hairF(float c) { float m = 1.0 - c; return 0.046 + 0.954 * m * m * m * m * m; }
// fibre colour from melanin (Chiang et al. 2016: absorption sigma_a = e (0.419, 0.697, 1.37) + p (0.187, 0.4, 1.05) per
// unit concentration; colour <-> sigma_a by their inversion at roughness 0.3)
vec3 hairMelaninColour(vec2 m) { return exp(-5.888 * sqrt(m.x * vec3(0.419, 0.697, 1.37) + m.y * vec3(0.187, 0.4, 1.05))); }`,
      )
      .replace(
        '#include <alphatest_fragment>',
        `${HAIR_CLIP}
#ifdef USE_MAP
// shaved: the beard and moustache cards (atlas columns 10-13, and the grey beard strands low in column 15)
if (hairShaved > 0.5 && ((vMapUv.x >= 0.625 && vMapUv.x < 0.875) || (vMapUv.x >= 0.9375 && vMapUv.y < 0.5))) discard;
#endif
#if defined(USE_MAP) && defined(HAIR_MELANIN)
{
  // neutral vertex colours (head-owyn-a8+): the colour is the region's melanin; the texel and vertex colour only
  // carry per-strand brightness and root darkening. The atlas's own grey strands (column 13, column 15 rows 2-3) are
  // beard hair like the rest: grey comes in patches (src/hairlook.ts), the same for neighbouring cards
  int col = int(vMapUv.x * 16.0);
  int region = col < 10 ? 0 : col == 12 ? 2 : col < 14 ? 1 : col == 14 ? 3 : vMapUv.y >= 0.5 ? 4 : 1;
  vec3 tx = sampledDiffuseColor.rgb;
  float tl = dot(tx, vec3(0.2126, 0.7152, 0.0722));
  vec2 mel = hairMel[0];
  for (int k = 1; k < 5; k++) if (k == region) mel = hairMel[k];
  vec3 c = hairMelaninColour(mel);
  float lumV = 1.0;
#ifdef USE_COLOR
  lumV = dot(vColor.rgb, vec3(0.2126, 0.7152, 0.0722));
#endif
  float shade = (col == 13 || (col == 15 && region == 1) ? 1.0 : clamp(tl / 0.85, 0.0, 1.2)) * lumV;
  if (region < 3) {
    // light scattered between fibres is less saturated than one fibre's colour; HAIR_ASH as measured on his head
    c = max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, region == 0 ? ${HAIR_ASH} * hairWarm.x : hairWarm.y), 0.0);
    c = mix(c, hairMelaninColour(hairMel[5]) * 0.8 * hairGreyTone, vHairGrey);
    shade = pow(max(shade, 1e-3), region == 0 ? hairVary.x : hairVary.y);
    shade *= max(1.0 + (region == 0 ? hairTips.x : hairTips.y) * (1.6 * (1.0 - fract(4.0 * vMapUv.y)) - 0.8), 0.05);
  }
  // greasy, matted: darker, in clumps across the card
  shade *= mix(1.0, 0.35 + 0.45 * step(0.5, fract(sin(floor(vMapUv.x * 96.0) * 12.99) * 43758.5)), hairGrease);
  diffuseColor.rgb = c * shade;
}
#endif
#ifdef USE_MAP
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
  // Marschner-style strand scattering (Karis 2016's fit of R / TT / TRT, plus his multiple-scattering diffuse):
  // R is an untinted, root-shifted highlight; TT forward scattering when backlit, tinted by the fibre's absorption;
  // TRT the tinted secondary shifted toward the tip; per-strand shift/roughness jitter from the texel luminance.
  float along = 1.0 - fract(4.0 * vMapUv.y);
  float strandRegion = vMapUv.x < 0.875 ? 1.0 : 0.4 - 0.3 * vHairLash;   // brows/lashes: weaker sheen (lashes: thin, else silvery)
  // strand tangent (root -> tip) from screen-space derivatives of position and UV
  vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
  vec2 dux = dFdx(vMapUv), duy = dFdy(vMapUv);
  float det = dux.x * duy.y - dux.y * duy.x;
  vec3 Ts = -(dpy * dux.x - dpx * duy.x) * sign(det);
  // the cards' normals are the scalp's: the same on both faces (three flips them for back faces of double-sided
  // materials, which made every card seen from behind shade as its own dark or bright chip)
  vec3 Nh = normalize(normal) * faceDirection;
  // strand direction: mostly the smooth flow field (continuous across cards), a little of the card's own
  vec3 Tf = normalize(vHairFlow);
  Ts = normalize(Ts + 1e-6);
  vec3 T = normalize(mix(Tf, Ts * sign(dot(Ts, Tf) + 1e-4), hairFlowMix));
  T = normalize(T - Nh * dot(T, Nh) * 0.5 + 1e-6);
  vec3 Vv = normalize(vViewPosition);
  float jit = (dot(sampledDiffuseColor.rgb, vec3(0.333)) - 0.8);
  vec3 albedo = clamp(diffuseColor.rgb, 0.0, 0.99);
  float rough = clamp(0.32 + 0.08 * jit, 0.2, 0.5);
  float shift = 0.035 + 0.02 * jit;
  // longitudinal widths widened for cards (specular anti-aliasing): the tangent spread inside a pixel and between
  // neighbouring cards (hairSpecWidth, rad) adds in quadrature, so a card's highlight never reads as its own glint
  vec3 dT = fwidth(T);
  float wide = hairSpecWidth * hairSpecWidth + 0.5 * dot(dT, dT);
  float B0 = sqrt(rough * rough * rough * rough + wide), B1 = sqrt(0.25 * rough * rough * rough * rough + wide), B2 = sqrt(4.0 * rough * rough * rough * rough + wide);
  float ao = mix(0.7, 1.0, smoothstep(0.0, 0.6, along));
  vec3 spec = vec3(0.0), diff = vec3(0.0);
  float sinV = clamp(dot(T, Vv), -1.0, 1.0);
  vec3 Vp = Vv - sinV * T;
  float luma = max(dot(albedo, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
  // the volume's normal (the card's, mostly) bent a little toward the view: lit hair masses keep their shape
  vec3 Nm = normalize(0.75 * Nh + 0.25 * normalize(Vv - T * sinV + 1e-5));
  for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
    vec3 Ld = directionalLights[i].direction;
    vec3 Lc = directionalLights[i].color;
    float sinL = clamp(dot(T, Ld), -1.0, 1.0);
    vec3 Lp = Ld - sinL * T;
    float cosPhi = dot(Lp, Vp) * inversesqrt(dot(Lp, Lp) * dot(Vp, Vp) + 1e-4);
    float cosHalfPhi = sqrt(clamp(0.5 + 0.5 * cosPhi, 0.0, 1.0));
    float cosThD = cos(0.5 * abs(asin(sinV) - asin(sinL)));
    float sinSum = sinL + sinV;
    // R
    float mR = hairG(B0 * 1.4142 * cosThD, sinSum + 2.0 * shift);
    float fR = hairF(sqrt(clamp(0.5 + 0.5 * dot(Vv, Ld), 0.0, 1.0)));
    spec += Lc * (mR * 0.25 * cosHalfPhi * fR);
    // TT
    float a = 1.0 / (1.19 / cosThD + 0.36 * cosThD);
    float h = cosHalfPhi * (1.0 + a * (0.6 - 0.8 * cosPhi));
    float f = hairF(cosThD * sqrt(clamp(1.0 - h * h, 0.0, 1.0)));
    vec3 tTT = pow(albedo, vec3(0.5 * sqrt(max(1.0 - h * h * a * a, 0.0)) / cosThD));
    float mTT = hairG(B1, sinSum - shift);
    spec += Lc * (mTT * exp(-3.65 * cosPhi - 3.98) * (1.0 - f) * (1.0 - f)) * tTT;
    // TRT
    float fT = hairF(cosThD * 0.5);
    vec3 tTRT = pow(albedo, vec3(0.8 / cosThD));
    float mTRT = hairG(B2, sinSum - 4.0 * shift);
    spec += Lc * (mTRT * exp(17.0 * cosPhi - 16.78) * (1.0 - fT) * (1.0 - fT) * fT) * tTRT;
    // multiple scattering: wrapped Lambert on the bent normal with Kajiya's tangent falloff, a little more saturated
    // than the fibre colour
    float kd = 1.0 - abs(sinL);
    float nl = clamp((dot(Nm, Ld) + 0.3) / 1.3, 0.0, 1.0);
    diff += Lc * albedo * RECIPROCAL_PI * nl * mix(1.0, kd, 0.33) * mix(vec3(1.0), albedo / luma, 0.25) * hairScatter;
  }
  // lit from the side the card faces or not, the strands scatter the same: the card normal no longer gates them
  reflectedLight.directSpecular = spec * ao * ao * strandRegion * hairSpec * (1.0 + 1.5 * hairGrease);
  reflectedLight.directDiffuse = diff * ao;
  reflectedLight.indirectDiffuse *= ao;
}
#endif`,
      );
  };
  m.needsUpdate = true;
}
