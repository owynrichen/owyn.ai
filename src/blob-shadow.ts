import * as THREE from 'three';

/** A soft dark patch on the floor, `dark` in the middle, fading with `power`. Its node twin: src/tsl/flat.ts. */
export function blobMaterial(dark: number, power: number) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { dark: { value: dark } },
    userData: { blob: power },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float dark; varying vec2 vUv; void main() { float d = length(vUv - 0.5) * 2.0; gl_FragColor = vec4(0.0, 0.0, 0.0, dark * pow(max(1.0 - d, 0.0), ${power.toFixed(1)})); }`,
  });
}
