import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cameraEnvGpu } from './camenv';

type Node = { updateType: string; update(f: object): void; getChildren(): Iterable<Node> };

/** runs what a render would, once each (the graphs share a lot) */
function refresh(node: Node, seen = new Set<Node>()) {
  if (seen.has(node)) return;
  seen.add(node);
  if (node.updateType === 'render') node.update({});
  for (const child of node.getChildren()) refresh(child, seen);
}

const renderer = (webgl: boolean, pixels = new Uint8Array()) =>
  ({ backend: { isWebGLBackend: webgl }, readRenderTargetPixelsAsync: async () => pixels }) as unknown as THREE.WebGLRenderer;

const uniforms = (names: string[]) =>
  Object.fromEntries(names.map((n) => [n, { value: /map|small|meanTex|prev/.test(n) ? new THREE.Texture() : n === 'studio' ? new THREE.CubeTexture() : /texel|gainClamp/.test(n) ? new THREE.Vector2() : 1 }]));

const PASSES = {
  down: ['map', 'texel'],
  mean: ['map'],
  env: ['small', 'meanTex', 'studio', 'prev', 'tx', 'ty', 'flipX', 'strength', 'alpha', 'target', 'gainClamp', 'wbAmount', 'maxWb'],
  thumb: ['map'],
};

describe('camera environment under WebGPURenderer', () => {
  it.each([false, true])('builds each pass once (WebGL backend: %s)', (webgl) => {
    const gpu = cameraEnvGpu(renderer(webgl));
    for (const [envPass, names] of Object.entries(PASSES)) {
      const m = new THREE.ShaderMaterial({ uniforms: uniforms(names), userData: { envPass } });
      const twin = gpu.material(m) as unknown as { colorNode: Node; toneMapped: boolean };
      expect(twin.toneMapped).toBe(false);
      expect(gpu.material(m)).toBe(twin);
      refresh(twin.colorNode);
    }
  });

  it('samples the video through a plain copy on the WebGPU backend, dropped with the video', () => {
    const video = new THREE.Texture();
    const m = new THREE.ShaderMaterial({ uniforms: { map: { value: video }, texel: { value: new THREE.Vector2() } }, userData: { envPass: 'down' } });
    const gpu = cameraEnvGpu(renderer(false));
    gpu.material(m);
    gpu.material(m);
    video.dispose();
    expect(m.uniforms.map!.value).toBe(video);
  });

  it('makes its own cube target', () => {
    expect(cameraEnvGpu(renderer(false)).cube(64).width).toBe(64);
  });

  it('reads a target bottom row first from either backend', async () => {
    // 1x2: WebGPU gives the top row first, each row padded to 256 bytes
    const padded = new Uint8Array(260);
    padded.set([1, 1, 1, 1], 0);
    padded.set([2, 2, 2, 2], 256);
    for (const [webgl, pixels] of [[false, padded], [true, new Uint8Array([2, 2, 2, 2, 1, 1, 1, 1])]] as const) {
      const out = new Uint8Array(8);
      await cameraEnvGpu(renderer(webgl, pixels)).read(renderer(webgl, pixels), {} as THREE.WebGLRenderTarget, 1, 2, out);
      expect([...out]).toEqual([2, 2, 2, 2, 1, 1, 1, 1]);
    }
  });
});
