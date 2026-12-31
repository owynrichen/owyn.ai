// 1920s silent film (docs/architecture/style-shaders.md): one pass to a faintly sepia black and white with grain, a soft
// vignette, a little weave in the gate and a gentle flicker. The flicker is two slow waves, under 3 a second and 2 % of
// brightness (WCAG 2.3.1); with reduced motion nothing moves.
import * as THREE from 'three';
import type { StyleFrame, StylePass } from './index';
import { noiseTexture, pass, PICTURE, Screen } from './common';

const FILM = /* glsl */ `
varying vec2 vUv;
uniform float uMix, uFlicker;
uniform vec2 uWeave, uGrain;
uniform sampler2D tNoise;
${PICTURE}
void main() {
  float face = faceMask(vUv);
  vec3 c = picture(vUv + uWeave);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  // orthochromatic film: a little harder, lifted blacks
  l = mix(l, l * l * (3.0 - 2.0 * l), 0.45) * 0.94 + 0.03;
  vec3 film = l * mix(vec3(1.0), vec3(1.12, 1.0, 0.82), 0.6);
  float thread = max(1.0, uSize.y / 700.0);
  float grain = texture2D(tNoise, gl_FragCoord.xy / (thread * 128.0) + uGrain).r - 0.5;
  film += grain * 0.12 * (1.0 - 0.6 * face) * (1.0 - l * 0.5);
  float edge = length((vUv - 0.5) * vec2(1.25, 1.1));
  film *= (1.0 - 0.6 * smoothstep(0.35, 0.85, edge)) * uFlicker;
  vec4 was = texture2D(tScene, vUv);
  gl_FragColor = vec4(mix(was.rgb, clamp(film, 0.0, 1.0), uMix), mix(was.a, 1.0, uMix));
}`;

/** grain moves at a silent film's rate */
const FRAMES_A_SECOND = 16;

export async function silent(renderer: THREE.WebGLRenderer): Promise<StylePass> {
  const screen = new Screen(renderer);
  const noise = noiseTexture(128, 11);
  const uniforms = { ...screen.picture, uMix: { value: 0 }, uFlicker: { value: 1 }, uWeave: { value: new THREE.Vector2() }, uGrain: { value: new THREE.Vector2() }, tNoise: { value: noise } };
  const film = pass(FILM, uniforms);
  await screen.compile([film]);
  return {
    render(f: StyleFrame) {
      screen.grab(f.mask);
      uniforms.uMix.value = f.mix;
      const t = f.still ? 0 : f.time;
      uniforms.uFlicker.value = f.still ? 1 : 1 + 0.012 * Math.sin(t * 2 * Math.PI * 1.3) + 0.008 * Math.sin(t * 2 * Math.PI * 2.3);
      uniforms.uWeave.value.set(f.still ? 0 : 0.0008 * Math.sin(t * 7.1), f.still ? 0 : 0.0012 * Math.sin(t * 5.3));
      const n = Math.floor(t * FRAMES_A_SECOND);
      // a fixed walk over the noise, not a new pattern
      uniforms.uGrain.value.set((n * 0.618) % 1, (n * 0.414) % 1);
      screen.draw(film, null);
    },
    dispose() {
      film.dispose();
      noise.dispose();
      screen.dispose();
    },
  };
}
