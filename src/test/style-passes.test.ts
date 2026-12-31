// The styles as they run, on a renderer that only takes notes, and each pass's WebGPU twin (src/tsl/styles.ts).
// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { StyleFrame } from '../styles';
import { oil } from '../styles/oil';
import { silent } from '../styles/silent';
import { nodeMaterial } from '../tsl';
import { STYLE_IDS } from '../../shared/styles';
import { createStyle } from '../styles';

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

  it.each(STYLE_IDS)('draws %s at every level, ending on the canvas, each pass with a WebGPU twin', async (id) => {
    for (const tier of ['high', 'mid', 'low'] as const) {
      const n = notes(['EXT_color_buffer_float']), pass = await createStyle(id, n.renderer, tier);
      for (const level of ['full', 'lite', 'grade'] as const) pass.render(frame({ tier, level: level as never }));
      pass.render(frame({ tier, still: true }));
      expect(n.drawn.length).toBeGreaterThanOrEqual(4);
      for (const m of n.drawn) {
        const twin = nodeMaterial(m) as unknown as { fragmentNode: { shaderNode: { jsFunc(): unknown } } };
        expect(twin.fragmentNode.shaderNode.jsFunc(), m.userData.stylePass).toBeTruthy();
      }
      pass.dispose();
    }
  });

  it('has a WebGPU twin of every painted and filmed pass', async () => {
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
