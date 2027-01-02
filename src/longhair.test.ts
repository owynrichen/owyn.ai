import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { setHairLook, setupHair, setWind, WIND_PRESETS } from './hair';
import { CARD_MAX, HAIR_LOOK, hairLengthAt, longestHair, scalpRegion, type HairLook } from './hairlook';
import { curlAmount, curlOffset, curlShrink, drawnPitch, grownAt, growLongHair, HeadCollider, longBudget, LONG_BY_TIER, makeLongHair, regionOf, settleGuides, TOP_LENGTH, type LongHair } from './longhair';
import { synthHead } from './test/synth-head';

/** The synthetic head with a scalp on top and behind, as `_shellscalp` marks it. */
function scalped(scale = 1) {
  const root = synthHead();
  const head = root.getObjectByName('head') as THREE.Mesh;
  const g = head.geometry;
  const p = g.getAttribute('position');
  const scalp = new Float32Array(p.count), dens = g.getAttribute('_beard') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0.17 || (p.getZ(i) < -0.04 && p.getY(i) > 0.08)) {
      scalp[i] = 1;
      dens.setX(i, 0.9);
    }
  }
  g.setAttribute('_shellscalp', new THREE.BufferAttribute(scalp, 1));
  if (scale !== 1) {
    g.scale(1 / scale, 1 / scale, 1 / scale);
    head.scale.setScalar(scale);
    root.updateMatrixWorld(true);
  }
  return { root, head };
}
const small = { ...LONG_BY_TIER.mid, strands: 600, guides: 60 };
/** The look as the cards were built (length 1.5 everywhere), whatever Owyn's defaults are. */
const BUILT: Partial<HairLook> = { hairLength: 1.5, hairTop: 1, hairSides: 1, hairBack: 1, curlOnset: 9.5, curlFull: 12.5, curlSize: 29, curlPitch: 32, curlClump: 0.75, curlFrizz: 0.8, curlNape: 1.1 };
const look = (o: Partial<HairLook>): HairLook => ({ ...HAIR_LOOK, ...BUILT, ...o });

describe('curls', () => {
  it('stay away at today’s length and set in past the onset', () => {
    expect(curlAmount(TOP_LENGTH * 1.5, 9.5, 12.5)).toBe(0);
    const mid = curlAmount(0.1, 6, 15);
    expect(mid).toBeGreaterThan(0.1);
    expect(mid).toBeLessThan(0.9);
    expect(curlAmount(0.3, 6, 15)).toBe(1);
    expect(curlAmount(0.3, 20, 10)).toBe(1); // full below onset: still an onset, not nonsense
  });

  it('coil round the lock, shorten what hangs, and loosen where there are too few segments', () => {
    expect(curlShrink(0, 0.015, 0.03)).toBe(1);
    expect(curlShrink(1, 0.015, 0.03)).toBeCloseTo(0.537, 2);
    expect(curlShrink(1, 0.008, 0.03)).toBeGreaterThan(curlShrink(1, 0.015, 0.03));
    expect(Math.hypot(...curlOffset(0.1, 0, 0.015, 0.03, 1))).toBe(0);
    expect(Math.hypot(...curlOffset(0, 1, 0.015, 0.03, 1))).toBe(0); // straight at the root
    const radii = Array.from({ length: 40 }, (_, i) => Math.hypot(...curlOffset(0.05 + i * 0.001, 1, 0.015, 0.03, 0)));
    expect(Math.max(...radii)).toBeGreaterThan(0.01);
    expect(Math.max(...radii)).toBeLessThanOrEqual(0.0075 * 1.7 + 1e-9);
    expect(drawnPitch(0.1, 0.03, 40)).toBe(0.03);
    expect(drawnPitch(0.4, 0.03, 16)).toBe(0.125);
  });

  it('vary by region', () => {
    const top = regionOf(0, 0.1, -0.07, 1.4), side = regionOf(0.07, 0, -0.04, 1.4), nape = regionOf(0, -0.02, -0.15, 1.4);
    expect(top.curl).toBe(1);
    expect(nape.curl).toBeCloseTo(1.4);
    expect(side.length).toBeLessThan(top.length);
  });
});

describe('top, sides and back', () => {
  /** The scalp from the crown down to above the ear, 4.5 cm behind the eyes, a degree apart on a 7 cm radius. */
  const profile = (l: HairLook) =>
    Array.from({ length: 101 }, (_, d) => hairLengthAt(l, 0.07 * Math.sin((d * Math.PI) / 180), 0.035 + 0.07 * Math.cos((d * Math.PI) / 180), -0.045));
  const degree = (0.07 * Math.PI) / 180; // m

  it('tapers from a longer top into shorter sides over several cm, with no step', () => {
    const p = profile(look({ hairTop: 1.4, hairSides: 0.7 }));
    expect(p[0]).toBeCloseTo(2.1);
    expect(p[100]).toBeCloseTo(1.05);
    const perCm = p.slice(1).map((v, i) => Math.abs(v - p[i]!) / (degree / 0.01));
    expect(Math.max(...perCm)).toBeLessThan(0.3);
    expect(p.filter((v) => v < 2 && v > 1.15).length * degree).toBeGreaterThan(0.035);
  });

  it('keeps the top on top: the crown and forehead, not the side of the head', () => {
    expect(scalpRegion(0, 0.11, -0.085).top).toBe(1);
    expect(scalpRegion(0, 0.085, 0).top).toBe(1); // the hairline over the forehead
    expect(scalpRegion(0.063, 0.055, -0.045).top).toBeLessThan(0.05); // above the ear
  });

  it('keeps the default look on the cards everywhere', () => {
    expect(longestHair(HAIR_LOOK)).toBeLessThanOrEqual(CARD_MAX);
    for (const [x, y, z] of [[0, 0.11, -0.08], [0.06, 0.07, -0.02], [0, 0, -0.17]] as const) expect(grownAt(HAIR_LOOK, x, y, z)).toBe(0);
  });

  it('lengthens the cards, and grows strands only past their range and only there', () => {
    expect(grownAt(look({ hairTop: 1.6 }), 0, 0.11, -0.085)).toBe(0);
    expect(grownAt(look({ hairTop: 3 }), 0, 0.11, -0.085)).toBe(1);
    expect(grownAt(look({ hairTop: 3 }), 0.07, 0, -0.045)).toBe(0);
    const { root, head } = scalped();
    const hair = setupHair(root, { reducedMotion: false })!;
    const scalp = root.getObjectByName('hair') as THREE.Mesh;
    const draw = (frame: number) => scalp.onBeforeRender({ info: { render: { frame } } } as never, null as never, null as never, null as never, null as never, null as never);
    const longest = () => {
      const m = scalp.geometry.getAttribute('hairMod');
      return Math.max(...Array.from({ length: m.count }, (_, i) => m.getX(i)));
    };
    setHairLook(look({}));
    hair.setBeard('high');
    setHairLook({ hairTop: 1.6, hairSides: 1.6, hairBack: 1.6 });
    draw(1);
    expect(head.getObjectByName('long-hair')).toBeUndefined();
    expect(longest()).toBeCloseTo(2.4);
    setHairLook({ hairTop: 3, hairSides: 3, hairBack: 3 });
    draw(2);
    expect(longest()).toBeCloseTo(CARD_MAX);
    hair.setBeard('off');
    setHairLook(HAIR_LOOK);
  }, 30000);
});

describe('growing and trimming', () => {
  it('eases the cards and the long strands to the new length, frame by frame', () => {
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { root, head } = scalped();
    const hair = setupHair(root, { reducedMotion: false })!;
    const scalp = root.getObjectByName('hair') as THREE.Mesh;
    let frame = 0;
    const draw = (frames = 1) => {
      for (let i = 0; i < frames; i++) {
        now += 1000 / 60;
        scalp.onBeforeRender({ info: { render: { frame: ++frame } } } as never, null as never, null as never, null as never, null as never, null as never);
      }
    };
    const longHair = () => head.getObjectByName('long-hair') as THREE.Mesh | undefined;
    const grow = () => (longHair()!.material as THREE.Material).userData.longHair.local.longGrow.value as number;
    const all = (hairTop: number) => ({ hairTop, hairSides: hairTop, hairBack: hairTop });
    setHairLook(look(all(1)));
    hair.setBeard('high');
    draw();
    // past the cards' range: the strands appear at that length and grow out
    setHairLook(all(3), 1);
    draw();
    expect(hair.uniforms.hairMorph.value).toBeLessThan(0.05);
    expect(grow()).toBeCloseTo(CARD_MAX / 4.5, 1);
    draw(30);
    expect(hair.uniforms.hairMorph.value).toBeGreaterThan(0.3);
    expect(grow()).toBeGreaterThan(0.8);
    draw(40);
    expect(hair.uniforms.hairMorph.value).toBe(1);
    expect(grow()).toBe(1);
    // trimmed: they draw back first and go once the cards have it
    setHairLook(all(1), 1);
    draw(30);
    expect(grow()).toBeLessThan(1);
    expect(longHair()!.visible).toBe(true);
    draw(40);
    // kept for the next time, not drawn
    expect(longHair()!.visible).toBe(false);
    // without a time, and with reduced motion, it is there at once
    setHairLook(all(3));
    draw();
    expect(grow()).toBe(1);
    hair.setBeard('off');
    setHairLook(HAIR_LOOK);
    const still = setupHair(scalped().root, { reducedMotion: true })!;
    setHairLook({ hairTop: 2 }, 1);
    expect(still.uniforms.hairMorph.value).toBe(1);
    setHairLook(HAIR_LOOK);
    clock.mockRestore();
  }, 60000);
});

describe('long hair by voice', () => {
  it('is built before it grows, and only the first time', async () => {
    const { root, head } = scalped();
    const hair = setupHair(root, { reducedMotion: false })!;
    const scalp = root.getObjectByName('hair') as THREE.Mesh;
    let frame = 0, ready = () => {};
    const draw = () => scalp.onBeforeRender({ info: { render: { frame: ++frame } } } as never, null as never, null as never, null as never, null as never, null as never);
    const until = (ok: () => boolean) => vi.waitFor(() => (draw(), expect(ok()).toBe(true)), { interval: 1 });
    const build = vi.fn(() => new Promise<void>((resolve) => (ready = resolve)));
    hair.onNew(build);
    setHairLook(look({ hairTop: 1, hairSides: 1, hairBack: 1 }));
    hair.setBeard('low');
    draw();
    const all = (k: number) => ({ hairTop: k, hairSides: k, hairBack: k });
    const long = () => head.getObjectByName('long-hair');
    setHairLook(all(3), 0.1);
    await until(() => build.mock.calls.length > 0);
    for (let i = 0; i < 300; i++) draw();
    expect(long()!.visible).toBe(false);
    expect(hair.uniforms.hairMorph.value).toBe(1);
    ready();
    await until(() => long()!.visible && hair.uniforms.hairMorph.value === 1);
    // shorter, still long: laid down again at its new length once it has drawn back
    const grow = () => ((long() as THREE.Mesh).material as THREE.Material).userData.longHair.local.longGrow.value as number;
    setHairLook(all(2.6), 0.1);
    await until(() => grow() < 1);
    await until(() => grow() === 1);
    expect(long()!.visible).toBe(true);
    setHairLook(all(1), 0.1);
    await until(() => !long()!.visible);
    setHairLook(all(3), 0.1);
    // a hat put on meanwhile doesn't wait for it
    draw();
    hair.setHat([0, 1, 0, 60]);
    expect(long()!.visible).toBe(true);
    expect(build).toHaveBeenCalledTimes(1);
    hair.setBeard('off');
    expect(long()).toBeUndefined();
    setHairLook(HAIR_LOOK);
  }, 60000);
});

describe('another quality tier under long hair', () => {
  it('keeps the old hair on screen until the new is ready, and says how long it is', async () => {
    const { root, head } = scalped();
    const hair = setupHair(root, { reducedMotion: false })!;
    const scalp = root.getObjectByName('hair') as THREE.Mesh;
    let frame = 0, ready = () => {};
    const draw = () => scalp.onBeforeRender({ info: { render: { frame: ++frame } } } as never, null as never, null as never, null as never, null as never, null as never);
    const until = (ok: () => boolean) => vi.waitFor(() => (draw(), expect(ok()).toBe(true)), { interval: 1 });
    const build = vi.fn(() => new Promise<void>((resolve) => (ready = resolve)));
    hair.onNew(build);
    const shown = () => head.children.filter((o) => o.name === 'long-hair' && o.visible).map((o) => ((o as THREE.Mesh).material as THREE.Material).userData.longHair.cards as boolean);
    setHairLook(look({}));
    hair.setBeard('mid');
    draw();
    expect(hair.longShare()).toBe(0);
    setHairLook({ hairLength: 6 });
    expect(hair.changing()).toBe(true);
    draw();
    expect(hair.changing()).toBe(false);
    expect(hair.longShare()).toBe(1);
    expect(shown()).toEqual([false]);
    hair.setBeard('low');
    await until(() => build.mock.calls.length === 1);
    expect(hair.changing()).toBe(true);
    expect(shown()).toEqual([false]);
    // a tier asked for meanwhile: the one being made is dropped
    hair.setBeard('mid');
    draw();
    hair.setBeard('low');
    await until(() => build.mock.calls.length === 2);
    ready();
    await until(() => shown().length === 1 && shown()[0]!);
    expect(head.children.filter((o) => o.name === 'long-hair')).toHaveLength(1);
    expect(hair.changing()).toBe(false);
    // a new length asked for while another tier's is being made: that first, then the change
    hair.setBeard('mid');
    setHairLook({ hairLength: 5 }, 0.05);
    await until(() => build.mock.calls.length === 3);
    ready();
    await until(() => !hair.changing());
    expect(shown()).toEqual([false]);
    // trimmed on one tier and grown again on another
    setHairLook({ hairLength: 1.5 }, 0.05);
    await until(() => !hair.changing() && !shown().length);
    expect(hair.longShare()).toBe(0);
    hair.setBeard('low');
    setHairLook({ hairLength: 6 }, 0.05);
    await until(() => build.mock.calls.length === 4);
    ready();
    await until(() => !hair.changing());
    expect(shown()).toEqual([true]);
    hair.setWig({ melanin: [0.1, 0.1] });
    expect(hair.longShare()).toBe(0);
    hair.setBeard('off');
    setHairLook(HAIR_LOOK);
  }, 60000);
});

describe('long hair', () => {
  it('needs the scalp maps, and works in metres whatever the node scale', () => {
    expect(growLongHair(synthHead().getObjectByName('head') as THREE.Mesh, small)).toBeNull();
    const empty = scalped();
    (empty.head.geometry.getAttribute('_shellscalp').array as Float32Array).fill(0);
    expect(growLongHair(empty.head, small)).toBeNull();
    const a = growLongHair(scalped().head, small)!, b = growLongHair(scalped(0.16).head, small)!;
    expect(a.roots.length).toBe(600);
    expect(a.guides.length).toBe(60);
    for (const h of [a, b]) for (const r of h.roots) expect(r.p.y > 0.07).toBe(true);
    expect(b.roots[0]!.p.distanceTo(a.roots[0]!.p)).toBeLessThan(1e-4);
  });

  const points = (h: LongHair, l: HairLook) => {
    const s = settleGuides(h, l), K = h.tier.points;
    return { s, guide: (g: number) => Array.from({ length: K }, (_, k) => new THREE.Vector3().fromArray(s.data, 8 * (g * K + k))) };
  };

  it('grows with the length, curls past the onset, lifts with volume', () => {
    const h = growLongHair(scalped().head, small)!;
    const short = points(h, look({ hairLength: 2 })), long = points(h, look({ hairLength: 12 }));
    expect(Math.max(...short.s.curl)).toBe(0);
    expect(Math.max(...long.s.length)).toBeGreaterThan(5 * Math.max(...short.s.length));
    expect(Math.min(...long.s.curl)).toBeGreaterThan(0.9);
    const drawn = (p: ReturnType<typeof points>, g: number) => p.guide(g).reduce((a, q, k, all) => a + (k ? q.distanceTo(all[k - 1]!) : 0), 0) / p.s.length[g]!;
    const straight = points(h, look({ hairLength: 12, curlOnset: 40, curlFull: 45 }));
    expect(drawn(long, 3)).toBeLessThan(0.7 * drawn(straight, 3));
    const off = (p: ReturnType<typeof points>) => h.guides.reduce((a, _, g) => a + Math.max(p.s.data[8 * (g * small.points + 5) + 3]!, 0), 0);
    expect(off(points(h, look({ hairLength: 8, curlPoof: 2 })))).toBeGreaterThan(1.3 * off(points(h, look({ hairLength: 8, curlPoof: 0 }))));
  });

  it('lengthens the top, sides and back apart', () => {
    const h = growLongHair(scalped().head, small)!;
    const all = points(h, look({ hairLength: 6 })).s.length, sides = points(h, look({ hairLength: 6, hairSides: 2 })).s.length;
    const weight = h.guides.map((g) => scalpRegion(g.p.x - h.eye[0]!, g.p.y - h.eye[1]!, g.p.z - h.eye[2]!));
    weight.forEach((w, g) => expect(sides[g]! / all[g]!).toBeCloseTo(1 + w.side, 5));
    expect(weight.some((w) => w.side > 0.5)).toBe(true);
    expect(longestHair(look({ hairLength: 1, hairBack: 3 }))).toBe(3);
    expect(hairLengthAt(look({ hairLength: 2, hairTop: 2 }), 0, 0.11, -0.08)).toBeCloseTo(4);
    expect(hairLengthAt(look({ hairLength: 2, hairBack: 0.5 }), 0, 0, -0.17)).toBeCloseTo(1);
  });

  it('never goes into the head, off the face and above the shoulders', () => {
    const h = growLongHair(scalped().head, small)!;
    const n = new THREE.Vector3();
    for (const l of [look({ hairLength: 16 }), look({ hairLength: 6, curlPoof: 0 }), look({ hairLength: 12, curlOnset: 40, curlFull: 45 })]) {
      const { guide } = points(h, l);
      h.guides.forEach((_, g) => {
        for (const p of guide(g).slice(1)) {
          expect(h.collider.distance(p.x, p.y, p.z, n)).toBeGreaterThan(-0.004);
          if (p.z > h.eye[2]! - 0.02 && p.y < h.eye[1]! && p.y > h.eye[1]! - 0.1) expect(Math.abs(p.x)).toBeGreaterThan(0.03);
        }
      });
    }
  });

  it('collides: pushes points out, leaves far ones alone and steers off face and ears', () => {
    const h = growLongHair(scalped().head, small)!;
    const c: HeadCollider = h.collider, n = new THREE.Vector3();
    expect(c.distance(1, 1, 1, n)).toBe(Infinity);
    const inside = new THREE.Vector3(0, 0.2, 0);
    c.push(inside, 0.002);
    expect(c.distance(inside.x, inside.y, inside.z, n)).toBeGreaterThan(0.001);
    const low = new THREE.Vector3(0.02, c.bottom - 0.05, -0.02);
    c.push(low, 0);
    expect(low.y).toBeGreaterThan(c.bottom - 0.05);
    const dir = new THREE.Vector3();
    c.steer(new THREE.Vector3(0.02, 0.11, 0.09), 1, dir);
    expect(dir.x).toBeGreaterThan(0);
    expect(dir.z).toBeLessThan(0);
    expect(c.ears).toHaveLength(2);
  });

  it('keeps each tier’s budget, with a card fallback on low', () => {
    const verts = (t: (typeof LONG_BY_TIER)['high']) => t.strands * 2 * (t.segments + 1);
    expect(verts(LONG_BY_TIER.high)).toBeLessThan(1.2e6);
    expect(verts(LONG_BY_TIER.mid)).toBeLessThan(4e5);
    expect(verts(LONG_BY_TIER.low)).toBeLessThan(3e4);
    expect(LONG_BY_TIER.low.cards && !LONG_BY_TIER.mid.cards).toBe(true);
    for (const t of Object.values(LONG_BY_TIER)) expect(t.guides * t.points * 2).toBeLessThan(256 * 256);
  });

  it('costs little just past the cards’ length and the whole tier when long', () => {
    for (const t of Object.values(LONG_BY_TIER)) {
      const near = longBudget(t, CARD_MAX + 0.05), long = longBudget(t, 8);
      expect(long).toEqual({ strands: t.strands, segments: t.segments });
      expect(near.strands).toBeLessThan(0.2 * t.strands);
      expect(near.segments).toBe(6);
    }
    const long = makeLongHair(scalped().head, small, {})!;
    const geo = long.mesh.geometry as THREE.InstancedBufferGeometry;
    long.setLook(look({ hairLength: CARD_MAX + 0.05 }));
    expect(geo.instanceCount).toBe(longBudget(small, CARD_MAX + 0.05).strands);
    expect(geo.drawRange.count).toBe(36);
    long.setLook(look({ hairLength: 1, hairSides: 6 }));
    expect(geo.instanceCount).toBe(small.strands);
    expect(geo.drawRange.count).toBe(6 * small.segments);
    long.dispose();
  });

  it('is one draw that only re-lays the guides when the shape changes', () => {
    const { head } = scalped();
    const long = makeLongHair(head, small, {})!;
    expect(head.children).toContain(long.mesh);
    long.setLook(look({ hairLength: 6 }));
    const first = long.settled;
    long.setLook(look({ hairLength: 6, curlClump: 0.1, curlFrizz: 1 }));
    expect(long.settled).toBe(first);
    long.setLook(look({ hairLength: 7 }));
    expect(long.settled).not.toBe(first);
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    const mat = long.mesh.material as THREE.MeshStandardMaterial;
    mat.onBeforeCompile(shader as never, null as never);
    expect(shader.vertexShader).toContain('hairSpringOffset(hf');
    expect(shader.fragmentShader).toContain('RE_Direct_Strand');
    long.mesh.onBeforeRender({ getRenderTarget: () => null, getDrawingBufferSize: (v: THREE.Vector2) => v.set(10, 600) } as never, null as never, null as never, null as never, null as never, null as never);
    long.dispose();
    expect(head.children).not.toContain(long.mesh);
    expect(makeLongHair(synthHead().getObjectByName('head') as THREE.Mesh, small, {})).toBeNull();
  });

  it('comes and goes with the length and tier, and stays stable when the head shakes', () => {
    vi.useFakeTimers();
    const { root, head } = scalped();
    const hair = setupHair(root, { reducedMotion: false })!;
    const scalp = root.getObjectByName('hair') as THREE.Mesh;
    let frame = 0;
    const draw = () => scalp.onBeforeRender({ info: { render: { frame: ++frame } } } as never, null as never, null as never, null as never, null as never, null as never);
    const long = () => head.children.filter((o) => o.name === 'long-hair') as THREE.Mesh[];
    setHairLook(HAIR_LOOK);
    hair.setBeard('high');
    expect(long()).toHaveLength(0);
    setHairLook(look({ hairLength: CARD_MAX + 0.05 }));
    draw();
    expect(long()).toHaveLength(1);
    setHairLook({ hairLength: 8 });
    scalp.castShadow = true;
    draw();
    expect((long()[0]!.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(LONG_BY_TIER.high.strands);
    // under long hair the cards cast no shadow; with short hair they do again
    expect(scalp.castShadow).toBe(false);
    setHairLook(HAIR_LOOK);
    draw();
    expect(scalp.castShadow).toBe(true);
    setHairLook({ hairLength: 8 });
    draw();
    hair.setBeard('low');
    expect((long()[0]!.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(LONG_BY_TIER.low.strands);
    setWind(WIND_PRESETS.fan);
    for (let i = 0; i < 240; i++) {
      vi.setSystemTime(i * 16);
      root.position.x = 0.05 * Math.sin(i * 1.7);
      root.updateMatrixWorld(true);
      hair.update(scalp.matrixWorld);
      for (const b of hair.uniforms.hairBend.value) expect(b.length()).toBeLessThanOrEqual(0.005 + 1e-9);
    }
    hair.setBeard('off');
    expect(long()).toHaveLength(0);
    setHairLook(HAIR_LOOK);
    setWind(WIND_PRESETS.off);
    vi.useRealTimers();
  }, 30000); // builds three tiers' strands: slow under coverage
});

describe('under a hat', () => {
  it('keeps the front of the crown in, so nothing sticks out over the brim', () => {
    const long = makeLongHair(scalped().head, { ...LONG_BY_TIER.low, strands: 400, guides: 40 }, {})!;
    const geo = long.mesh.geometry as THREE.InstancedBufferGeometry;
    const grown = () => [...(geo.getAttribute('lGrown').array as Float32Array)].map((v) => v > 0);
    const l = { ...HAIR_LOOK, hairLength: 8 };
    long.setLook(l);
    const bare = grown();
    // a hat over everything above the eyes
    long.setHat([0, 1, 0, 0]);
    long.setLook(l);
    const [, ey, ez] = long.hair.eye as [number, number, number];
    const front = long.hair.roots.map((r) => r.p.y - ey > 0 && r.p.z - ez > -0.06);
    expect(front.some(Boolean)).toBe(true);
    grown().forEach((g, i) => expect(g).toBe(front[i] ? false : bare[i]));
    long.dispose();
  });
});

describe('long hair blending', () => {
  it('blends fine strands by pixel coverage in one pass, and keeps thick ones and the cards opaque (owyn-9ah.109)', () => {
    for (const tier of [LONG_BY_TIER.mid, LONG_BY_TIER.low, { ...LONG_BY_TIER.mid, width: 0.002, blend: false }]) {
      const made = makeLongHair(scalped().head, { ...tier, strands: 60, guides: 20 }, {})!;
      const mat = made.mesh.material as THREE.MeshStandardMaterial;
      expect(mat.transparent).toBe(!!tier.blend);
      expect(mat.forceSinglePass).toBe(!!tier.blend);
      expect(mat.depthWrite).toBe(!tier.blend);
      made.dispose();
    }
  });
});
