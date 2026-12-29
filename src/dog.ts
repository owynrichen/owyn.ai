// The royal dog (owyn-wkk.71): a golden retriever sitting at the foot of the throne (public/scenes/props/dog.glb, posed by
// tools/blender/props_import.py). Its life is moved here, a few bones at a time: breathing, a look about, the tail.
import * as THREE from 'three';
import { fromFile, shadow } from './propkit';
import type { Prop } from './props';

/** how far the dog's bones are moved at `t` seconds: radians, and the chest's size */
export function dogMoves(t: number, still: boolean) {
  if (still) return { chest: 1, turn: 0, nod: 0, wag: 0 };
  // a look to one side held a while, then back or across; never quite the same round
  const turn = 0.32 * Math.tanh(3 * Math.sin(t * 0.29)) * Math.max(0, Math.sin(t * 0.11 + 1));
  const nod = 0.05 * Math.sin(t * 0.37) + 0.03 * Math.sin(t * 0.83);
  // the tail sweeps the floor now and then
  const wag = 0.3 * Math.sin(t * 7) * Math.max(0, Math.sin(t * 0.23)) ** 6;
  return { chest: 1 + 0.018 * Math.sin(t * 2.4), turn, nod, wag };
}

/** A bone turned from how it lies about an axis of the dog (not its own). */
export function bender(bone: THREE.Object3D, axis: THREE.Vector3) {
  const rest = bone.quaternion.clone();
  const local = axis.clone();
  if (bone.parent) local.applyQuaternion(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert());
  const q = new THREE.Quaternion();
  return (angle: number) => void bone.quaternion.copy(q.setFromAxisAngle(local, angle).multiply(rest));
}

/** The loaded dog made ready, and what moves it. (three.js drops the dots from the bones' names.) */
export function liven(scene: THREE.Object3D) {
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    o.castShadow = o.receiveShadow = true;
    // (its box is the unposed one)
    o.frustumCulled = false;
  });
  const up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(1, 0, 0);
  const bend = (name: string, axis: THREE.Vector3) => {
    const bone = scene.getObjectByName(name);
    return bone ? bender(bone, axis) : () => {};
  };
  const neck = bend('neck1', up), head = bend('head', up);
  const bone = scene.getObjectByName('head');
  const tail = ['tail2', 'tail3', 'tail4'].map((n) => bend(n, up));
  const chest = scene.getObjectByName('chest');
  const against = ['clavicleL', 'clavicleR', 'neck1'].map((n) => scene.getObjectByName(n));
  // the nod is on top of the turn: its axis in the head's parent's frame
  const across = side.clone();
  if (bone?.parent) across.applyQuaternion(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert());
  const q = new THREE.Quaternion();
  return (t: number, still: boolean) => {
    const m = dogMoves(t, still);
    chest?.scale.setScalar(m.chest);
    for (const o of against) o?.scale.setScalar(1 / m.chest);
    neck(m.turn * 0.6);
    head(m.turn * 0.4);
    bone?.quaternion.premultiply(q.setFromAxisAngle(across, m.nod));
    tail.forEach((f, i) => f(m.wag * (1 - i * 0.2)));
  };
}

export function dog(): Prop {
  const group = new THREE.Group();
  let move: ReturnType<typeof liven> | undefined;
  shadow(group, 0.6, 0.85, 0.65);
  fromFile('dog', (scene) => {
    move = liven(scene);
    group.add(scene);
  });
  return { group, radius: 0.4, update: (t, _h, still) => move?.(t, still) };
}
