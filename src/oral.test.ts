import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { followLips, isOral, makeOralMaterial, mouthLight, papillaeTile } from './oral';
import { TIER_FEATURES } from './skin';

const part = (name: string, attr = true) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.01, 0.01));
  m.name = name;
  if (attr) m.geometry.setAttribute('_mouth', new THREE.BufferAttribute(new Float32Array(m.geometry.getAttribute('position').count * 3), 3));
  return m;
};

describe('teeth and tongue materials', () => {
  it('apply only to heads that carry the vertex data', () => {
    expect(isOral(part('teeth-upper'))).toBe(true);
    expect(isOral(part('tongue'))).toBe(true);
    expect(isOral(part('teeth-upper', false))).toBe(false);
    expect(isOral(part('head'))).toBe(false);
  });
  it('drop the detail tile and the saliva film on the low tier', () => {
    const teeth = part('teeth-lower');
    expect(makeOralMaterial(teeth, TIER_FEATURES.high).defines).toMatchObject({ ORAL_DETAIL: '', ORAL_SSS: '' });
    const low = makeOralMaterial(teeth, TIER_FEATURES.low).defines!;
    expect('ORAL_DETAIL' in low || 'ORAL_SSS' in low).toBe(false);
    expect('ORAL_AO' in low).toBe(true);
  });
  it('patch every shader chunk they rely on', () => {
    const s = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    makeOralMaterial(part('tongue'), TIER_FEATURES.high).onBeforeCompile(s as never, null as never);
    expect(s.vertexShader).toContain('vMouth = _mouth');
    for (const code of ['uniform float oralLight', 'void RE_Direct_Oral', 'oralWrap = vec3', 'oralBump * faceDirection', 'indirectSpecular *= occ']) expect(s.fragmentShader).toContain(code);
    expect(s.fragmentShader).not.toMatch(/\bRE_Direct\(/);
  });
});

describe('light in the mouth', () => {
  const at = (w: Record<string, number>) => mouthLight((k) => w[k] ?? 0, Object.keys(w));
  it('falls as the lips close and never reaches black', () => {
    expect(at({})).toBeCloseTo(0.45);
    expect(at({ jawOpen: 0.05 })).toBeLessThan(0.6);
    expect(at({ jawOpen: 0.5 })).toBe(1);
    expect(at({ jawOpen: 0.3, lipClosed: 1, lipSeal: 0.75 })).toBeLessThan(0.5);
  });
  it('keeps the teeth lit on f/v and ch/sh, by channel keys or visemes', () => {
    for (const w of <Record<string, number>[]>[{ lipTuck: 1, jawOpen: 0.1 }, { viseme_FF: 1 }, { lipFlare: 1, jawOpen: 0.03 }, { viseme_CH: 1 }]) expect(at(w)).toBeGreaterThan(0.85);
  });
  it("follows the head's morph weights", () => {
    const head = part('head'), teeth = part('teeth-upper');
    head.morphTargetDictionary = { jawOpen: 0 };
    head.morphTargetInfluences = [0.5];
    const m = makeOralMaterial(teeth, TIER_FEATURES.mid);
    followLips(teeth, head);
    m.userData.oral.oralLight.value = 0;
    teeth.onBeforeRender(null as never, null as never, null as never, null as never, m, null as never);
    expect(m.userData.oral.oralLight.value).toBe(1);
  });
});

it('the papillae tile is seamless', () => {
  const t = papillaeTile();
  const { width: w, height: h, data } = t.image as { width: number; height: number; data: Uint8Array };
  const px = (x: number, y: number) => data[(y * w + x) * 4 + 2]!;
  const step = (xs: [number, number]) => Array.from({ length: h }, (_, y) => Math.abs(px(xs[0], y) - px(xs[1], y))).reduce((a, b) => a + b) / h;
  expect(step([w - 1, 0])).toBeLessThan(2 * step([w / 2 - 1, w / 2]) + 8);
});
