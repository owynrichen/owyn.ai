import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CLIP_NAME, ClipLayer, clipUrl, parseClip, retarget } from './clips';
import { bone } from './rig';

const v = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);
/** a skeleton from places at rest: name → [parent, place] */
function skeleton(spec: Record<string, [string | null, THREE.Vector3]>, name: (n: string) => string) {
  const by: Record<string, THREE.Bone> = {}, root = new THREE.Group();
  for (const [n, [parent, at]] of Object.entries(spec)) {
    const b = (by[n] = Object.assign(new THREE.Bone(), { name: name(n) }));
    b.position.copy(at).sub(parent ? spec[parent]![1] : v(0, 0));
    (parent ? by[parent]! : root).add(b);
  }
  return { by, root, bones: Object.values(by) };
}
// ours: the arm hanging out at an angle; the source: a T-pose under Unreal's names
const ours = () => skeleton({ chest: [null, v(0, 0)], clavicleL: ['chest', v(0.02, 0.1)], upperarmL: ['clavicleL', v(0.2, 0.1)], forearmL: ['upperarmL', v(0.3, -0.15)], handL: ['forearmL', v(0.36, -0.36)] }, bone);
const theirs = () => skeleton({ spine_03: [null, v(0, 0)], clavicle_l: ['spine_03', v(0.02, 0.1)], upperarm_l: ['clavicle_l', v(0.2, 0.1)], lowerarm_l: ['upperarm_l', v(0.5, 0.1)], hand_l: ['lowerarm_l', v(0.75, 0.1)] }, (n) => n);
const direction = (root: THREE.Object3D, a: string, b: string) => {
  root.updateMatrixWorld(true);
  return root.getObjectByName(bone(b))!.getWorldPosition(v(0, 0)).sub(root.getObjectByName(bone(a))!.getWorldPosition(v(0, 0))).normalize();
};

describe('retarget', () => {
  it("lays the body's arm where the source's is, whatever each rig's rest pose", () => {
    const source = theirs(), target = ours();
    const still = new THREE.AnimationClip('still', 1, [new THREE.QuaternionKeyframeTrack('clavicle_l.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1])]);
    const clip = retarget({ scene: source.root, clip: still }, target.bones);
    new ClipLayer(clip, target.bones, new Map()).apply(0, false);
    const arm = direction(target.root, 'upperarmL', 'forearmL');
    expect(arm.x).toBeCloseTo(1, 3);
    expect(arm.y).toBeCloseTo(0, 3);
  });

  it('plays the clip while the arms rest, and leaves it as they gesture', () => {
    const t = ours(), arm = t.by.upperarmL!;
    const turned = (angle: number) => new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), angle);
    const clip = new THREE.AnimationClip('a', 1, [new THREE.QuaternionKeyframeTrack(`${bone('upperarmL')}.quaternion`, [0, 1], [...turned(0.3).toArray(), ...turned(0.3).toArray()])]);
    const layer = new ClipLayer(clip, t.bones, new Map());
    arm.quaternion.identity();
    layer.apply(0.1);
    expect(arm.quaternion.angleTo(turned(0.3))).toBeCloseTo(0, 5);
    arm.quaternion.copy(turned(-1));
    layer.apply(0.1);
    expect(arm.quaternion.angleTo(turned(-1))).toBeCloseTo(0, 5);
  });

  it.each(['idle-subtle', 'idle-talking'])('hangs the arms of the shipped clip %s', async (name) => {
    const file = readFileSync(`public/anims/${name}.glb`);
    const source = await parseClip(name, file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
    const t = ours();
    const clip = retarget(source, t.bones);
    expect(clip.tracks.length).toBeGreaterThanOrEqual(4);
    const layer = new ClipLayer(clip, t.bones, new Map());
    for (let i = 0; i < 10; i++) {
      layer.apply(clip.duration / 10, false);
      expect(direction(t.root, 'upperarmL', 'forearmL').y).toBeLessThan(-0.5);
    }
  });

  it('takes only a plain file name', () => {
    expect(CLIP_NAME.test('idle-talking')).toBe(true);
    expect(CLIP_NAME.test('wave.fbx')).toBe(true);
    expect(CLIP_NAME.test('../secret')).toBe(false);
    expect(clipUrl('idle-subtle')).toBe('/anims/idle-subtle.glb');
  });
});
