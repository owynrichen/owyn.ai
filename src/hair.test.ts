import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { isHairMaterial, setupHair, setWind, WIND_PRESETS } from './hair';

function head() {
  const root = new THREE.Group();
  const geo = new THREE.BoxGeometry(0.18, 0.1, 0.2).translate(0, 0.2, 0);
  const mat = new THREE.MeshStandardMaterial({ name: 'head-owyn-a4-hair', alphaTest: 0.4 });
  const hair = new THREE.Mesh(geo, mat);
  hair.name = 'hair';
  const facial = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.05), mat);
  facial.name = 'facial-hair';
  root.add(hair, facial);
  return root;
}

/** Runs the dynamics for `secs` while the head turns at `rate` rad/s about Y, returns the largest bend seen. */
function run(h: NonNullable<ReturnType<typeof setupHair>>, secs: number, rate: (t: number) => number) {
  let t = 0;
  let angle = 0;
  let max = 0;
  const m = new THREE.Matrix4();
  for (let i = 0; i < secs * 60; i++) {
    t += 1 / 60;
    angle += rate(t) / 60;
    vi.setSystemTime(t * 1000);
    m.makeRotationY(angle);
    h.update(m);
    for (const b of h.uniforms.hairBend.value) max = Math.max(max, b.length());
  }
  return max;
}

describe('hair', () => {
  it('recognises hair materials by name', () => {
    expect(isHairMaterial(new THREE.MeshStandardMaterial({ name: 'head-owyn-a4-hair' }))).toBe(true);
    expect(isHairMaterial(new THREE.MeshStandardMaterial({ name: 'skin' }))).toBe(false);
    expect(setupHair(new THREE.Group())).toBeNull();
    const a3 = head();
    a3.remove(a3.getObjectByName('facial-hair')!);
    expect(setupHair(a3)).toBeNull(); // a3's single hair mesh: different atlas, left alone
  });

  it('bends when the head turns, stays bounded and settles when it stops', () => {
    vi.useFakeTimers();
    const h = setupHair(head(), { reducedMotion: false })!;
    expect(run(h, 0.5, () => 0)).toBe(0);
    const turning = run(h, 0.6, (t) => (t < 0.3 ? 2 : -2)); // a quick nod-like turn and back
    expect(turning).toBeGreaterThan(0.001);
    expect(turning).toBeLessThanOrEqual(0.005 + 1e-9);
    run(h, 3, () => 0);
    expect(run(h, 0.1, () => 0)).toBeLessThan(0.0002);
    // violent motion never exceeds the clamp
    expect(run(h, 2, (t) => 40 * Math.sin(t * 30))).toBeLessThanOrEqual(0.005 + 1e-9);
    vi.useRealTimers();
  });

  it('works in world metres however the mesh is quantised and the head turned', () => {
    vi.useFakeTimers();
    const q = 0.13; // as the GLBs' meshopt dequantisation scale
    const quantised = (turn: THREE.Matrix4) => {
      const root = head();
      for (const n of ['hair', 'facial-hair']) (root.getObjectByName(n) as THREE.Mesh).geometry.scale(1 / q, 1 / q, 1 / q);
      return { h: setupHair(root, { reducedMotion: false })!, m: turn.clone().scale(new THREE.Vector3(q, q, q)) };
    };
    // the same swing of the head in the room, seen with the whole room turned: the sway turns with it
    const swing = (s: { h: NonNullable<ReturnType<typeof setupHair>>; m: THREE.Matrix4 }, turn: THREE.Matrix4) => {
      const out: THREE.Vector3[] = [];
      for (let i = 0; i < 40; i++) {
        vi.setSystemTime(1000 + (i * 1000) / 60);
        const x = 0.004 * Math.sin(i / 4);
        s.h.update(turn.clone().multiply(new THREE.Matrix4().makeTranslation(x, 0, 0)).multiply(s.m));
        out.push(...s.h.uniforms.hairBend.value.map((v) => v.clone()), ...s.h.uniforms.hairCentre.value.map((v) => v.clone()));
      }
      return out;
    };
    const id = new THREE.Matrix4();
    const plain = (() => {
      const h = setupHair(head(), { reducedMotion: false })!;
      return swing({ h, m: id }, id);
    })();
    for (const turn of [id, new THREE.Matrix4().makeRotationY(2)]) {
      const a = swing(quantised(id), turn);
      a.forEach((v, i) => expect(v.distanceTo(plain[i]!.clone().applyMatrix4(turn))).toBeLessThan(1e-6));
    }
    expect(Math.max(...plain.filter((_, i) => i % 12 < 6).map((v) => v.length()))).toBeGreaterThan(0.0001);
    vi.useRealTimers();
  });

  it('holds still with reduced motion', () => {
    vi.useFakeTimers();
    const h = setupHair(head(), { reducedMotion: true })!;
    run(h, 1, () => 3);
    expect(h.uniforms.hairGain.value).toBe(0);
    vi.useRealTimers();
  });

  it('blows in world space from the wind setting, per-card weights, off when still', () => {
    vi.useFakeTimers();
    const root = head();
    const h = setupHair(root, { reducedMotion: false })!;
    setWind(WIND_PRESETS.fan);
    h.update(new THREE.Matrix4());
    const w = h.uniforms.hairWind.value;
    expect(w.z).toBeCloseTo(-0.008 * 0.7); // from the front: blows toward -z
    expect(Math.hypot(w.x, w.y)).toBeLessThan(1e-9);
    // head turned and the mesh quantised: the wind stays where it is in the room
    h.update(new THREE.Matrix4().makeRotationY(Math.PI / 2).scale(new THREE.Vector3(0.13, 0.13, 0.13)));
    expect(w.z).toBeCloseTo(-0.008 * 0.7);
    expect(Math.hypot(w.x, w.y)).toBeLessThan(1e-9);
    const a = (root.getObjectByName('hair') as THREE.Mesh).geometry.getAttribute('hairWindW');
    for (let i = 0; i < a.count; i++) {
      expect(a.getX(i)).toBeGreaterThanOrEqual(0);
      expect(a.getX(i)).toBeLessThanOrEqual(1.3);
    }
    setWind(WIND_PRESETS.off);
    h.update(new THREE.Matrix4());
    expect(h.uniforms.hairWind.value.length()).toBe(0);
    vi.useRealTimers();
  });
});
