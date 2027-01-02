import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { covers, hiddenStrands, seenFirst, strandPoint, type StrandInput, type View } from './hair-hidden';
import { atOnce } from './morph';

/** A camera a metre in front of a ball of a head. */
function view(over: Partial<View> = {}): View {
  const camera = new THREE.PerspectiveCamera(28, 0.5, 0.1, 10);
  camera.position.set(0, 0, 1);
  camera.updateMatrixWorld();
  return { view: camera.matrixWorldInverse.clone(), projection: camera.projectionMatrix.clone(), chest: new THREE.Matrix4(), pivot: new THREE.Vector3(0, -0.1, 0), unit: 1, ...over };
}
const ball = () => {
  const g = new THREE.SphereGeometry(0.1, 48, 32);
  return { position: g.getAttribute('position').array as Float32Array, index: g.index!.array };
};
/** Straight guides hanging from these places, one strand on each. */
function strands(at: Array<[number, number, number]>): StrandInput {
  const K = 2;
  const data = new Float32Array(at.length * K * 8);
  at.forEach(([x, y, z], g) => {
    for (let k = 0; k < K; k++) data.set([x, y - 0.01 * k, z, 0.02, 0, 0, 1, 0], 8 * (g * K + k));
  });
  return {
    data, points: K, unit: 1, eyeY: -1, curl: new THREE.Vector4(), poof: 0, segments: 4, stretch: 1, tierSegments: 4,
    root: Float32Array.from(at.flat()), info: Float32Array.from(at.flatMap((_, g) => [g, 0.01, 0, 0.5])),
  };
}

describe('strands the head hides', () => {
  const places: Array<[number, number, number]> = [[0, 0.01, -0.15], [0, 0.01, 0.15], [0.14, 0.01, -0.15], [0.098, 0.01, -0.05]];

  it('are those well behind it, not in front, beside it or near its edge', () => {
    const got = atOnce(hiddenStrands(strands(places), places.length, view(), ball()));
    expect([...got]).toEqual([1, 0, 0, 0]);
  });

  it('go with the chest below the chin, and what is off the screen is not seen', () => {
    // the chest moved the first one out beside the head
    const moved = view({ chest: new THREE.Matrix4().makeTranslation(0.12, 0, 0) });
    const s = { ...strands(places), eyeY: 1 };
    expect(atOnce(hiddenStrands(s, 1, moved, ball()))[0]).toBe(0);
    expect(atOnce(hiddenStrands(strands([[3, 0, 0]]), 1, view(), ball()))[0]).toBe(1);
  });

  it('follow the curl, as the shader draws it', () => {
    const s = strands(places), straight = new THREE.Vector3(), curled = new THREE.Vector3();
    expect(strandPoint(s, 0, 4, straight)).toBe(0);
    strandPoint({ ...s, curl: new THREE.Vector4(0.03, 0.01, 0.5, 1), poof: 1, info: Float32Array.from([0, 0.2, 1, 0.99]) }, 0, 3, curled);
    expect(curled.distanceTo(straight)).toBeGreaterThan(0.003);
  });

  it('are drawn last, everything else in its order', () => {
    const { order, seen } = seenFirst(Uint8Array.from([1, 0, 1, 0]), 6);
    expect([...order]).toEqual([1, 3, 0, 2, 4, 5]);
    expect(seen).toBe(2);
  });

  it('count only while the view stays near the one tested', () => {
    const was = view();
    const turned = (yaw: number, x = 0, chest = true) => {
      const m = new THREE.Matrix4().makeTranslation(was.pivot.x + x, was.pivot.y, 0).multiply(new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(yaw))).multiply(new THREE.Matrix4().makeTranslation(-was.pivot.x, -was.pivot.y, 0));
      return view({ view: was.view.clone().multiply(m), chest: chest ? m.clone().invert() : new THREE.Matrix4() });
    };
    expect(covers(was, view())).toBe(true);
    expect(covers(was, turned(7))).toBe(true);
    expect(covers(was, turned(12))).toBe(false);
    expect(covers(was, turned(0, 0.03))).toBe(false);
    // the chest turning along with the head is not what was tested
    expect(covers(was, turned(7, 0, false))).toBe(false);
    const wide = was.projection.clone();
    wide.elements[0] = wide.elements[0]! / 2;
    expect(covers(was, { ...was, projection: wide })).toBe(false);
  });
});

describe('long hair drawn without the hidden strands', () => {
  it('tests them after a while, leaves them out from the front and draws all from elsewhere or in wind', async () => {
    const pacer = await import('./pacer');
    const { HAIR_LOOK } = await import('./hairlook');
    const { LONG_BY_TIER, makeLongHair } = await import('./longhair');
    const { synthHead } = await import('./test/synth-head');
    let now = 100;
    const clock = vi.spyOn(pacer, 'frameTime').mockImplementation(() => now);
    const root = synthHead();
    const head = root.getObjectByName('head') as THREE.Mesh;
    const g = head.geometry, p = g.getAttribute('position');
    const scalp = new Float32Array(p.count), dens = g.getAttribute('_beard') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++)
      if (p.getY(i) > 0.17 || (p.getZ(i) < -0.04 && p.getY(i) > 0.08)) {
        scalp[i] = 1;
        dens.setX(i, 0.9);
      }
    g.setAttribute('_shellscalp', new THREE.BufferAttribute(scalp, 1));
    root.updateMatrixWorld(true);
    const wind = new THREE.Vector4();
    const long = makeLongHair(head, { ...LONG_BY_TIER.mid, strands: 600, guides: 60 }, { hairChest: { value: new THREE.Matrix4() }, hairWind: { value: wind } })!;
    long.setLook({ ...HAIR_LOOK, hairLength: 8 });
    const geo = long.mesh.geometry as THREE.InstancedBufferGeometry;
    const all = geo.instanceCount;
    const grown = () => Array.from(geo.getAttribute('lRoot').array);
    const made = grown();
    const camera = new THREE.PerspectiveCamera(28, 0.5, 0.1, 10);
    camera.position.set(0, 0.12, 1.2);
    camera.updateMatrixWorld();
    const renderer = { getRenderTarget: () => null, getDrawingBufferSize: (v: THREE.Vector2) => v.set(10, 600) };
    const draw = (frames: number) => {
      for (let i = 0; i < frames; i++) long.mesh.onBeforeRender(renderer as never, null as never, camera, null as never, null as never, null as never);
    };
    await vi.waitFor(() => {
      draw(50);
      expect(geo.instanceCount).toBeLessThan(all);
    }, { timeout: 20_000, interval: 1 });
    expect(grown()).not.toEqual(made);
    wind.set(0.008, 0, 0, 0);
    draw(1);
    expect(geo.instanceCount).toBe(all);
    wind.set(0, 0, 0, 0);
    draw(1);
    expect(geo.instanceCount).toBeLessThan(all);
    camera.position.set(1.2, 0.12, 0);
    camera.lookAt(0, 0.12, 0);
    camera.updateMatrixWorld();
    draw(1);
    expect(geo.instanceCount).toBe(all);
    // a new look: every strand again, in the order they were made
    long.setLook({ ...HAIR_LOOK, hairLength: 8 });
    expect(grown()).toEqual(made);
    clock.mockRestore();
    long.dispose();
  }, 30_000);
});
