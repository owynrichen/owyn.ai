// 1920s silent film (docs/architecture/style-shaders.md): one pass to a faintly sepia black and white with grain, a heavy
// vignette, scratches and dust, a little weave in the gate and a gentle flicker. The flicker is two slow waves, under 3 a
// second and 2 % of brightness (WCAG 2.3.1); scratches stay for a second or so and the specks are tiny, so nothing of
// any size flashes. With reduced motion nothing moves and there is no dust.
import * as THREE from 'three';
import type { StyleFrame, StylePass } from './index';
import { noiseTexture, pass, PICTURE, Screen } from './common';

const FILM = /* glsl */ `
varying vec2 vUv;
uniform float uMix, uFlicker;
uniform vec2 uWeave, uGrain;
uniform sampler2D tNoise;
uniform vec4 uScratch[SCRATCHES], uSpeck[SPECKS];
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
  film += grain * 0.26 * (1.0 - 0.6 * face) * (1.0 - l * 0.5);
  // scratches (x, half width, lighter or darker, lean) and specks (x, y, radius, lighter or darker), thinner over the
  // face and never over the eyes or mouth
  float keep = (1.0 - 0.65 * face) * (1.0 - featureMask(vUv));
  float px = max(1.0, uSize.y / 900.0);
  for (int i = 0; i < SCRATCHES; i++) {
    vec4 s = uScratch[i];
    float wobble = (texture2D(tNoise, vec2(float(i) * 0.31, vUv.y * 2.0)).g - 0.5) * 1.6 * px / uSize.x;
    float d = abs(vUv.x - s.x - s.w * (vUv.y - 0.5) - wobble) * uSize.x / px;
    float broken = smoothstep(0.25, 0.45, texture2D(tNoise, vec2(float(i) * 0.57, vUv.y * 0.9)).b);
    film += s.z * (1.0 - smoothstep(0.5 * s.y, s.y, d)) * broken * keep;
  }
  for (int i = 0; i < SPECKS; i++) {
    vec4 s = uSpeck[i];
    vec2 d = (vUv - s.xy) * uSize / px;
    float ragged = (texture2D(tNoise, d * 0.02 + s.xy).a - 0.5) * s.z;
    film += s.w * (1.0 - smoothstep(0.6 * s.z, s.z, length(d) + ragged)) * keep;
  }
  float edge = length((vUv - 0.5) * vec2(1.3, 1.15));
  film *= (1.0 - 0.86 * smoothstep(0.26, 0.78, edge) * (1.0 - 0.5 * face)) * uFlicker;
  vec4 was = texture2D(tScene, vUv);
  gl_FragColor = vec4(mix(was.rgb, clamp(film, 0.0, 1.0), uMix), mix(was.a, 1.0, uMix));
}`;

/** grain and dust move at a silent film's rate */
const FRAMES_A_SECOND = 16;
const SCRATCHES = 3, SPECKS = 7;

/** a fixed value in 0..1 for two whole numbers */
const chance = (a: number, b: number) => {
  let h = Math.imul(a + 1, 0x27d4eb2d) ^ Math.imul(b + 1, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};

export type Mark = [number, number, number, number];

/** The scratches and specks on the film at `time` seconds: the same for the same film frame; absent ones are all 0. */
export function dust(time: number): { scratches: Mark[]; specks: Mark[] } {
  const frame = Math.floor(time * FRAMES_A_SECOND);
  const none = (): Mark => [0, 0, 0, 0];
  const scratches = Array.from({ length: SCRATCHES }, (_, i): Mark => {
    // each lasts 1 to 2 s, fading in and out and drifting a little
    const life = FRAMES_A_SECOND + i * 7;
    const at = frame + i * 11, n = Math.floor(at / life), age = (at % life) / life;
    const r = (k: number) => chance(i * 8 + k, n);
    if (r(0) > 0.65) return none();
    const tone = (r(1) < 0.7 ? 0.34 : -0.3) * Math.min(1, 4 * Math.sin(Math.PI * age));
    return [0.04 + 0.92 * r(2) + 0.012 * (age - 0.5) * (r(3) < 0.5 ? -1 : 1), 0.9 + 1.2 * r(4), tone, 0.02 * (r(5) - 0.5)];
  });
  const specks = Array.from({ length: SPECKS }, (_, i): Mark => {
    // a couple of film frames each
    const n = Math.floor((frame + i) / 2);
    const r = (k: number) => chance(100 + i * 8 + k, n);
    if (r(0) > 0.45) return none();
    return [r(1), r(2), 1.5 + 4 * r(3) * r(3), r(4) < 0.75 ? -0.55 : 0.5];
  });
  return { scratches, specks };
}

export async function silent(renderer: THREE.WebGLRenderer): Promise<StylePass> {
  const screen = new Screen(renderer);
  const noise = noiseTexture(128, 11);
  const uniforms = { ...screen.picture, uMix: { value: 0 }, uFlicker: { value: 1 }, uWeave: { value: new THREE.Vector2() }, uGrain: { value: new THREE.Vector2() }, tNoise: { value: noise }, uScratch: { value: Array.from({ length: SCRATCHES }, () => new THREE.Vector4()) }, uSpeck: { value: Array.from({ length: SPECKS }, () => new THREE.Vector4()) } };
  const film = pass('film', FILM, uniforms, { SCRATCHES, SPECKS });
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
      const marks = f.still ? null : dust(f.time);
      uniforms.uScratch.value.forEach((v, i) => v.set(...(marks?.scratches[i] ?? [0, 0, 0, 0])));
      uniforms.uSpeck.value.forEach((v, i) => v.set(...(marks?.specks[i] ?? [0, 0, 0, 0])));
      screen.draw(film, null);
    },
    dispose() {
      film.dispose();
      noise.dispose();
      screen.dispose();
    },
  };
}
