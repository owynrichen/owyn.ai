import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { joinBody, matchRings, neckRing, neckWeights, poseBody, RING, skinHead, spread, stillRing } from './body';
import { makeBody, makeHead } from './test/synth-body';

const UNIT = 0.001;
function joined(shift?: THREE.Vector3) {
  const root = makeHead(), scene = new THREE.Scene(), pivot = new THREE.Group(), bone = new THREE.Bone();
  expect(stillRing(root, UNIT)).toBe(true);
  const centre = new THREE.Vector3(0, -0.11, 0), holder = new THREE.Group();
  pivot.position.copy(centre);
  holder.position.copy(centre).negate();
  scene.add(pivot);
  pivot.add(holder);
  holder.add(bone);
  const head = skinHead(root, bone)!;
  holder.add(root);
  scene.updateMatrixWorld(true);
  const body = joinBody(makeBody(shift), head, bone, new THREE.Vector3(), UNIT)!;
  scene.add(body.group);
  scene.updateMatrixWorld(true);
  return { scene, pivot, centre, head, body, bone };
}
const at = (m: THREE.SkinnedMesh, i: number) => m.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(m.matrixWorld);

describe('neck edge', () => {
  it('is found, and every key leaves it still while the rest of the head keeps its motion', () => {
    const root = makeHead();
    root.updateMatrixWorld(true);
    const head = root.getObjectByName('head') as THREE.Mesh, ring = neckRing(head)!;
    expect(ring).toHaveLength(RING);
    expect(stillRing(root, UNIT)).toBe(true);
    const d = head.geometry.morphAttributes.position![0]!, p = head.geometry.getAttribute('position');
    for (const v of ring) for (const i of v) expect(d.getX(i)).toBe(0);
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0 && p.getY(i) > -0.11) expect(d.getX(i)).toBeCloseTo(0.007, 6);
  });
  it('is null on a head cut another way', () => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 2, 20, 1, true));
    expect(neckRing(m)).toBeNull();
  });
  it('matches the two edges whatever their start and direction', () => {
    const a = Array.from({ length: 12 }, (_, i) => new THREE.Vector3(Math.cos(i / 2), i * i * 0.01, Math.sin(i / 2)));
    const b = a.map((_, i) => a[(17 - i) % 12]!.clone().addScalar(3));
    expect(matchRings(a, b).map((k) => b[k]!.clone().subScalar(3).distanceTo(a[matchRings(a, b).indexOf(k)]!) < 1e-9)).not.toContain(false);
  });
});

describe('shares', () => {
  it('run evenly between fixed points', () => {
    const v = spread([[0, 1, 1], [1, 2, 1], [2, 3, 1]], new Float32Array([0, 0, 0, 3]), new Uint8Array([1, 0, 0, 1]));
    expect(v[1]).toBeCloseTo(1, 3);
    expect(v[2]).toBeCloseTo(2, 3);
  });
  it('give the neck bone the first part, the head bone the rest, and sum to one', () => {
    const base = [0.75, 0.25, 0, 0];
    expect(neckWeights(0, base, 2, 3)).toEqual([[0, 0.75], [1, 0.25]]);
    expect(neckWeights(0.4, base, 2, 3)).toEqual([[2, 1]]);
    expect(neckWeights(1, base, 2, 3)).toEqual([[3, 1]]);
    for (const s of [0.1, 0.3, 0.7]) expect(neckWeights(s, base, 2, 3).reduce((a, [, w]) => a + w, 0)).toBeCloseTo(1, 9);
  });
});

describe('joined body', () => {
  it.each([[0, 0], [25, 0], [-25, 0], [0, 15], [25, 15], [-25, -15]])('has no gap at turn %i, nod %i, also with a key on and a body from elsewhere', (turn, nod) => {
    const { scene, pivot, centre, head, body } = joined(new THREE.Vector3(0.004, -0.006, 0.003));
    head.morphTargetInfluences![0] = 1;
    pivot.rotation.set(THREE.MathUtils.degToRad(nod), THREE.MathUtils.degToRad(turn), 0, 'YXZ');
    scene.updateMatrixWorld(true);
    poseBody(body, pivot, centre, new THREE.Quaternion());
    scene.updateMatrixWorld(true);
    body.skeleton.update();
    const edge = body.ring.map((v) => at(head, v[0]!));
    for (let i = 0; i < RING; i++) expect(Math.min(...edge.map((p) => p.distanceTo(at(body.skin, i))))).toBeLessThan(1e-6);
    // the skin under the collar stays with the chest
    const last = body.skin.geometry.getAttribute('position').count - 1, still = at(body.skin, last);
    pivot.rotation.set(0, 0, 0);
    scene.updateMatrixWorld(true);
    poseBody(body, pivot, centre, new THREE.Quaternion());
    scene.updateMatrixWorld(true);
    expect(at(body.skin, last).distanceTo(still)).toBeLessThan(1e-7);
  });

  it('leaves everything above the neck exactly where the rigid head would be', () => {
    const { scene, pivot, centre, head, body, bone } = joined();
    const rest = at(head, 0);
    pivot.rotation.set(0.2, 0.4, 0.05, 'YXZ');
    scene.updateMatrixWorld(true);
    poseBody(body, pivot, centre, new THREE.Quaternion());
    scene.updateMatrixWorld(true);
    expect(at(head, 0).distanceTo(rest.applyMatrix4(bone.matrixWorld))).toBeLessThan(1e-7);
  });

  it('turns as a whole with the view', () => {
    const { scene, pivot, centre, body } = joined();
    const last = body.skin.geometry.getAttribute('position').count - 1, p = at(body.skin, last), first = at(body.skin, 0);
    const orbit = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 1.2, 0, 'YXZ'));
    pivot.quaternion.copy(orbit);
    scene.updateMatrixWorld(true);
    poseBody(body, pivot, centre, orbit);
    scene.updateMatrixWorld(true);
    const turned = (v: THREE.Vector3) => v.sub(centre).applyQuaternion(orbit).add(centre);
    expect(at(body.skin, last).distanceTo(turned(p))).toBeLessThan(1e-7);
    expect(at(body.skin, 0).distanceTo(turned(first))).toBeLessThan(1e-7);
  });

  it('has the same normal on both sides of the edge', () => {
    const { head, body } = joined();
    const a = head.geometry.getAttribute('normal'), b = body.skin.geometry.getAttribute('normal');
    const p = body.ring.map((v) => ({ at: at(head, v[0]!), n: new THREE.Vector3().fromBufferAttribute(a, v[0]!) }));
    for (let i = 0; i < RING; i++) {
      const here = at(body.skin, i), mate = p.reduce((x, y) => (y.at.distanceTo(here) < x.at.distanceTo(here) ? y : x));
      expect(mate.n.distanceTo(new THREE.Vector3().fromBufferAttribute(b, i))).toBeLessThan(1e-6);
    }
  });

  it('refuses a head without the usual edge', () => {
    const root = new THREE.Group(), m = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.2, 20, 4, true));
    m.name = 'head';
    root.add(m);
    const bone = new THREE.Bone(), head = skinHead(root, bone)!;
    root.updateMatrixWorld(true);
    expect(joinBody(makeBody(), head, bone, new THREE.Vector3(), UNIT)).toBeNull();
  });
});
