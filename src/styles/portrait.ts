// State portrait (docs/architecture/style-shaders.md): enamel-smooth court painting with the oil filter at a small
// radius, richer reds and golds, a soft vignette and fine craquelure fixed to the screen (cells after Worley 1996),
// none across the face.
import * as THREE from 'three';
import type { Tier } from '../skin';
import type { StyleFrame, StylePass } from './index';
import { noiseTexture, pass, PICTURE, Screen } from './common';
import { qualityFor, strokes } from './oil';

const PORTRAIT = /* glsl */ `
varying vec2 vUv;
uniform float uMix;
uniform sampler2D tPaint, tNoise;
${PICTURE}
void main() {
  float face = faceMask(vUv), eyes = featureMask(vUv);
  vec3 original = picture(vUv);
  vec3 c = original;
#ifdef PAINTED
  c = mix(texture2D(tPaint, vUv).rgb, original, max(0.85 * eyes, 0.35 * face));
#endif
  // deep shadows, warm lights, crimson and gold held, greens and blues quietened
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.4 * (1.0 - eyes));
  float l = luma(c);
  float warm = clamp((c.r - c.b) * 3.0, 0.0, 1.0);
  c = mix(vec3(l), c, mix(0.85, 1.35, warm));
  c *= mix(vec3(1.02, 0.97, 0.92), vec3(1.07, 1.01, 0.88), smoothstep(0.2, 0.8, l));
#ifdef PAINTED
  // craquelure: the borders between cells of a jittered grid
  float unit = max(1.0, uSize.y / 800.0);
  vec2 p = gl_FragCoord.xy / (unit * 17.0);
  p += (texture2D(tNoise, p / 40.0).ba - 0.5) * 0.9;
  vec2 cell = floor(p);
  float near = 8.0, next = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 other = cell + vec2(float(x), float(y));
    vec2 centre = other + texture2D(tNoise, (mod(other, 128.0) + 0.5) / 128.0).rg;
    float d = length(p - centre);
    if (d < near) { next = near; near = d; } else if (d < next) next = d;
  }
  float crack = 1.0 - smoothstep(0.02, 0.1, next - near);
  float shown = crack * (1.0 - face) * (1.0 - eyes);
  c = c * (1.0 - 0.22 * shown) + 0.025 * shown;
#endif
  float edge = length((vUv - vec2(0.5, 0.54)) * vec2(1.2, 1.0));
  c *= 1.0 - 0.5 * smoothstep(0.3, 0.75, edge) * (1.0 - face);
  gl_FragColor = faded(vUv, c, uMix);
}`;

export async function portrait(renderer: THREE.WebGLRenderer, tier: Tier): Promise<StylePass> {
  const screen = new Screen(renderer);
  const noise = noiseTexture(128, 53);
  const filter = strokes(screen, noise);
  const uniforms = { ...screen.picture, uMix: { value: 0 }, tPaint: { value: filter.texture }, tNoise: { value: noise } };
  const full = pass('portrait', PORTRAIT, uniforms, { PAINTED: 1 }), plain = pass('portrait', PORTRAIT, uniforms);
  await screen.compile([...filter.materials(tier), full, plain]);
  return {
    render(f: StyleFrame) {
      const size = screen.grab(f.mask);
      uniforms.uMix.value = f.mix;
      if (!filter.ok || f.level === 'grade' || f.level === 'off') return screen.draw(plain, null);
      filter.run(qualityFor(f.level, f.tier), size, (h) => Math.max(2, h * 0.004));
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
