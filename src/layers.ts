// Overlays on his skin, hair and clothes (docs/architecture/client.md § Skin overlays): face paint, dirt, sweat, greasy
// hair, grimy cloth and a clown's nose. Two small mask textures are drawn here from shapes in face mm (no image of him)
// and sampled in the skin shader by each point's place at rest, so they stay on the skin through every face key. They only
// blend over what is there: his own textures are never changed.
import * as THREE from 'three';
import catalogue from '../config/wardrobe.json';

export const LAYER_KEYS = ['facepaint', 'rednose', 'soot', 'sweat', 'greasyhair', 'clothesgrime', 'paintbeard'] as const;
export type LayerKey = (typeof LAYER_KEYS)[number];
export type Layers = Record<LayerKey, number>;
export const NO_LAYERS: Readonly<Layers> = { facepaint: 0, rednose: 0, soot: 0, sweat: 0, greasyhair: 0, clothesgrime: 0, paintbeard: 0 };

export const OUTFIT_LAYERS = Object.fromEntries(Object.entries(catalogue.outfit).map(([k, o]) => [k, (o as { layers?: Partial<Layers> }).layers ?? {}]));
export const ROOM_LAYERS = catalogue.roomLayers as Record<string, Partial<Layers>>;

/** An explicit value wins (0 too), then the outfit's own, then the room's, else nothing. */
export function chooseLayers(chosen: Partial<Record<LayerKey, number | null>>, outfit: string, room: string | null | undefined): Layers {
  const out = { ...NO_LAYERS };
  for (const k of LAYER_KEYS) {
    const v = chosen[k] ?? OUTFIT_LAYERS[outfit]?.[k] ?? (room ? ROOM_LAYERS[room]?.[k] : undefined) ?? 0;
    out[k] = Math.min(1, Math.max(0, v));
  }
  return out;
}

// ---- the masks -----------------------------------------------------------------------------------------------

/** face mm (eyes 60 mm apart, from between them) the masks cover: x to both sides, y from LOW to HIGH */
export const MASK = { x: 80, low: -130, high: 80 };

export type Lips = { x: number; y: number };

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** 1 inside (d < 0), 0 outside, soft over `soft` mm */
const fill = (d: number, soft = 1) => 1 - smooth(-soft, soft, d);
const ellipse = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);
function segment(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}
const wobble = (x: number, y: number) => Math.sin(x * 0.31 + Math.sin(y * 0.23)) * Math.sin(y * 0.29 + x * 0.11);

/** Clown face paint at a place: [white base, red, black, blue], 0..1 each. `lips`: half width of the mouth and its height. */
export function paintAt(x: number, y: number, lips: Lips): [number, number, number, number] {
  const ax = Math.abs(x);
  const white = fill(ellipse(x, y, 0, -20, 66, 90) + 2 * wobble(x, y), 2.5);
  // the smile: far wider than his mouth, its ends curling up; it lies over the lips and stretches with them
  const half = lips.x * 1.75;
  const t = Math.min(1, ax / half);
  const mid = lips.y + 17 * t ** 3;
  const thick = 12.5 * Math.sqrt(Math.max(0, 1 - t ** 4));
  const dSmile = Math.max(Math.abs(y - mid) - thick, ax - half);
  const red = Math.max(fill(dSmile), 0.6 * fill(ellipse(ax, y, 45, -30, 12, 10), 4));
  let black = 0.9 * fill(Math.abs(dSmile - 1.2) - 1.1) * smooth(0.0, 0.4, thick / 12.5);
  // arched brows, drawn well above his own
  const brow = Math.min(segment(ax, y, 13, 24, 25, 37), segment(ax, y, 25, 37, 37, 38), segment(ax, y, 37, 38, 50, 24));
  black = Math.max(black, fill(brow - 2.4));
  // a tall diamond over and under each eye
  const dx = Math.abs(ax - 30);
  const diamond = Math.max(
    fill((dx / 8 + Math.abs(y - 17) / 11 - 1) * 6),
    fill((dx / 7 + Math.abs(y + 19) / 14 - 1) * 6),
  );
  return [white, red, black, diamond * (1 - black)];
}

/** Dirt at a place: [soot smudges, where sweat stands, 0, 0]. */
export function grimeAt(x: number, y: number): [number, number, number, number] {
  const blob = (cx: number, cy: number, rx: number, ry: number, k: number) => k * fill(ellipse(x + 3 * wobble(x + cy, y), y + 3 * wobble(y, x + cx), cx, cy, rx, ry), Math.min(rx, ry) * 0.8);
  const soot = Math.max(
    blob(-38, -28, 17, 9, 1), blob(43, -20, 11, 8, 0.8), blob(-16, 46, 26, 10, 0.9), blob(30, 33, 14, 9, 0.7),
    blob(5, -20, 6, 15, 0.55), blob(9, -88, 18, 10, 0.7), blob(-52, -60, 12, 18, 0.6), blob(55, -55, 10, 14, 0.5),
  );
  const sweat = Math.max(blob(0, 45, 45, 22, 1), blob(0, -25, 11, 22, 0.9), blob(-38, -20, 18, 11, 0.8), blob(38, -20, 18, 11, 0.8), blob(0, -52, 18, 6, 0.7), blob(0, -95, 17, 10, 0.5));
  return [soot, sweat, 0, 0];
}

/** An RGBA8 mask of `at` over MASK. Row 0 is the bottom. */
export function rasterise(size: number, at: (x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8Array(size * size * 4);
  for (let v = 0; v < size; v++) {
    const y = MASK.low + ((v + 0.5) / size) * (MASK.high - MASK.low);
    for (let u = 0; u < size; u++) {
      const x = ((u + 0.5) / size) * 2 * MASK.x - MASK.x;
      at(x, y).forEach((c, i) => (data[4 * (v * size + u) + i] = Math.round(c * 255)));
    }
  }
  return data;
}

function maskTexture(data: Uint8Array, size: number) {
  const t = new THREE.DataTexture(data, size, size);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** What the skin shader reads, shared by the head's and the body's material, so intensities change without a rebuild. */
export const layerUniforms = () => ({
  layerPaint: { value: null as THREE.Texture | null },
  layerGrime: { value: null as THREE.Texture | null },
  /** facepaint, soot, sweat */
  layerAmount: { value: new THREE.Vector3() },
  /** the mouth: half width, height, the lips' front (face mm) */
  layerLips: { value: new THREE.Vector3(28, -66, 0) },
});
export type LayerUniforms = ReturnType<typeof layerUniforms>;

export const skinLayered = (l: Layers) => l.facepaint > 0 || l.soot > 0 || l.sweat > 0;

/** Draws the masks for a head's mouth, once per head; `z`: the front of the lips. */
export function fillMasks(u: LayerUniforms, lips: Lips & { z: number }) {
  u.layerPaint.value?.dispose();
  u.layerGrime.value?.dispose();
  u.layerPaint.value = maskTexture(rasterise(512, (x, y) => paintAt(x, y, lips)), 512);
  u.layerGrime.value = maskTexture(rasterise(256, grimeAt), 256);
  u.layerLips.value.set(lips.x, lips.y, lips.z);
}

export const setSkinLayers = (u: LayerUniforms, l: Layers) => void u.layerAmount.value.set(l.facepaint, l.soot, l.sweat);

// ---- the shader ----------------------------------------------------------------------------------------------

/** `position` is the point at rest: the face keys and the skeleton move it, the mask stays on it. */
export const LAYER_VERTEX_PARS = 'varying vec3 vLayerRest;';
export const LAYER_VERTEX = 'vLayerRest = position;';

export const NOISE_GLSL = /* glsl */ `
float layerHash( vec3 p ) { return fract( sin( dot( p, vec3( 127.1, 311.7, 74.7 ) ) ) * 43758.5453 ); }
float layerNoise( vec3 p ) {
  vec3 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float a = mix( mix( layerHash( i ), layerHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( layerHash( i + vec3( 0, 1, 0 ) ), layerHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y );
  float b = mix( mix( layerHash( i + vec3( 0, 0, 1 ) ), layerHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( layerHash( i + vec3( 0, 1, 1 ) ), layerHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y );
  return mix( a, b, f.z );
}
`;

export const LAYER_PARS = /* glsl */ `
uniform sampler2D layerPaint;
uniform sampler2D layerGrime;
uniform vec3 layerAmount;
uniform vec3 layerLips;
varying vec3 vLayerRest;
float layerDetail = 1.0; // greasepaint fills the pores
vec3 layerBump = vec3( 0.0 );
${NOISE_GLSL}
`;

/** In the surface stage, after wrinkles and the lip line. The body (SKIN_LAYERS_BODY) gets dirt and sweat only. */
export const LAYER_SURFACE = /* glsl */ `
#ifdef SKIN_LAYERS
{
  vec3 mm = ( vLayerRest - skinEyeMid ) / skinIpd * 60.0;
  vec2 muv = vec2( ( mm.x + ${MASK.x.toFixed(1)} ) / ${(2 * MASK.x).toFixed(1)}, ( mm.y - ${MASK.low.toFixed(1)} ) / ${(MASK.high - MASK.low).toFixed(1)} );
  float front = 0.0;
  #ifndef SKIN_LAYERS_BODY
    front = smoothstep( -62.0, -40.0, mm.z );
  #endif
  float fine = layerNoise( mm * 0.9 ), mid = layerNoise( mm * 0.16 ), broad = layerNoise( mm * 0.055 );
  float crease = 1.0 - smoothstep( 0.45, 0.95, vSkinBake.x * skinGroove );
  vec4 grime = texture2D( layerGrime, muv ) * front;
  float soot = layerAmount.y * clamp( grime.r * ( 0.35 + 1.1 * mid ) * ( 0.75 + 0.5 * fine ) + 0.55 * smoothstep( 0.45, 0.8, broad ) * ( 0.5 + mid ) + 0.9 * crease + 0.12, 0.0, 1.0 );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.16, 0.13, 0.11 ), soot * 0.85 );
  roughnessFactor = mix( roughnessFactor, 0.85, soot * 0.7 );
  layerBump = ( vec3( layerNoise( mm * 0.7 + 3.0 ), layerNoise( mm * 0.7 + 17.0 ), layerNoise( mm * 0.7 + 41.0 ) ) - 0.5 ) * 0.12 * soot;
  // sweat and oil: shinier where it stands, with beads
  float wet = layerAmount.z * clamp( max( grime.g, 0.35 ) * ( 0.6 + 0.8 * mid ), 0.0, 1.0 );
  roughnessFactor = mix( roughnessFactor, 0.26, wet * 0.85 );
  float bead = smoothstep( 0.78, 0.9, layerNoise( mm * 0.55 + 9.0 ) ) * wet;
  roughnessFactor = mix( roughnessFactor, 0.12, bead );
  layerBump += ( vec3( layerNoise( mm * 0.55 + 11.0 ), layerNoise( mm * 0.55 + 23.0 ), layerNoise( mm * 0.55 + 31.0 ) ) - 0.5 ) * 0.5 * bead;
  #ifndef SKIN_LAYERS_BODY
    // greasepaint over everything, matte, not quite even; not inside the mouth
    vec4 paint = texture2D( layerPaint, muv ) * front * layerAmount.x;
    float cover = 0.9 + 0.1 * fine;
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.78, 0.77, 0.73 ) * ( 0.95 + 0.07 * mid ), paint.r * cover );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.02, 0.07, 0.5 ), paint.a * cover );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.55, 0.008, 0.012 ), paint.g * cover );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.008 ), paint.b * cover );
    float painted = max( paint.r, max( paint.g, max( paint.b, paint.a ) ) );
    roughnessFactor = mix( roughnessFactor, mix( 0.6, 0.32, max( layerAmount.z, paint.g ) ), painted * 0.85 );
    layerDetail = 1.0 - 0.6 * painted;
  #endif
  roughnessFactor = clamp( roughnessFactor, 0.1, 1.0 );
}
#endif
`;

export const LAYER_NORMAL = /* glsl */ `
#ifdef SKIN_LAYERS
normal = normalize( normal + normalMatrix * layerBump * faceDirection );
#endif
`;

// ---- cloth ---------------------------------------------------------------------------------------------------

/** how dirty the clothes are, for every garment's material */
export const clothGrime = { value: 0 };

/** Dirt on a garment's material, on top of whatever it already does; `scale`: metres per unit of its geometry. */
export function grimy(m: THREE.Material, scale: number) {
  if (m.userData.grimy) return m;
  m.userData.grimy = true;
  m.userData.grime = { amount: clothGrime, scale: scale * 1000 }; // for the node material (src/tsl/layers.ts)
  const prev = m.onBeforeCompile;
  const key = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (s, r) => {
    prev?.call(m, s, r);
    Object.assign(s.uniforms, { clothGrime, clothScale: { value: scale * 1000 } });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrimeAt;\nuniform float clothScale;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrimeAt = position * clothScale;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float clothGrime;\nvarying vec3 vGrimeAt;\n${NOISE_GLSL}`)
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
if ( clothGrime > 0.0 ) {
  float patchy = smoothstep( 0.35, 0.75, layerNoise( vGrimeAt * 0.018 ) * 0.65 + layerNoise( vGrimeAt * 0.07 ) * 0.35 );
  float speck = smoothstep( 0.72, 0.85, layerNoise( vGrimeAt * 0.22 ) );
  float dirt = clothGrime * clamp( 0.2 + 0.8 * patchy + 0.6 * speck, 0.0, 1.0 );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 0.3 + vec3( 0.022, 0.015, 0.008 ), dirt );
  roughnessFactor = mix( roughnessFactor, 1.0, dirt );
}`,
      );
  };
  m.customProgramCacheKey = () => key() + '|grime';
  return m;
}

// ---- the nose ------------------------------------------------------------------------------------------------

/** The tip of the nose in the head mesh's space: the frontmost point near the midline below the eyes. */
export function noseTip(head: THREE.Mesh, eyeMid: THREE.Vector3, ipd: number) {
  const pos = head.geometry.getAttribute('position'), mm = ipd / 60;
  const best = new THREE.Vector3(eyeMid.x, eyeMid.y - 36 * mm, -Infinity), p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    if (Math.abs(p.x - eyeMid.x) < 8 * mm && p.y < eyeMid.y - 20 * mm && p.y > eyeMid.y - 52 * mm && p.z > best.z) best.copy(p);
  }
  if (best.z === -Infinity) best.z = eyeMid.z + 39 * mm;
  return best;
}

/** A glossy red ball over the tip of the nose, `radius` and `at` in the space it is added to. */
export function clownNose(at: THREE.Vector3, radius: number) {
  const nose = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 32, 24),
    new THREE.MeshPhysicalMaterial({ color: 0xc4060c, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 }),
  );
  nose.name = 'clown-nose';
  nose.position.copy(at);
  return nose;
}
