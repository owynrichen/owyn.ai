// VHS and CRT (docs/architecture/style-shaders.md): colour bleeding sideways (brightness stays sharp, so features do),
// scanlines, a slight curve and a little tape noise walked at 12 steps a second. No tracking tear and no flicker; with
// reduced motion the noise stands still.
import * as THREE from 'three';
import type { StyleFrame, StylePass } from './index';
import { noiseTexture, pass, PICTURE, Screen } from './common';

const VHS = /* glsl */ `
varying vec2 vUv;
uniform float uMix;
uniform vec2 uNoiseAt;
uniform sampler2D tNoise;
${PICTURE}
void main() {
  float face = faceMask(vUv);
  vec2 q = vUv - 0.5;
  vec2 at = 0.5 + q * (1.0 + 0.045 * dot(q, q) - 0.012);
  float unit = max(1.0, uSize.y / 600.0);
  // each line a little out of place
  float row = floor(vUv.y * uSize.y / (2.0 * unit));
  float jitter = texture2D(tNoise, vec2((mod(row, 128.0) + 0.5) / 128.0, uNoiseAt.y)).r - 0.5;
  at.x += jitter * 1.6 * unit / uSize.x * (1.0 - 0.8 * face);
  float l = luma(picture(at));
  vec3 chroma = vec3(0.0);
  float step1 = 3.0 * unit / uSize.x * (1.0 - 0.4 * face);
  for (int i = 0; i < 5; i++) {
    vec3 s = picture(at + vec2((float(i) - 1.2) * step1, 0.0));
    chroma += (s - luma(s)) * 0.2;
  }
  vec3 c = l + chroma * 1.3;
  c.r += (luma(picture(at + vec2(1.5 * unit / uSize.x, 0.0))) - l) * 0.3 * (1.0 - face);
  c = c * 0.92 + vec3(0.035, 0.03, 0.05);
  float snow = texture2D(tNoise, gl_FragCoord.xy / (vec2(3.0, 1.0) * unit * 128.0) + uNoiseAt).g - 0.5;
  c += snow * 0.1 * (1.0 - 0.5 * face);
  float period = max(3.0, floor(uSize.y / 300.0));
  c *= 1.0 - 0.22 * (1.0 - 0.5 * face) * (0.5 - 0.5 * cos(vUv.y * uSize.y * 6.2831853 / period));
  c *= 1.08 * (1.0 - 0.45 * smoothstep(0.4, 0.75, length(q * vec2(1.1, 1.0))));
  vec2 out2 = abs(at - 0.5);
  c *= 1.0 - step(0.5, max(out2.x, out2.y));
  gl_FragColor = faded(vUv, c, uMix);
}`;

export async function vhs(renderer: THREE.WebGLRenderer): Promise<StylePass> {
  const screen = new Screen(renderer);
  const noise = noiseTexture(128, 67);
  const uniforms = { ...screen.picture, uMix: { value: 0 }, uNoiseAt: { value: new THREE.Vector2() }, tNoise: { value: noise } };
  const tape = pass('vhs', VHS, uniforms);
  await screen.compile([tape]);
  return {
    render(f: StyleFrame) {
      screen.grab(f.mask);
      uniforms.uMix.value = f.mix;
      const n = f.still ? 0 : Math.floor(f.time * 12);
      uniforms.uNoiseAt.value.set((n * 0.618) % 1, (n * 0.414) % 1);
      screen.draw(tape, null);
    },
    dispose() {
      tape.dispose();
      noise.dispose();
      screen.dispose();
    },
  };
}
