// Every outfit's upper garments sat down as the page sits them (src/seat.ts: hems to the thighs, the thighs level): nothing
// below the hips is left standing, and no piece is torn by it.
import { expect, test } from 'vitest';
import * as THREE from 'three';
import { HIP, seatWeights } from '../../src/seat.ts';
import { ARM_BONES, fit, LEG_BONES, type V } from './fit.ts';
import { lowerGarments } from './legs.ts';
import { garments } from './garments.ts';

test('sat down, the hems go with the thighs and nothing tears', async () => {
  const f = await fit(), g = garments(f);
  const hips = f.legs.joints.hips!;
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  const worst: Record<string, number> = {};
  const low: Record<string, number> = {};
  for (const [name, parts] of Object.entries(g))
    for (const part of parts) {
      const moved = part.mesh.P.map((q, i): V => {
        const own = (part.W?.[i] ?? []).flatMap((w, b): Array<[number, number]> => (w ? [[b, w]] : []));
        const w = seatWeights(q[0], q[1], own, [-1, -2], (b) => ARM_BONES.includes(b));
        const thigh = w.reduce((s, [b, k]) => s + (b < 0 ? k : 0), 0);
        const at = new THREE.Vector3(...q).sub(new THREE.Vector3(q[0], hips[1], hips[2])).applyQuaternion(turn).add(new THREE.Vector3(q[0], hips[1], hips[2]));
        return new THREE.Vector3(...q).lerp(at, thigh).toArray() as V;
      });
      for (const t of part.mesh.F)
        for (let k = 0; k < 3; k++) {
          const a = t[k]!, b = t[(k + 1) % 3]!;
          const was = new THREE.Vector3(...part.mesh.P[a]!).distanceTo(new THREE.Vector3(...part.mesh.P[b]!));
          if (was > 4) worst[name] = Math.max(worst[name] ?? 0, new THREE.Vector3(...moved[a]!).distanceTo(new THREE.Vector3(...moved[b]!)) / was);
        }
      for (const [i, p] of moved.entries()) if (part.mesh.P[i]![1] < HIP - 40 && Math.abs(p[0]) < 200) low[name] = Math.min(low[name] ?? 0, p[1]);
    }
  for (const [name, k] of Object.entries(worst)) expect(k, `${name} stretched`).toBeLessThan(3.5);
  // nothing hangs further than a cushion's depth below the hip joints (the seat is about 85 below them)
  for (const [name, y] of Object.entries(low)) expect(y, `${name} through the seat`).toBeGreaterThan(HIP - 220);
  expect(Object.keys(low).length).toBeGreaterThan(0);
}, 120_000);

test('sat down, nothing on his legs tears at hip or knee', async () => {
  const f = await fit(), j = f.legs.joints;
  // the thighs level, the shins upright again: each leg bone's turn about its joint, as the page's IK has it sitting
  const bend = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  const hip = (s: string) => new THREE.Vector3(...j[`thigh${s}`]!), knee = (s: string) => new THREE.Vector3(...j[`shin${s}`]!);
  const moves = LEG_BONES.map((name) => {
    const s = name.at(-1)!, kind = name.slice(0, -2);
    if (kind === 'thigh') return (p: THREE.Vector3) => p.sub(hip(s)).applyQuaternion(bend).add(hip(s));
    if (kind === 'shin' || kind === 'foot' || kind === 'toe') return (p: THREE.Vector3) => p.add(knee(s).sub(hip(s)).applyQuaternion(bend).add(hip(s)).sub(knee(s)));
    return (p: THREE.Vector3) => p;
  });
  const worst: Record<string, number> = {};
  for (const [name, parts] of Object.entries(lowerGarments(f.legs)))
    for (const part of parts) {
      const moved = part.mesh.P.map((q, i) => {
        const sum = new THREE.Vector3(), v = new THREE.Vector3();
        let total = 0;
        part.W![i]!.forEach((w, b) => {
          if (w) sum.addScaledVector(moves[b]!(v.set(...q)), w), (total += w);
        });
        return sum.divideScalar(total);
      });
      for (const t of part.mesh.F)
        for (let k = 0; k < 3; k++) {
          const a = t[k]!, b = t[(k + 1) % 3]!;
          const grew = moved[a]!.distanceTo(moved[b]!) - new THREE.Vector3(...part.mesh.P[a]!).distanceTo(new THREE.Vector3(...part.mesh.P[b]!));
          worst[name] = Math.max(worst[name] ?? 0, grew);
        }
    }
  // (mm an edge grows: the crotch's coarse edges open furthest)
  for (const [name, grew] of Object.entries(worst)) expect(grew, `${name} torn`).toBeLessThan(135);
  // the state coat's skirts go with the thighs: none of them stays hanging below the seat
  const thighs: [number, number] = [LEG_BONES.indexOf('thigh.L'), LEG_BONES.indexOf('thigh.R')];
  for (const part of lowerGarments(f.legs)['coat-royal-skirt']!)
    for (const [i, q] of part.mesh.P.entries()) {
      const own = part.W![i]!.flatMap((w, b): Array<[number, number]> => (w ? [[b, w]] : []));
      const sum = new THREE.Vector3(), v = new THREE.Vector3();
      for (const [b, w] of seatWeights(q[0], q[1], own, thighs, () => false)) sum.addScaledVector(moves[b]!(v.set(...q)), w);
      expect(sum.y, 'skirt below the seat').toBeGreaterThan(HIP - 230);
    }
}, 120_000);
