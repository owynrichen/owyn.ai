// Comic (docs/architecture/style-shaders.md): soft cel bands of the smoothed picture, black outlines where it changes
// sharply and a dot screen, fixed to the screen, in the shadows. Every step is a ramp, so nothing jumps.
import type * as THREE from 'three';
import type { StylePass } from './index';
import { PICTURE, Screen } from './common';
import { finished } from './soft';

const COMIC = /* glsl */ `
varying vec2 vUv;
uniform float uMix;
uniform sampler2D tSoft0;
${PICTURE}
void main() {
  float face = faceMask(vUv), eyes = featureMask(vUv);
  vec3 original = picture(vUv);
  vec3 c = original;
  float line = 0.0;
#ifdef SOFT
  c = mix(texture2D(tSoft0, vUv).rgb, original, max(0.7 * eyes, 0.2 * face));
  vec2 t = vec2(max(1.0, uSize.y / 600.0)) / uSize;
  float gx = 0.0, gy = 0.0;
  for (int i = -1; i <= 1; i++) {
    float w = i == 0 ? 2.0 : 1.0;
    gx += w * (luma(texture2D(tSoft0, vUv + vec2(1.0, float(i)) * t).rgb) - luma(texture2D(tSoft0, vUv + vec2(-1.0, float(i)) * t).rgb));
    gy += w * (luma(texture2D(tSoft0, vUv + vec2(float(i), 1.0) * t).rgb) - luma(texture2D(tSoft0, vUv + vec2(float(i), -1.0) * t).rgb));
  }
  // a higher bar inside the face, so only the lids, nostrils and lips are inked
  line = smoothstep(0.2 + 0.12 * face, 0.44 + 0.12 * face, length(vec2(gx, gy))) * (1.0 - 0.45 * eyes);
#endif
  float l = luma(c);
  float x = pow(l, 0.85) * 4.0 + 0.5;
  float band = (floor(x) + smoothstep(0.3, 0.7, fract(x)) - 0.5) / 4.0;
  vec3 flat3 = c * ((band * 1.12 + 0.03) / max(l, 0.03));
  flat3 = mix(vec3(luma(flat3)), flat3, 1.3);
  flat3 = mix(flat3, original * 1.1, 0.5 * eyes);
  // dots on a screen turned 45 degrees, bigger the darker it is
  float cell = max(4.0, uSize.y / 110.0) * (1.0 - 0.35 * face);
  vec2 g = gl_FragCoord.xy / cell;
  vec2 r = vec2(g.x + g.y, g.y - g.x) * 0.7071;
  float dark = clamp((0.42 - l) * 2.2, 0.0, 1.0);
  float dots = (1.0 - smoothstep(-0.12, 0.12, length(fract(r) - 0.5) - 0.55 * sqrt(dark))) * step(0.001, dark);
  flat3 *= 1.0 - 0.55 * dots * (1.0 - eyes) * (1.0 - 0.4 * face);
  flat3 = mix(flat3, vec3(0.03, 0.02, 0.03), line);
  gl_FragColor = faded(vUv, flat3, uMix);
}`;

export const comic = (renderer: THREE.WebGLRenderer): Promise<StylePass> => finished(new Screen(renderer), 'comic', COMIC, {}, [1.6]);
