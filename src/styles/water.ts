// Watercolour (docs/architecture/style-shaders.md): the oil filter's flat shapes as washes, with darker edges where the
// pigment dries, uneven density and granulation, paper, and bare paper at the borders (after Bousseau et al. 2006;
// written here from the paper). All noise is fixed to the screen.
import * as THREE from 'three';
import type { Tier } from '../skin';
import type { StyleFrame, StylePass } from './index';
import { noiseTexture, pass, PICTURE, Screen } from './common';
import { qualityFor, strokes } from './oil';

const WATER = /* glsl */ `
varying vec2 vUv;
uniform float uMix;
uniform sampler2D tPaint, tNoise;
${PICTURE}
void main() {
  float face = faceMask(vUv), eyes = featureMask(vUv);
  vec3 original = picture(vUv);
  float unit = max(1.0, uSize.y / 800.0);
  vec2 px = gl_FragCoord.xy / unit;
  vec3 c = original;
  float edge = 0.0;
#ifdef PAINTED
  // the washes' borders wander over the paper, hardly on the face
  vec2 wander = vec2(texture2D(tNoise, px / 2200.0).r, texture2D(tNoise, px / 2200.0).g) - 0.5;
  wander += 0.35 * (vec2(texture2D(tNoise, px / 700.0).b, texture2D(tNoise, px / 700.0).a) - 0.5);
  vec2 at = vUv + wander * 9.0 * unit / uSize * (1.0 - 0.85 * face) * (1.0 - eyes);
  c = texture2D(tPaint, at).rgb;
  vec2 t = vec2(2.5 * unit) / uSize;
  float gx = luma(texture2D(tPaint, at + vec2(t.x, 0.0)).rgb) - luma(texture2D(tPaint, at - vec2(t.x, 0.0)).rgb);
  float gy = luma(texture2D(tPaint, at + vec2(0.0, t.y)).rgb) - luma(texture2D(tPaint, at - vec2(0.0, t.y)).rgb);
  edge = smoothstep(0.03, 0.28, length(vec2(gx, gy))) * (1.0 - 0.6 * face);
  c = mix(c, original, max(0.75 * eyes, 0.2 * face));
#endif
  // thin washes: the paper shows through, most on skin
  c = pow(clamp(c, 0.0, 1.0), vec3(0.8 - 0.08 * face));
  c = mix(vec3(luma(c)), c, 1.18);
  c = 1.0 - (1.0 - c) * (0.9 - 0.08 * face + 0.1 * eyes);
  // pigment: heavier in places, in the paper's grain and at the edges (density d: c - (c - c*c)(d - 1))
  float pool = texture2D(tNoise, px / 6500.0 + 0.37).r - 0.5;
  float grain = texture2D(tNoise, px / 200.0).g - 0.5;
  float density = 1.0 + ((pool * 1.5 + grain * 0.7) * (1.0 - 0.6 * face) + edge * 1.6) * (1.0 - eyes);
  c = c - (c - c * c) * (density - 1.0);
  c *= 1.0 - 0.22 * edge * (1.0 - eyes);
  float tooth = texture2D(tNoise, px / 330.0 + 0.11).b - 0.5;
  vec3 paper = vec3(0.96, 0.945, 0.9) + tooth * 0.07;
  c *= paper + 0.02;
  // the painting stops short of the paper's edge, raggedly
  float border = length((vUv - 0.5) * vec2(1.15, 1.0)) + (texture2D(tNoise, px / 3500.0 + 0.71).a - 0.5) * 0.22 + grain * 0.05;
  c = mix(c, paper, smoothstep(0.47, 0.6, border) * (1.0 - face));
  gl_FragColor = faded(vUv, c, uMix);
}`;

export async function water(renderer: THREE.WebGLRenderer, tier: Tier): Promise<StylePass> {
  const screen = new Screen(renderer);
  const noise = noiseTexture(128, 31);
  const filter = strokes(screen, noise);
  const uniforms = { ...screen.picture, uMix: { value: 0 }, tPaint: { value: filter.texture }, tNoise: { value: noise } };
  const full = pass('water', WATER, uniforms, { PAINTED: 1 }), plain = pass('water', WATER, uniforms);
  await screen.compile([...filter.materials(tier), full, plain]);
  return {
    render(f: StyleFrame) {
      const size = screen.grab(f.mask);
      uniforms.uMix.value = f.mix;
      if (!filter.ok || f.level === 'grade' || f.level === 'off') return screen.draw(plain, null);
      filter.run(qualityFor(f.level, f.tier), size, (h) => Math.max(3, h * 0.012));
      screen.draw(full, null);
    },
    dispose() {
      full.dispose();
      plain.dispose();
      filter.dispose();
      noise.dispose();
      screen.dispose();
    },
  };
}
