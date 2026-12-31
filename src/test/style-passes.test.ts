// The styles as they run, on a renderer that only takes notes, and each pass's WebGPU twin (src/tsl/styles.ts).
// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { StyleFrame } from '../styles';
import { oil } from '../styles/oil';
import { silent } from '../styles/silent';
import { nodeMaterial } from '../tsl';

const notes = (extensions?: string[]) => {
  const drawn: THREE.ShaderMaterial[] = [];
  const renderer = {
    ...(extensions && { extensions: { has: (e: string) => extensions.includes(e) } }),
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(300, 200),
    copyFramebufferToTexture: vi.fn(), setRenderTarget: vi.fn(), compileAsync: async () => {},
    render: (quad: THREE.Mesh) => void drawn.push(quad.material as THREE.ShaderMaterial),
  } as unknown as THREE.WebGLRenderer;
  return { renderer, passes: () => drawn.splice(0).map((m) => m.userData.stylePass as string), drawn };
};
const e = [0.5, 0.5, 0.1, 0.1] as [number, number, number, number];
const frame = (more: Partial<StyleFrame> = {}): StyleFrame => ({ mix: 1, level: 'full', tier: 'high', mask: { weight: 1, face: e, eyeL: e, eyeR: e, mouth: e }, time: 3, still: false, ...more }) as StyleFrame;

describe('style passes', () => {
  it('paints in passes, and only grades where it was too slow or half-float targets are missing', async () => {
    const n = notes(['EXT_color_buffer_float']), pass = await oil(n.renderer, 'high');
    pass.render(frame());
    const all = n.passes();
    expect(all[0]).toBe('base');
    expect(all).toContain('paint');
    expect(all.at(-1)).toBe('final');
    pass.render(frame({ level: 'grade' as never }));
    expect(n.passes()).toEqual(['final']);
    pass.dispose();
    const without = notes([]), plain = await oil(without.renderer, 'high');
    plain.render(frame());
    expect(without.passes()).toEqual(['final']);
  });

  it('has a WebGPU twin of every pass', async () => {
    const n = notes(), painted = await oil(n.renderer, 'low'), film = await silent(n.renderer);
    painted.render(frame());
    painted.render(frame({ level: 'grade' as never }));
    film.render(frame());
    const seen = new Set<string>();
    for (const m of n.drawn) {
      seen.add(m.userData.stylePass);
      const twin = nodeMaterial(m) as unknown as { fragmentNode: { shaderNode: { jsFunc(): unknown } }; customProgramCacheKey(): string };
      expect(twin.fragmentNode.shaderNode.jsFunc()).toBeTruthy();
      expect(twin.customProgramCacheKey()).toContain('owyn-style');
    }
    expect([...seen].sort()).toEqual(['base', 'blur', 'film', 'final', 'paint', 'tensor']);
  });
});
