// Ink and wash (docs/architecture/style-shaders.md): black brush lines from a difference of blurs (after XDoG), a few
// soft grey washes, and much empty paper. Paper and the washes' ragged borders are fixed to the screen.
import type * as THREE from 'three';
import type { StylePass } from './index';
import { noiseTexture, PICTURE, Screen } from './common';
import { finished } from './soft';

const INK = /* glsl */ `
varying vec2 vUv;
uniform float uMix;
uniform sampler2D tSoft0, tSoft1, tSoft2, tNoise;
${PICTURE}
void main() {
  float face = faceMask(vUv), eyes = featureMask(vUv);
  vec3 original = picture(vUv);
  float l = luma(original), line = 0.0, tone = l;
  float unit = max(1.0, uSize.y / 800.0);
  vec2 px = gl_FragCoord.xy / unit;
#ifdef SOFT
  float fine = luma(texture2D(tSoft0, vUv).rgb), broad = luma(texture2D(tSoft1, vUv).rgb);
  // thinner inside the face, and broken where the brush ran dry
  float dry = texture2D(tNoise, px / 260.0).b - 0.5;
  line = smoothstep(0.03, 0.12, (broad - fine) / (broad + 0.12) + 0.04 * dry * (1.0 - face)) * (1.0 - 0.3 * face * (1.0 - eyes));
  vec2 bleed = (vec2(texture2D(tNoise, px / 900.0).r, texture2D(tNoise, px / 900.0).g) - 0.5) * 12.0 * unit / uSize;
  tone = luma(texture2D(tSoft2, vUv + bleed * (1.0 - face)).rgb);
  tone = mix(tone, l, max(0.8 * eyes, 0.3 * face));
#endif
  float t = pow(clamp(tone, 0.0, 1.0), 0.6 - 0.12 * face);
  // three washes over bare paper, soft-edged
  float wash = 0.24 * (1.0 - smoothstep(0.54, 0.66, t)) + 0.26 * (1.0 - smoothstep(0.34, 0.46, t)) + 0.3 * (1.0 - smoothstep(0.15, 0.27, t));
  wash += 0.1 * (1.0 - t) * face;
  float tooth = texture2D(tNoise, px / 220.0).g - 0.5;
  float pool = texture2D(tNoise, px / 3000.0 + 0.53).a - 0.5;
  wash *= (1.0 + 0.5 * pool + 0.35 * tooth) * (1.0 - 0.3 * face);
  float ink = clamp(max(wash, line), 0.0, 1.0);
  vec3 paper = vec3(0.95, 0.925, 0.87) + tooth * 0.06;
  vec3 c = mix(paper, vec3(0.07, 0.07, 0.09), ink * 0.95);
  c = mix(c, c * (0.55 + original), 0.25 * eyes);
  gl_FragColor = faded(vUv, c, uMix);
}`;

export function ink(renderer: THREE.WebGLRenderer): Promise<StylePass> {
  const noise = noiseTexture(128, 61);
  return finished(new Screen(renderer), 'ink', INK, { tNoise: { value: noise } }, [1.4, 4.2, 5], [noise]);
}
