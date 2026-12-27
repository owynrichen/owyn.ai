import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { HAIR_LOOK } from './hairlook';
import { loadMeshes } from '../tools/lipsync/geom';
import { applyLook, atlasCards, eyeMid, growStrands, HIDDEN, KIND, makeStrands, NOSE_HALF, RootMorph, STRANDS_BY_TIER } from './strands';

/** A 10 x 10 cm patch facing +z in quantised-style local units, full beard on the left half, with a jaw-like morph. */
function patch(scale = 0.16) {
  const g = new THREE.PlaneGeometry(0.1 / scale, 0.1 / scale, 20, 20);
  const n = g.getAttribute('position').count;
  const dens = new Float32Array(n), flow = new Float32Array(3 * n), move = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    dens[i] = g.getAttribute('position').getX(i) < 0 ? 1 : 0;
    flow[3 * i + 1] = -1;
    move[3 * i + 1] = -0.02 / scale;
  }
  g.setAttribute('_beard', new THREE.BufferAttribute(dens, 1));
  g.setAttribute('_beardflow', new THREE.BufferAttribute(flow, 3));
  g.morphAttributes.position = [new THREE.BufferAttribute(move, 3)];
  g.morphTargetsRelative = true;
  const head = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
  head.scale.setScalar(scale);
  head.updateMatrixWorld();
  return head;
}

describe('beard strands', () => {
  it('grows them only where the density map has beard, millimetres long whatever the node scale', () => {
    for (const scale of [1, 0.16]) {
      const head = patch(scale);
      const set = growStrands(head, undefined, 2000)!;
      expect(set.count).toBeGreaterThan(1900);
      expect(set.count).toBeLessThanOrEqual(2000);
      const m = new RootMorph(head, set);
      let len = 0;
      for (let i = 0; i < set.count; i++) {
        const a = m.point(i, 0).multiplyScalar(scale), b = m.point(i, 1).multiplyScalar(scale);
        expect(a.x).toBeLessThan(0.0051); // the cell where the density falls to 0
        expect(b.z).toBeGreaterThan(0); // out of the skin
        len += a.distanceTo(b) / set.count;
      }
      expect(len).toBeGreaterThan(0.004);
      expect(len).toBeLessThan(0.01);
    }
  });

  it('is the same beard every time, and null without the maps', () => {
    expect(growStrands(patch(), undefined, 500)!.p2).toEqual(growStrands(patch(), undefined, 500)!.p2);
    expect(growStrands(new THREE.Mesh(new THREE.BoxGeometry()))).toBeNull();
  });

  it('moves with the face keys and does no work while they hold still', () => {
    const head = patch();
    const m = new RootMorph(head, growStrands(head, undefined, 200)!);
    const before = m.point(7, 1);
    expect(m.update([0])).toBe(false);
    expect(m.update([0.5])).toBe(true);
    expect(m.update([0.5])).toBe(false);
    expect(m.point(7, 1).y - before.y).toBeCloseTo((-0.5 * 0.02) / 0.16, 4);
  });

  it('takes length, density and grey without regrowing', () => {
    const set = growStrands(patch(), undefined, 1000)!, mod = new Float32Array(3 * set.count);
    const plain = { ...HAIR_LOOK, beardCheekLine: 0, beardMoustache: 1, beardChin: 1, beardCheeks: 1, beardNeck: 1 };
    const shown = (l: Parameters<typeof applyLook>[1]) => {
      applyLook(set, l, set.count, mod);
      return Array.from({ length: set.count }, (_, i) => mod[3 * i + 1]!).filter((w) => w > 0).length;
    };
    expect(shown({ ...plain, beardDensity: 0.3 }) / set.count).toBeCloseTo(0.3, 2);
    expect(shown({ ...plain, beardDensity: 1.5 })).toBe(set.count);
    expect(mod[1]).toBe(1.5);
    applyLook(set, { ...plain, beardLength: 0.5 }, set.count, mod);
    expect(mod[0]).toBeCloseTo(0.5);
    applyLook(set, { ...plain, grey: 0 }, set.count, mod);
    expect(Math.max(...mod.filter((_, i) => i % 3 === 2))).toBe(0);
  });

  it('lets the moustache hang further down toward the lip', () => {
    const set = growStrands(patch(), undefined, 1000)!, mod = new Float32Array(3 * set.count);
    set.kind.fill(1);
    set.room.fill(0.001);
    set.drop.fill(0.002);
    set.grow.fill(1);
    set.place.fill(0);
    applyLook(set, { ...HAIR_LOOK, beardDensity: 0.3, moustacheReach: 0, beardPatchSize: 0 }, set.count, mod);
    const count = () => mod.filter((w, i) => i % 3 === 1 && w > 0).length;
    const before = count();
    expect(mod[0]).toBeLessThan(1);
    applyLook(set, { ...HAIR_LOOK, beardDensity: 0.3, moustacheReach: 3, beardPatchSize: 0 }, set.count, mod);
    expect(mod[0]).toBeCloseTo(1.5);
    expect(count()).toBeGreaterThan(1.2 * before);
    set.room.fill(Infinity);
    applyLook(set, { ...HAIR_LOOK, beardDensity: 0.3, moustacheReach: 3, beardPatchSize: 0 }, set.count, mod);
    expect(mod[0]).toBeLessThan(1);
  });

  it('draws the count asked for and frees its texture with the head', () => {
    const head = patch();
    const s = makeStrands(head, undefined, {}, 1000, { ...HAIR_LOOK, beardDensity: 1, beardCheekLine: 0 })!;
    expect(s.mesh.visible).toBe(false);
    s.setCount(400);
    expect(s.mesh.geometry.instanceCount).toBe(400);
    s.setLook({ ...HAIR_LOOK, beardDensity: 0.5, beardCheekLine: 0 });
    expect(s.mesh.geometry.instanceCount).toBe(200);
    expect(s.mesh.visible && s.under.visible).toBe(true);
    s.setCount(0);
    expect(s.mesh.visible || s.under.visible).toBe(false);
    s.dispose();
    expect(head.children).toHaveLength(0);
  });
});

describe('the moustache under the nose (owyn-9ah.122)', () => {
  it('draws no hair rooted or ending above its cards, or sticking out, under the tip of the nose', async () => {
    const meshes = await loadMeshes('public/models/head.glb');
    const head = meshes.get('head')!, unit = head.scale.x, mid = eyeMid(head)[0]!;
    const set = growStrands(head, meshes.get('facial-hair'), STRANDS_BY_TIER.high)!;
    // the moustache line: the highest card root near the midline
    const line = Math.max(...atlasCards(meshes.get('facial-hair'), head, (col) => col === 12).filter((c) => Math.abs(c.root.x - mid) * unit < NOSE_HALF).map((c) => c.root.y));
    const mod = new Float32Array(3 * set.count);
    // the longest, densest moustache the sliders allow: nothing hidden comes back
    applyLook(set, { ...HAIR_LOOK, beardLength: 2, beardMoustache: 2, beardDensity: 1, moustacheReach: 8 }, set.count, mod);
    const morph = new RootMorph(head, set);
    let drawn = 0, hidden = 0, ahead = 0, high = -Infinity;
    for (let i = 0; i < set.count; i++) {
      if (set.kind[i] !== KIND.moustache) continue;
      const root = morph.point(i, 0);
      if (Math.abs(root.x - mid) * unit >= NOSE_HALF) continue;
      if (set.grow[i] === HIDDEN) {
        hidden++;
        expect(mod[3 * i + 1]).toBe(0);
        continue;
      }
      if (!mod[3 * i + 1]) continue;
      drawn++;
      high = Math.max(high, root.y);
      // tips at the reviewed look (longer sliders only push hairs further down)
      for (const s of [0.5, 1]) ahead = Math.max(ahead, (morph.point(i, s, undefined, Math.min(set.grow[i]!, 0.42)).z - root.z) * unit);
      high = Math.max(high, morph.point(i, 1, undefined, Math.min(set.grow[i]!, 0.42)).y);
    }
    expect(hidden).toBeGreaterThan(50); // the strays this head had
    expect(drawn).toBeGreaterThan(100); // the moustache itself is still there
    expect((high - line) * unit).toBeLessThan(0.0002);
    expect(ahead).toBeLessThan(0.003);
  });
});
