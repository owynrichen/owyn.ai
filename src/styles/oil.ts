// Rembrandt oil (docs/architecture/style-shaders.md): the picture is flattened into directional strokes by an
// anisotropic Kuwahara filter steered by a smoothed structure tensor (Kyprianidis, Kang, Döllner 2009, with polynomial
// sector weights as in Kyprianidis et al. 2010; written here from the papers), given relief and canvas weave, then a
// warm glaze and varnish that falls off into shadow away from the face. Paper, weave and noise are fixed to the screen
// and no frame history is kept, so nothing crawls.
import * as THREE from 'three';
import type { Tier } from '../skin';
import type { Level } from '../style-control';
import type { StyleFrame, StylePass } from './index';
import { fit, noiseTexture, pass, PICTURE, Screen, target } from './common';

/** the filter's size as a share of the canvas's (and at most `most` million pixels), its samples (rings x spokes); aniso 0: round strokes */
type Quality = { scale: number; most: number; rings: number; spokes: number; aniso: number };
const QUALITY: Record<Tier, Quality> = {
  high: { scale: 0.75, most: 1.1, rings: 4, spokes: 16, aniso: 1 },
  mid: { scale: 0.66, most: 0.8, rings: 3, spokes: 16, aniso: 1 },
  low: { scale: 0.5, most: 0.4, rings: 3, spokes: 8, aniso: 0 },
};
export const qualityFor = (level: Level, tier: Tier): Quality => {
  const q = QUALITY[tier];
  return level === 'lite' ? { scale: q.scale * 0.75, most: q.most * 0.55, rings: 2, spokes: Math.min(q.spokes, 8), aniso: q.aniso } : q;
};

export const BASE = /* glsl */ `
varying vec2 vUv;
${PICTURE}
void main() {
  gl_FragColor = vec4(picture(vUv), 1.0);
}`;

const TENSOR = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tBase;
uniform vec2 uTexel;
vec3 at(float x, float y) { return texture2D(tBase, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  vec3 gx = (at(1.0, -1.0) + 2.0 * at(1.0, 0.0) + at(1.0, 1.0) - at(-1.0, -1.0) - 2.0 * at(-1.0, 0.0) - at(-1.0, 1.0)) * 0.25;
  vec3 gy = (at(-1.0, 1.0) + 2.0 * at(0.0, 1.0) + at(1.0, 1.0) - at(-1.0, -1.0) - 2.0 * at(0.0, -1.0) - at(1.0, -1.0)) * 0.25;
  gl_FragColor = vec4(dot(gx, gx), dot(gy, gy), dot(gx, gy), 1.0);
}`;

export const BLUR = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uStep;
void main() {
  vec3 sum = texture2D(tMap, vUv).rgb;
  float total = 1.0;
  for (int i = 1; i <= 4; i++) {
    float w = exp(-float(i * i) / 8.0);
    sum += w * (texture2D(tMap, vUv + uStep * float(i)).rgb + texture2D(tMap, vUv - uStep * float(i)).rgb);
    total += 2.0 * w;
  }
  gl_FragColor = vec4(sum / total, 1.0);
}`;

// colour in rgb, the height of the paint along the stroke in alpha
const PAINT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tBase, tTensor, tNoise;
uniform vec2 uTexel, uFiltered;
uniform float uRadius;
${PICTURE}
void main() {
  vec3 t = texture2D(tTensor, vUv).rgb;
  float s = sqrt((t.x - t.y) * (t.x - t.y) + 4.0 * t.z * t.z);
  float l1 = 0.5 * (t.x + t.y + s), l2 = 0.5 * (t.x + t.y - s);
  vec2 v = vec2(l1 - t.x, -t.z);
  vec2 dir = length(v) > 1e-7 ? normalize(v) : vec2(0.0, 1.0);
  float anisotropy = (l1 + l2) > 1e-6 ? (l1 - l2) / (l1 + l2) : 0.0;

  // shorter strokes on the face, shortest at the eyes and mouth
  float radius = uRadius * (1.0 - 0.6 * faceMask(vUv)) * (1.0 - 0.5 * featureMask(vUv));
  float stretch = 1.0 + float(ANISO) * anisotropy;
  mat2 ellipse = mat2(dir * radius * stretch, vec2(-dir.y, dir.x) * radius / stretch);

  vec4 m[8];
  vec3 q[8];
  vec3 centre = texture2D(tBase, vUv).rgb;
  for (int k = 0; k < 8; k++) {
    m[k] = vec4(centre, 1.0) * 0.375;
    q[k] = centre * centre * 0.375;
  }
  for (int r = 1; r <= RINGS; r++) {
    float rr = float(r) / float(RINGS);
    float g = exp(-1.6 * rr * rr);
    for (int i = 0; i < SPOKES; i++) {
      float a = (float(i) + 0.5 * float(r)) * 6.2831853 / float(SPOKES);
      vec2 u = vec2(cos(a), sin(a));
      vec3 c = texture2D(tBase, vUv + (ellipse * (u * rr)) * uTexel).rgb;
      // eight overlapping sectors weighted by cos^4: a sample's weights always sum to the same
      for (int k = 0; k < 8; k++) {
        float b = float(k) * 0.7853982;
        float w = max(0.0, dot(u, vec2(cos(b), sin(b))));
        w *= w;
        w *= w * g;
        m[k] += vec4(c * w, w);
        q[k] += c * c * w;
      }
    }
  }
  vec4 out4 = vec4(0.0);
  for (int k = 0; k < 8; k++) {
    vec3 mean = m[k].rgb / m[k].w;
    vec3 var = abs(q[k] / m[k].w - mean * mean);
    float sigma = min(var.r + var.g + var.b, 0.2);
    float w = 1.0 / (1.0 + pow(sigma * 500.0, 4.0));
    out4 += vec4(mean * w, w);
  }

  // streaks of fixed noise along the stroke; where the picture is flat they lie on one slant, so direction never flips
  vec2 two = mix(vec2(-0.342, 0.94), vec2(dir.x * dir.x - dir.y * dir.y, 2.0 * dir.x * dir.y), smoothstep(0.15, 0.6, anisotropy));
  float angle = 0.5 * atan(two.y, two.x);
  vec2 along = vec2(cos(angle), sin(angle));
  float cell = max(2.0, uFiltered.y / 260.0);
  vec2 px = vUv * uFiltered;
  float height = 0.0;
  for (int i = -6; i <= 6; i++) height += texture2D(tNoise, (px + along * float(i) * cell * 0.7) / (cell * 128.0)).r;
  gl_FragColor = vec4(out4.rgb / max(out4.w, 1e-6), clamp((height / 13.0 - 0.5) * 2.5 + 0.5, 0.0, 1.0));
}`;

const FINAL = /* glsl */ `
varying vec2 vUv;
uniform float uMix, uBrush;
uniform sampler2D tPaint, tNoise;
${PICTURE}
vec3 grade(vec3 c, float face, float eyes) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 0.92);
  // glaze: shadows toward umber, lights toward an old varnish
  c = mix(c * vec3(1.06, 0.98, 0.86) + vec3(0.022, 0.012, 0.004), c * vec3(1.04, 1.0, 0.84), smoothstep(0.1, 0.7, l));
  // chiaroscuro: a deeper curve, and the light falls away from the face; the eyes' shadows are never crushed
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.35 * (1.0 - eyes));
  float away = length((vUv - uFace.xy) * vec2(uSize.x / uSize.y, 1.0) / vec2(0.55, 0.65));
  return c * (1.0 - 0.42 * smoothstep(0.35, 1.25, away) * (1.0 - face) * max(uFaceWeight, 0.5));
}
void main() {
  float face = faceMask(vUv), eyes = featureMask(vUv);
  vec3 original = picture(vUv);
  vec3 c = original;
#ifdef PAINTED
  vec4 paint = texture2D(tPaint, vUv);
  // the eyes and lips stay nearly as rendered
  c = mix(paint.rgb, original, max(0.8 * eyes, 0.15 * face));
  // relief: lit from the upper left
  vec2 px = vec2(-1.0, 1.0) * max(1.0, uSize.y / 700.0) / uSize;
  float relief = texture2D(tPaint, vUv + px).a - texture2D(tPaint, vUv - px).a;
  float thick = mix(0.08, 1.0, uBrush) * (1.0 - 0.8 * face) * (1.0 - eyes);
  c *= 1.0 + thick * (0.38 * relief + 0.08 * (paint.a - 0.5));
#endif
  c = grade(c, face, eyes);
  // canvas: threads fixed to the screen, broken up by fixed noise
  float thread = max(3.0, uSize.y / 320.0);
  vec2 w = gl_FragCoord.xy * 6.2831853 / thread;
  float grain = texture2D(tNoise, gl_FragCoord.xy / (thread * 0.6 * 128.0)).g - 0.5;
  float weave = 0.5 * (sin(w.x) + sin(w.y)) * 0.6 + grain;
  c *= 1.0 + 0.07 * weave * (1.0 - 0.6 * face) * (1.0 - eyes);
  vec4 was = texture2D(tScene, vUv);
  // a cross-fade that also holds over the CSS backdrop behind a transparent canvas
  gl_FragColor = vec4(mix(was.rgb, clamp(c, 0.0, 1.0), uMix), mix(was.a, 1.0, uMix));
}`;

/**
 * The filter alone: the picture reduced, its structure tensor, then strokes along it, into a target (colour, and the
 * paint's height in alpha). `ok` is false without half-float targets, which the tensor needs (WebGL has them by extension).
 */
export function strokes(screen: Screen, noise: THREE.Texture) {
  const base = target(), tensor = target(THREE.HalfFloatType), blurred = target(THREE.HalfFloatType), painted = target();
  const texel = { value: new THREE.Vector2() }, filtered = { value: new THREE.Vector2(1, 1) }, uRadius = { value: 4 };
  const baseMaterial = pass('base', BASE, screen.picture);
  const tensorMaterial = pass('tensor', TENSOR, { tBase: { value: base.texture }, uTexel: texel });
  const across = pass('blur', BLUR, { tMap: { value: tensor.texture }, uStep: { value: new THREE.Vector2() } });
  const down = pass('blur', BLUR, { tMap: { value: blurred.texture }, uStep: { value: new THREE.Vector2() } });
  const paintUniforms = { ...screen.picture, tBase: { value: base.texture }, tTensor: { value: tensor.texture }, tNoise: { value: noise }, uTexel: texel, uFiltered: filtered, uRadius };
  const paints = new Map<string, THREE.ShaderMaterial>();
  const paintFor = (q: Quality) => {
    const key = `${q.rings}x${q.spokes}x${q.aniso}`;
    if (!paints.has(key)) paints.set(key, pass('paint', PAINT, paintUniforms, { RINGS: q.rings, SPOKES: q.spokes, ANISO: q.aniso }));
    return paints.get(key)!;
  };
  return {
    texture: painted.texture,
    ok: !screen.renderer.extensions || ['EXT_color_buffer_float', 'EXT_color_buffer_half_float'].some((e) => screen.renderer.extensions.has(e)),
    materials: (tier: Tier) => [baseMaterial, tensorMaterial, across, down, paintFor(qualityFor('full', tier))],
    /** `radius`: the strokes' length in the filter's pixels, from its height */
    run(q: Quality, size: THREE.Vector2, radius: (height: number) => number) {
      const scale = Math.min(q.scale, Math.sqrt((q.most * 1e6) / (size.x * size.y)));
      const w = Math.max(1, Math.round(size.x * scale)), h = Math.max(1, Math.round(size.y * scale));
      for (const t of [base, tensor, blurred, painted]) fit(t, w, h);
      texel.value.set(1 / w, 1 / h);
      filtered.value.set(w, h);
      uRadius.value = radius(h);
      screen.draw(baseMaterial, base);
      screen.draw(tensorMaterial, tensor);
      across.uniforms.uStep!.value.set(1.5 / w, 0);
      screen.draw(across, blurred);
      down.uniforms.uStep!.value.set(0, 1.5 / h);
      screen.draw(down, tensor);
      screen.draw(paintFor(q), painted);
    },
    dispose() {
      for (const m of [baseMaterial, tensorMaterial, across, down, ...paints.values()]) m.dispose();
      for (const t of [base, tensor, blurred, painted]) t.dispose();
    },
  };
}

/** `brush`: the style's own strokes (config/styles.json): Rembrandt brushwork 1, old master 0 */
export async function oil(renderer: THREE.WebGLRenderer, tier: Tier, brush = 1): Promise<StylePass> {
  const screen = new Screen(renderer);
  const noise = noiseTexture();
  const filter = strokes(screen, noise);
  const uMix = { value: 0 }, uBrush = { value: 1 };
  const final = { ...screen.picture, uMix, uBrush, tPaint: { value: filter.texture }, tNoise: { value: noise } };
  const withPaint = pass('final', FINAL, final, { PAINTED: 1 }), plain = pass('final', FINAL, final);
  await screen.compile([...filter.materials(tier), withPaint, plain]);
  return {
    render(f: StyleFrame) {
      const size = screen.grab(f.mask);
      uMix.value = f.mix;
      uBrush.value = f.brush ?? brush;
      if (!filter.ok || f.level === 'grade' || f.level === 'off') return screen.draw(plain, null);
      // stroke length with the picture's size, so it looks alike on a phone and a desktop
      filter.run(qualityFor(f.level, f.tier), size, (h) => Math.max(2, h * (0.004 + 0.007 * uBrush.value)));
      screen.draw(withPaint, null);
    },
    dispose() {
      for (const m of [withPaint, plain]) m.dispose();
      filter.dispose();
      noise.dispose();
      screen.dispose();
    },
  };
}
