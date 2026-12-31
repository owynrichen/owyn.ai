// Expression wrinkles for the skin shader (src/skin.ts): forehead lines, the frown between the brows, crow's feet with
// the crease under the eye, and the nasolabial fold with the lines beside the nose. One small height map, drawn here
// from curves at load (nothing photo-derived, no download), seen only as far as the face keys that cause them are on.
import * as THREE from 'three';

/** half extent of the map (mm at 60 mm between the eyes, from the eye midpoint): x to both sides; y from LOW to HIGH */
export const X = 72, LOW = -84, HIGH = 60;
export const SIZE = 512;

type Curve = { pts: Array<[number, number]>; width: number; depth: number; channel: 0 | 1 | 2 | 3 };

/** Where the mouth's corners are, in face mm: the fold ends beside them. */
export type MouthPlace = { x: number; y: number };

/** The wrinkle lines in face mm. Channels: 0 forehead, 1 between the brows, 2 around the eyes, 3 nose and fold.
 * `knot`: the head's frown bunches the skin between the brows (tools/blender/grin_keys.py), and its lines are as deep as his. */
export function wrinkleCurves(mouth: MouthPlace, knot = false): Curve[] {
  const out: Curve[] = [];
  const line = (n: number, f: (t: number) => [number, number], width: number, depth: number, channel: Curve['channel']) =>
    out.push({ pts: Array.from({ length: n + 1 }, (_, i) => f(i / n)), width, depth, channel });
  // forehead: long shallow waves that follow the brows, each a little different; short ones between
  for (const [y, from, to, dy, ph, depth] of [[24, -44, 40, 1.4, 0.3, 0.7], [31, -52, 54, 2, 0, 1], [38.5, -50, 54, 2.2, 0.5, 0.95], [46, -42, 46, 2, 0.9, 0.6], [27.5, 12, 36, 0.8, 2, 0.4], [35, -30, -8, 0.7, 1, 0.4]] as const) {
    line(90, (t) => {
      const x = from + (to - from) * t;
      return [x, y + dy * Math.sin((Math.abs(x) / 21) * Math.PI * 0.5 + ph * 0.4) + 0.5 * Math.sin(x * 0.31 + ph * 5) - 0.0022 * x * x];
    }, 1.8, depth, 0);
  }
  for (const s of [1, -1]) {
    // frown: one line on each side, not quite alike, and the crease across the bridge
    line(24, (t) => [s * (6.2 + 2.6 * t * t + (s > 0 ? 0.5 : 0)), 7 + (knot ? 13 : 17) * t], knot ? 2.3 : 1.9, (s > 0 ? 0.75 : 0.62) * (knot ? 2.6 : 1), 1);
    line(18, (t) => [s * 8 * t, -1 - 1.2 * t * t], knot ? 1.9 : 1.6, knot ? 1 : 0.6, 1);
    // crow's feet, and two creases below the lower lid
    for (const [a, len, y0, d] of [[36, 9, 2.5, 0.2], [13, 13, 0, 0.36], [-9, 12, -3, 0.42], [-31, 10, -6.5, 0.28]] as const) {
      const r = (a * Math.PI) / 180;
      line(26, (t) => [s * (47.5 + len * t * Math.cos(r)), y0 + len * t * Math.sin(r) - 1.5 * t * t], 1.25, d, 2);
    }
    line(40, (t) => [s * (16 + 27 * t), -12.5 - 4.2 * Math.sin(Math.PI * (0.12 + 0.82 * t))], 1.9, 0.65, 2);
    line(34, (t) => [s * (22 + 24 * t), -19 - 3 * Math.sin(Math.PI * (0.2 + 0.7 * t)) + 3 * t], 2, 0.3, 2);
    // the fold from the nostril's wing past the corner of the mouth; lines beside the nose
    line(60, (t) => [s * (18.5 + (mouth.x + 9 - 18.5) * t ** 1.2), -39 + (mouth.y - 5 + 39) * t], 3, 2.3, 3);
    for (const [y, l] of [[-9, 7], [-13.5, 8], [-18, 6.5]] as const) line(16, (t) => [s * (6 + l * t), y - 3.5 * t], 1.7, 0.4, 3);
  }
  return out;
}

/** The height map (mm, negative = groove with raised shoulders), RGBA = the four channels. */
export function wrinkleMap(mouth: MouthPlace, size = SIZE, knot = false): { data: Float32Array; size: number } {
  const data = new Float32Array(size * size * 4);
  const [sx, sy] = [(2 * X) / size, (HIGH - LOW) / size]; // mm per texel
  for (const { pts, width, depth, channel } of wrinkleCurves(mouth, knot)) {
    const reach = 3.2 * width;
    const near = new Map<number, [number, number]>(); // texel -> distance, place along the curve
    pts.forEach(([ax, ay], i) => {
      const [bx, by] = pts[Math.min(i + 1, pts.length - 1)]!;
      const [dx, dy] = [bx - ax, by - ay];
      const l2 = dx * dx + dy * dy || 1;
      const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach + X) / sx)), x1 = Math.min(size - 1, Math.ceil((Math.max(ax, bx) + reach + X) / sx));
      const y0 = Math.max(0, Math.floor((Math.min(ay, by) - reach - LOW) / sy)), y1 = Math.min(size - 1, Math.ceil((Math.max(ay, by) + reach - LOW) / sy));
      for (let v = y0; v <= y1; v++) for (let u = x0; u <= x1; u++) {
        const [px, py] = [(u + 0.5) * sx - X, (v + 0.5) * sy + LOW];
        const k = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
        const d = Math.hypot(px - ax - k * dx, py - ay - k * dy);
        const id = v * size + u;
        if (d < reach && d < (near.get(id)?.[0] ?? Infinity)) near.set(id, [d, (i + k) / (pts.length - 1)]);
      }
    });
    for (const [id, [d, t]] of near) {
      const ends = Math.min(1, 2.6 * t, 2.6 * (1 - t));
      const w = width * (0.6 + 0.4 * ends);
      // sharper at the bottom than at the shoulders, like a crease, not a ditch
      const h = -Math.exp(-((d / w) ** 1.6)) + 0.3 * Math.exp(-(((d - 1.6 * w) / (0.8 * w)) ** 2));
      data[4 * id + channel]! += 0.12 * depth * ends * ends * (3 - 2 * ends) * h;
    }
  }
  return { data, size };
}

/** The mouth's corners from the keys that move the lips; null: the average head. */
export function mouthPlace(head: THREE.Mesh, eyeMid: THREE.Vector3, ipd: number): MouthPlace {
  const pos = head.geometry.getAttribute('position');
  const key = head.geometry.morphAttributes.position?.[head.morphTargetDictionary?.lipClosed ?? -1];
  let x = 0, y = 0, n = 0;
  if (key) for (let i = 0; i < pos.count; i++) {
    if (Math.hypot(key.getX(i), key.getY(i), key.getZ(i)) < (0.2 * ipd) / 60) continue;
    x = Math.max(x, Math.abs(pos.getX(i) - eyeMid.x));
    y += pos.getY(i) - eyeMid.y;
    n++;
  }
  return n ? { x: (60 * x) / ipd, y: (60 * y) / n / ipd } : { x: 28, y: -66 };
}

export function wrinkleTexture(mouth: MouthPlace, knot = false) {
  const { data, size } = wrinkleMap(mouth, SIZE, knot);
  const half = Uint16Array.from(data, (v) => THREE.DataUtils.toHalfFloat(v));
  const t = new THREE.DataTexture(half, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/**
 * What Owyn's face shows at rest: the crow's feet and the fold beside the nose are there before any muscle moves
 * (owyn-vwb.35), the forehead's lines only just. Fractions of the full depth.
 */
export const RESTING = { forehead: 0.1, eyes: 0.35, fold: 0.35 };

/** Relief of the lines around his eyes that the skin image holds, mm per unit of log brightness: at rest, and added when he
 * squeezes them. Measured on lit renders against his photos (docs/art/pipeline.md, head-owyn-b12). */
export const EYE_LINES = { rest: 1.3, squeezed: 0.6 };
const EYE_LINES_REST = EYE_LINES.rest + EYE_LINES.squeezed * RESTING.eyes;

/** Heads whose normal map has these lines (head-owyn-b14 on: only long ones, so pores stay shallow) just deepen them for a squeeze. */
export const BAKED_EYE_LINES = THREE.ShaderChunk.normal_fragment_maps.replace(/mapN\.xy \*= normalScale;/g, 'mapN.xy *= normalScale * ( 1.0 + skinEyeLines );');

const onset = (w: number | undefined, from: number, to: number) => THREE.MathUtils.smoothstep(w ?? 0, from, to);

/** How deep each set of lines is for the face's weights: [outer forehead, frown, eyes, fold] per side, and
 * [inner forehead, nose left, nose right]. A smile's fold is part of the smile, a wide or lifted lip has some of it; the
 * forehead needs the brows well up. Never less than at rest. */
export function wrinkleWeights(w: Record<string, number>, left: THREE.Vector4, right: THREE.Vector4, middle: THREE.Vector3) {
  for (const [s, v] of [['Left', left], ['Right', right]] as const) {
    const eyes = Math.min(1, 0.75 * (w[`eyeSquint${s}`] ?? 0) + 0.75 * (w[`cheekSquint${s}`] ?? 0));
    v.set(Math.max(RESTING.forehead, onset(w[`browOuterUp${s}`], 0.12, 0.9)), onset(w[`browDown${s}`], 0.08, 0.8), Math.max(RESTING.eyes, onset(eyes, 0.08, 0.85)),
      Math.max(RESTING.fold, onset(Math.max(w[`mouthSmile${s}`] ?? 0, 0.7 * (w[`mouthUpperUp${s}`] ?? 0), 0.7 * (w[`noseSneer${s}`] ?? 0), 0.8 * (w.lipSpread ?? 0), 0.7 * (w.lipUpperUp ?? 0)), 0.12, 0.95)));
  }
  middle.set(Math.max(RESTING.forehead, onset(w.browInnerUp, 0.12, 0.9)), onset(w.noseSneerLeft, 0.1, 0.8), onset(w.noseSneerRight, 0.1, 0.8));
}

export const WRINKLE_PARS = /* glsl */ `
uniform sampler2D skinWrinkle;
uniform vec4 skinWrinkleL;
uniform vec4 skinWrinkleR;
uniform vec3 skinWrinkleM;
varying vec3 vSkinRest;
vec2 skinWrinkleSlope = vec2( 0.0 );
float skinEyeLines = 0.0; // depth of the lines around the eyes: face mm per unit of log brightness; baked: times the depth at rest
`;

/** after the skin image's declaration */
export const WRINKLE_LINES = /* glsl */ `
#ifdef USE_MAP
// the skin image's own fine lines as height: a crease is clearly darker than the skin beside it. Broad tone and pores are left out
float skinLineHeight( vec2 uv ) {
  float fine = dot( texture2D( map, uv ).rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  float broad = dot( texture2D( map, uv, 3.5 ).rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  return clamp( log( max( fine, 0.01 ) / max( broad, 0.01 ) ) + 0.05, -0.4, 0.0 );
}
#endif
`;

/** in the surface stage: the slope (used by the normal) and the shade at the bottom of the grooves */
export const WRINKLE_SURFACE = /* glsl */ `
if ( dot( skinWrinkleL + skinWrinkleR, vec4( 1.0 ) ) + skinWrinkleM.x + skinWrinkleM.y + skinWrinkleM.z > 0.001 ) {
  vec3 wp = ( vSkinRest - skinEyeMid ) / skinIpd * 60.0; // mm
  vec2 wuv = vec2( ( wp.x + ${X.toFixed(1)} ) / ${(2 * X).toFixed(1)}, ( wp.y - ${LOW.toFixed(1)} ) / ${(HIGH - LOW).toFixed(1)} );
  if ( wp.z > -25.0 && all( greaterThan( wuv, vec2( 0.0 ) ) ) && all( lessThan( wuv, vec2( 1.0 ) ) ) ) {
    vec4 ww = mix( skinWrinkleR, skinWrinkleL, smoothstep( -6.0, 6.0, wp.x ) );
    ww.x = mix( skinWrinkleM.x, ww.x, smoothstep( 12.0, 34.0, abs( wp.x ) ) );
    ww.w = mix( ww.w, wp.x > 0.0 ? skinWrinkleM.y : skinWrinkleM.z, smoothstep( -32.0, -26.0, wp.y ) );
    // his own lines (owyn-vwb.37): on the lids, under the eyes and out to the crow's feet, not on the lash line or the cheek
    vec2 eyeAt = vec2( ( abs( wp.x ) - 32.0 ) / 32.0, ( wp.y + 1.0 ) / 17.0 );
    skinEyeLines = ( 1.0 - smoothstep( 0.8, 1.15, length( eyeAt ) ) ) * ( 1.0 + 1.4 * smoothstep( 41.0, 50.0, abs( wp.x ) ) )
      * ( ${EYE_LINES.rest.toFixed(2)} + ${EYE_LINES.squeezed.toFixed(2)} * ww.z );
    #ifdef SKIN_EYE_LINES_BAKED
      skinEyeLines = ( 1.0 - smoothstep( 0.8, 1.15, length( eyeAt ) ) ) * ${(EYE_LINES.squeezed / EYE_LINES_REST).toFixed(3)} * ( ww.z - ${RESTING.eyes.toFixed(2)} );
    #endif
    vec2 e = vec2( 1.0 / ${SIZE.toFixed(1)}, 0.0 );
    float w0 = dot( texture2D( skinWrinkle, wuv ), ww );
    float wx = dot( texture2D( skinWrinkle, wuv + e.xy ), ww );
    float wy = dot( texture2D( skinWrinkle, wuv + e.yx ), ww );
    skinWrinkleSlope = vec2( wx - w0, wy - w0 ) / vec2( ${((2 * X) / SIZE).toFixed(5)}, ${((HIGH - LOW) / SIZE).toFixed(5)} );
    skinGroove = 1.0 - 0.4 * smoothstep( 0.0, 0.2, -w0 );
    skinCavity *= skinGroove;
  }
}
`;

export const WRINKLE_NORMAL = /* glsl */ `
normal = normalize( normal - normalMatrix * vec3( skinWrinkleSlope, 0.0 ) * faceDirection );
#if defined( USE_MAP ) && ! defined( SKIN_EYE_LINES_BAKED )
if ( skinEyeLines > 0.001 ) {
  // three's bump mapping (perturbNormalArb), with the height read from the skin image
  vec2 du = dFdx( vMapUv ), dv = dFdy( vMapUv );
  vec3 px = dFdx( - vViewPosition ), py = dFdy( - vViewPosition );
  float h = skinLineHeight( vMapUv );
  // face mm to view units, whatever scale the head is stored and shown at
  float mm = skinIpd / 60.0 * length( px ) / max( length( dFdx( vSkinRest ) ), 1e-9 );
  vec2 dh = skinEyeLines * mm * ( vec2( skinLineHeight( vMapUv + du ), skinLineHeight( vMapUv + dv ) ) - h );
  vec3 r1 = cross( py, normal ), r2 = cross( normal, px );
  float det = dot( px, r1 ) * faceDirection;
  normal = normalize( abs( det ) * normal - sign( det ) * ( dh.x * r1 + dh.y * r2 ) );
}
#endif
`;
