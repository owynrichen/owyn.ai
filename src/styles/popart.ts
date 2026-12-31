// Pop art (docs/architecture/style-shaders.md): flat primaries by brightness and warmth, big screen-fixed dots, solid
// black lines. Dots are much finer on the face, and the eyes and lips keep some of their own shading.
import type * as THREE from 'three';
import type { StylePass } from './index';
import { PICTURE, Screen } from './common';
import { finished } from './soft';

const POP = /* glsl */ `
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
  c = mix(texture2D(tSoft0, vUv).rgb, original, 0.85 * eyes);
  vec2 t = vec2(max(1.0, uSize.y / 550.0)) / uSize;
  float gx = 0.0, gy = 0.0;
  for (int i = -1; i <= 1; i++) {
    float w = i == 0 ? 2.0 : 1.0;
    gx += w * (luma(texture2D(tSoft0, vUv + vec2(1.0, float(i)) * t).rgb) - luma(texture2D(tSoft0, vUv + vec2(-1.0, float(i)) * t).rgb));
    gy += w * (luma(texture2D(tSoft0, vUv + vec2(float(i), 1.0) * t).rgb) - luma(texture2D(tSoft0, vUv + vec2(float(i), -1.0) * t).rgb));
  }
  line = smoothstep(0.18 + 0.12 * face, 0.38 + 0.12 * face, length(vec2(gx, gy))) * (1.0 - 0.5 * eyes);
#endif
  float l = pow(clamp(luma(c), 0.0, 1.0), 0.75);
  float cell = max(9.0, uSize.y / 75.0) * (1.0 - 0.25 * face);
  vec2 g = gl_FragCoord.xy / cell;
  vec2 r = vec2(g.x + g.y, g.y - g.x) * 0.7071;
  float d = length(fract(r) - 0.5);
  // the room: black, blue, red, yellow by brightness, each dotted with the next
  vec3 black = vec3(0.04, 0.03, 0.08), blue = vec3(0.07, 0.25, 0.68), red = vec3(0.87, 0.13, 0.16), yellow = vec3(1.0, 0.84, 0.12), white = vec3(0.98, 0.96, 0.9);
  float x = l * 4.0;
  float fill = fract(x);
  vec3 under = x < 1.0 ? black : x < 2.0 ? blue : x < 3.0 ? red : yellow;
  vec3 over = x < 1.0 ? blue : x < 2.0 ? red : x < 3.0 ? yellow : white;
  float dot1 = 1.0 - smoothstep(-0.07, 0.07, d - 0.68 * sqrt(fill));
  vec3 room = mix(under, over, dot1);
  // skin: white with red dots, darkening to blue
  // his skin lifted, so a shadowed cheek stays skin
  float lit = pow(clamp(luma(c), 0.0, 1.0), 0.45);
  float shade = clamp((0.82 - lit) * 1.5, 0.0, 1.0);
  float dot2 = 1.0 - smoothstep(-0.12, 0.12, d - 0.62 * sqrt(shade));
  vec3 skin = mix(vec3(1.0, 0.86, 0.72), vec3(0.9, 0.25, 0.25), dot2 * step(0.001, shade));
  skin = mix(skin, blue, 1.0 - smoothstep(0.12, 0.24, lit));
  vec3 out3 = mix(room, skin, smoothstep(0.2, 0.5, face));
  // the eyes and lips keep some of their own shape and colour
  out3 = mix(out3, pow(original, vec3(0.55)), 0.65 * eyes);
  out3 = mix(out3, black, line);
  gl_FragColor = faded(vUv, out3, uMix);
}`;

export const popart = (renderer: THREE.WebGLRenderer): Promise<StylePass> => finished(new Screen(renderer), 'popart', POP, {}, [2]);
