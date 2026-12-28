import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { clipUniforms, setClip } from './hairclip';
import { CATALOGUE, chooseWear, needsBody, OUTFITS, PLAIN_WEAR, ROOM_WEAR, SLOTS } from './wardrobe';

describe('chooseWear', () => {
  test('a room dresses him, an explicit choice wins, the rest is plain', () => {
    expect(chooseWear({}, null)).toEqual(PLAIN_WEAR);
    expect(chooseWear({}, 'study').outfit).toBe('suit');
    expect(OUTFITS.suit!.parts).toContain('tie');
    expect(OUTFITS['suit-open']!.parts).not.toContain('tie');
    expect(chooseWear({ outfit: 'flight' }, 'study').outfit).toBe('flight');
    expect(chooseWear({ outfit: 'pyjamas' }, 'nowhere')).toEqual(PLAIN_WEAR);
  });
  test('a wig and a hat take each other\'s default off', () => {
    expect(chooseWear({ wig: 'black' }, 'hangar').hat).toBe('none');
    expect(chooseWear({ hat: 'beanie' }, 'royal').wig).toBe('none');
    expect(chooseWear({ hat: 'beanie', wig: 'white' }, null)).toMatchObject({ hat: 'beanie', wig: 'white' });
  });
  test('every room default is in the catalogue', () => {
    for (const wear of Object.values(ROOM_WEAR)) for (const s of SLOTS) if (wear[s]) expect(Object.keys(CATALOGUE[s])).toContain(wear[s]);
  });
  test('only garments need the body', () => {
    expect(needsBody({ ...PLAIN_WEAR, hat: 'beret' })).toBe(false);
    expect(needsBody({ ...PLAIN_WEAR, outfit: 'suit' })).toBe(true);
  });
});

describe('hair clip', () => {
  const u = clipUniforms(), view = new THREE.Matrix4().makeTranslation(0, 0, -1), eyeMid = new THREE.Vector3(0, 0.1, 0);
  /** the shader's test, on a point in view space */
  const covered = (p: THREE.Vector3) => {
    const pl = u.hairClipPlane.value, at = (v: THREE.Vector4) => v.x * p.x + v.y * p.y + v.z * p.z;
    if (at(pl) > pl.w) return true;
    if (u.hairClipBalls.value.some((b) => p.distanceTo(new THREE.Vector3(b.x, b.y, b.z)) < b.w)) return true;
    return Math.abs(at(u.hairClipSlabZ.value) - u.hairClipSlabZ.value.w) < u.hairClipSlabW.value && at(u.hairClipSlabY.value) > u.hairClipSlabY.value.w;
  };
  /** head space mm from between the eyes to view space */
  const head = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).multiplyScalar(0.001).add(eyeMid).applyMatrix4(view);

  test('nothing is covered before a hat, not even right at the camera', () => {
    expect(covered(new THREE.Vector3(0, 0, -0.1))).toBe(false);
    setClip(u, null, view, eyeMid, 0.001);
    expect(covered(head(0, 200, 0))).toBe(false);
  });
  test('a plane, balls and a slab, then off again', () => {
    setClip(u, { plane: [0, 1, 0, 50] }, view, eyeMid, 0.001);
    expect([covered(head(0, 60, 0)), covered(head(0, 40, 0))]).toEqual([true, false]);
    setClip(u, { balls: [[80, 0, 0, 30]] }, view, eyeMid, 0.001);
    expect([covered(head(70, 0, 0)), covered(head(-70, 0, 0)), covered(head(0, 60, 0))]).toEqual([true, false, false]);
    setClip(u, { slab: [-20, 0, 40, 0] }, view, eyeMid, 0.001);
    expect([covered(head(0, 60, -10)), covered(head(0, 60, 10)), covered(head(0, 30, -10))]).toEqual([true, false, false]);
    setClip(u, null, view, eyeMid, 0.001);
    expect(covered(head(0, 60, -10))).toBe(false);
  });
});
