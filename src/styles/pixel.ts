// Pixel art (docs/architecture/style-shaders.md): blocks snapped to a screen grid, a small palette with ordered (Bayer
// 1973) dithering. Blocks are over twice as fine on the face and finest at the eyes and mouth, so lip-sync reads.
import type * as THREE from 'three';
import type { StyleFrame, StylePass } from './index';
import { pass, PICTURE, Screen } from './common';

const PIXEL = /* glsl */ `
varying vec2 vUv;
uniform float uMix;
${PICTURE}
float bayer2(vec2 a) { a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
void main() {
  vec2 frag = vUv * uSize;
  float size = max(4.0, floor(uSize.y / 100.0));
  // whole blocks change size together: the mask is read at the big block's middle
  vec2 mid = (floor(frag / size) + 0.5) * size / uSize;
  if (featureMask(mid) > 0.3) size = max(2.0, floor(size / 4.0));
  else if (faceMask(mid) > 0.4) size = max(2.0, floor(size / 2.0));
  vec2 cell = floor(frag / size);
  vec3 c = picture((cell + 0.5) * size / uSize);
  c = pow(c, vec3(0.9));
  c = mix(vec3(luma(c)), c, 1.25);
  float dither = bayer2(cell * 0.5) * 0.25 + bayer2(cell) - 0.47;
  c = floor(c * 6.0 + 0.5 + dither * 0.5) / 6.0;
  gl_FragColor = faded(vUv, c, uMix);
}`;

export async function pixel(renderer: THREE.WebGLRenderer): Promise<StylePass> {
  const screen = new Screen(renderer);
  const uniforms = { ...screen.picture, uMix: { value: 0 } };
  const blocks = pass('pixel', PIXEL, uniforms);
  await screen.compile([blocks]);
  return {
    render(f: StyleFrame) {
      screen.grab(f.mask);
      uniforms.uMix.value = f.mix;
      screen.draw(blocks, null);
    },
    dispose() {
      blocks.dispose();
      screen.dispose();
    },
  };
}
