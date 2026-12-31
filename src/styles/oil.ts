// Rembrandt oil (docs/architecture/style-shaders.md): a warm glaze and varnish over the picture, falling off into shadow
// away from the face.
import type * as THREE from 'three';
import type { StyleFrame, StylePass } from './index';
import { pass, PICTURE, Screen } from './common';

const FINAL = /* glsl */ `
varying vec2 vUv;
uniform float uMix;
${PICTURE}
vec3 grade(vec3 c, float face, float eyes) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 0.92);
  // glaze: shadows toward umber, lights toward an old varnish
  c = mix(c * vec3(1.06, 0.98, 0.86) + vec3(0.022, 0.012, 0.004), c * vec3(1.04, 1.0, 0.84), smoothstep(0.1, 0.7, l));
  // chiaroscuro: a deeper curve, and the light falls away from the face; the eyes' shadows are never crushed
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.35 * (1.0 - eyes));
  float away = length((vUv - uFace.xy) * vec2(uSize.x / uSize.y, 1.0) / vec2(0.55, 0.65));
  return c * (1.0 - 0.42 * smoothstep(0.35, 1.25, away) * (1.0 - face) * max(uFaceWeight, 0.5));
}
void main() {
  vec3 original = picture(vUv);
  vec3 c = grade(original, faceMask(vUv), featureMask(vUv));
  vec4 was = texture2D(tScene, vUv);
  // a cross-fade that also holds over the CSS backdrop behind a transparent canvas
  gl_FragColor = vec4(mix(was.rgb, c, uMix), mix(was.a, 1.0, uMix));
}`;

export async function oil(renderer: THREE.WebGLRenderer): Promise<StylePass> {
  const screen = new Screen(renderer);
  const uMix = { value: 0 };
  const final = pass(FINAL, { ...screen.picture, uMix });
  await screen.compile([final]);
  return {
    render(f: StyleFrame) {
      screen.grab(f.mask);
      uMix.value = f.mix;
      screen.draw(final, null);
    },
    dispose() {
      final.dispose();
      screen.dispose();
    },
  };
}
