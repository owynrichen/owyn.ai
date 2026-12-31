// The Matrix view (owyn-wkk.83): falling green code on a grid fixed to the screen, lit by the picture under each glyph,
// so the face and room are rebuilt from it, with a faint green picture beneath and scanlines. The glyphs are made-up
// 5 x 7 shapes from fixed noise: no font, and nothing that reads as text. Cells are half the size on the face. With
// reduced motion the rain stands still.
import type * as THREE from 'three';
import type { StyleFrame, StylePass } from './index';
import { noiseTexture, pass, PICTURE, Screen } from './common';

const MATRIX = /* glsl */ `
varying vec2 vUv;
uniform float uMix, uTime;
uniform sampler2D tNoise;
${PICTURE}
vec4 fixedAt(vec2 texel) { return texture2D(tNoise, (mod(texel, 128.0) + 0.5) / 128.0); }
void main() {
  float face = faceMask(vUv), eyes = featureMask(vUv);
  vec2 frag = vUv * uSize;
  vec2 size = floor(max(vec2(7.0, 10.0), vec2(0.7, 1.0) * uSize.y / 62.0));
  if (faceMask((floor(frag / size) + 0.5) * size / uSize) > 0.4) size = floor(size * 0.55);
  vec2 cell = floor(frag / size);
  float lum = luma(picture((cell + 0.5) * size / uSize));
  lum = pow(lum, 0.75);
  // one drop a column in a period of its own, falling at its own speed
  vec4 column = fixedAt(vec2(cell.x, size.y));
  float row = floor(uSize.y / size.y) - cell.y + 64.0;
  float period = 18.0 + floor(column.g * 30.0);
  float behind = fract((uTime * (4.0 + 7.0 * column.r) + column.b * period - row) / period) * period;
  float trail = exp(-behind / 8.0);
  float lead = 1.0 - step(1.0, behind);
  // the glyph in this cell, changing now and then, each in its own time
  vec4 own = fixedAt(cell + vec2(37.0, 11.0));
  float which = floor(fixedAt(cell + vec2(floor(uTime * (0.3 + own.r) + own.g * 7.0) * 13.0, 5.0)).r * 24.0);
  vec2 local = fract(frag / size) * vec2(7.0, 9.0) - 1.0;
  float inside = step(0.0, local.x) * step(local.x, 5.0) * step(0.0, local.y) * step(local.y, 7.0);
  vec2 bit = clamp(floor(local), vec2(0.0), vec2(4.0, 6.0));
  float on = step(0.52, fixedAt(vec2(bit.x + which * 5.0, bit.y + 64.0)).g) * inside;
  vec3 green = vec3(0.18, 1.0, 0.38);
  float under = pow(luma(picture(vUv)), 0.9);
  vec3 c = vec3(0.0, 0.025, 0.008) + green * under * (0.3 + 0.3 * face + 0.3 * eyes);
  c += green * on * (0.05 + lum) * (0.2 + 1.2 * trail) * (1.0 - 0.35 * eyes);
  c += vec3(0.55, 0.9, 0.65) * on * lead * (0.2 + 0.6 * lum) * (1.0 - face);
  float line = max(2.0, floor(uSize.y / 420.0));
  c *= 1.0 - 0.18 * step(0.5, fract(frag.y / (line * 2.0)));
  gl_FragColor = faded(vUv, c, uMix);
}`;

export async function matrix(renderer: THREE.WebGLRenderer): Promise<StylePass> {
  const screen = new Screen(renderer);
  const noise = noiseTexture(128, 41);
  const uniforms = { ...screen.picture, uMix: { value: 0 }, uTime: { value: 0 }, tNoise: { value: noise } };
  const rain = pass('matrix', MATRIX, uniforms);
  await screen.compile([rain]);
  return {
    render(f: StyleFrame) {
      screen.grab(f.mask);
      uniforms.uMix.value = f.mix;
      uniforms.uTime.value = f.still ? 3 : f.time;
      screen.draw(rain, null);
    },
    dispose() {
      rain.dispose();
      noise.dispose();
      screen.dispose();
    },
  };
}
