// The picture reduced and blurred, for the styles that find lines or flat colour in it: fewer pixels to filter, and no
// hair-thin detail for a line to flicker on.
import * as THREE from 'three';
import type { Tier } from '../skin';
import type { Level } from '../style-control';
import { fit, pass, Screen, target } from './common';
import { BASE, BLUR } from './oil';

/** the filtered size as a share of the canvas's, and at most `most` million pixels */
const SIZES: Record<Tier, { scale: number; most: number }> = { high: { scale: 0.75, most: 1.1 }, mid: { scale: 0.66, most: 0.8 }, low: { scale: 0.5, most: 0.4 } };
export const sizeFor = (level: Level, tier: Tier) => {
  const s = SIZES[tier];
  return level === 'lite' ? { scale: s.scale * 0.75, most: s.most * 0.55 } : s;
};

/** `count` blurred copies; `run` takes each one's spread in pixels of a 720-line filter */
export function softener(screen: Screen, count: number) {
  const base = target(), between = target(), outs = Array.from({ length: count }, () => target());
  const baseMaterial = pass('base', BASE, screen.picture);
  const blur = (from: THREE.WebGLRenderTarget) => pass('blur', BLUR, { tMap: { value: from.texture }, uStep: { value: new THREE.Vector2() } });
  const blurs = outs.map(() => [blur(base), blur(between)] as const);
  return {
    textures: outs.map((t) => t.texture),
    materials: [baseMaterial, ...blurs.flat()],
    run(level: Level, tier: Tier, size: THREE.Vector2, spreads: number[]) {
      const q = sizeFor(level, tier);
      const scale = Math.min(q.scale, Math.sqrt((q.most * 1e6) / (size.x * size.y)));
      const w = Math.max(1, Math.round(size.x * scale)), h = Math.max(1, Math.round(size.y * scale));
      for (const t of [base, between, ...outs]) fit(t, w, h);
      screen.draw(baseMaterial, base);
      blurs.forEach(([across, down], i) => {
        const step = Math.max(0.4, (spreads[i]! * h) / 1440);
        across.uniforms.uStep!.value.set(step / w, 0);
        screen.draw(across, between);
        down.uniforms.uStep!.value.set(0, step / h);
        screen.draw(down, outs[i]!);
      });
    },
    dispose() {
      for (const m of [baseMaterial, ...blurs.flat()]) m.dispose();
      for (const t of [base, between, ...outs]) t.dispose();
    },
  };
}

/** The shape most styles share: soften (unless the guard left the colours alone), then one pass to the canvas. */
export async function finished(
  screen: Screen,
  twin: string,
  fragment: string,
  uniforms: Record<string, THREE.IUniform>,
  spreads: number[],
  disposables: Array<{ dispose(): void }> = [],
) {
  const soft = softener(screen, spreads.length);
  const all = { ...screen.picture, uMix: { value: 0 }, ...uniforms };
  soft.textures.forEach((t, i) => Object.assign(all, { [`tSoft${i}`]: { value: t } }));
  const full = pass(twin, fragment, all, { SOFT: 1 }), plain = pass(twin, fragment, all);
  await screen.compile([...soft.materials, full, plain]);
  return {
    render(f: { mask: Parameters<Screen['grab']>[0]; mix: number; level: Level; tier: Tier }) {
      const size = screen.grab(f.mask);
      all.uMix.value = f.mix;
      if (f.level === 'grade' || f.level === 'off') return screen.draw(plain, null);
      soft.run(f.level, f.tier, size, spreads);
      screen.draw(full, null);
    },
    dispose() {
      full.dispose();
      plain.dispose();
      soft.dispose();
      for (const d of disposables) d.dispose();
      screen.dispose();
    },
  };
}
