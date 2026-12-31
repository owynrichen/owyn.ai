// Charcoal and graphite (docs/architecture/style-shaders.md): lines where a fine blur of the picture is darker than a
// broader one (a difference of Gaussians, after XDoG: Winnemöller et al. 2012; written here from the paper), tone as
// two layers of hatching from fixed noise, on warm paper. Paper and hatching are fixed to the screen.
import type * as THREE from 'three';
import type { StylePass } from './index';
import { noiseTexture, PICTURE, Screen } from './common';
import { finished } from './soft';

const SKETCH = /* glsl */ `
varying vec2 vUv;
uniform float uMix;
uniform sampler2D tSoft0, tSoft1, tNoise;
${PICTURE}
// long thin streaks of noise along (c, s)
float hatch(vec2 p, vec2 along, float thread) {
  vec2 q = vec2(dot(p, vec2(-along.y, along.x)), dot(p, along));
  float n = texture2D(tNoise, q / (vec2(1.6, 22.0) * thread * 128.0)).r;
  return smoothstep(0.34, 0.66, n);
}
void main() {
  float face = faceMask(vUv), eyes = featureMask(vUv);
  vec3 original = picture(vUv);
  float l = luma(original), line = 0.0, tone = l;
#ifdef SOFT
  float fine = luma(texture2D(tSoft0, vUv).rgb), broad = luma(texture2D(tSoft1, vUv).rgb);
  // the darker side of an edge, against its own brightness, so lines in shadow are drawn too
  line = smoothstep(0.015, 0.11, (broad - fine) / (broad + 0.12)) * (1.0 - 0.25 * face * (1.0 - eyes));
  tone = mix(mix(fine, broad, 0.4), l, 0.35 + 0.55 * eyes);
#endif
  // lifted, as the rooms are dark, and the face more
  float dark = 1.0 - pow(clamp(tone, 0.0, 1.0), 0.62 - 0.12 * face);
  dark = mix(dark, smoothstep(0.1, 0.95, dark), 0.5);
  float thread = max(1.0, uSize.y / 800.0);
  vec2 p = gl_FragCoord.xy;
  float first = hatch(p, vec2(0.707, 0.707), thread), second = hatch(p, vec2(0.906, -0.423), thread);
  float shade = dark * (0.5 + 0.75 * first) + smoothstep(0.45, 0.85, dark) * second * 0.35;
  // the eyes and lips keep their own tones
  shade = mix(shade, dark * 1.05, 0.75 * eyes) * (1.0 - 0.18 * face);
  float ink = clamp(shade * 0.88 + line * 0.85, 0.0, 1.0);
  float tooth = texture2D(tNoise, p / (thread * 1.4 * 128.0)).g - 0.5;
  vec3 paper = vec3(0.93, 0.9, 0.83) + tooth * 0.09;
  vec3 c = mix(paper, vec3(0.13, 0.12, 0.12), clamp(ink + tooth * 0.3 * ink, 0.0, 1.0));
  gl_FragColor = faded(vUv, c, uMix);
}`;

export function sketch(renderer: THREE.WebGLRenderer): Promise<StylePass> {
  const noise = noiseTexture(128, 23);
  return finished(new Screen(renderer), 'sketch', SKETCH, { tNoise: { value: noise } }, [1, 3.2], [noise]);
}
