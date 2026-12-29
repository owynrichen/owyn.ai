// The royal set dressing and the studio desk (owyn-wkk.71, .72).
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it, vi } from 'vitest';
import { bender, dogMoves, liven } from './dog';
import { weld } from './propkit';
import { contactsOf, PROPS, seatConsole } from './props';
import { cloth, DAIS, gem, gems } from './regalia';
import { POSE_DEFS } from './pose';

const meshes = (o: THREE.Object3D) => {
  const found: THREE.Mesh[] = [];
  o.traverse((m) => void ((m as THREE.Mesh).isMesh && found.push(m as THREE.Mesh)));
  return found;
};
const triangles = (o: THREE.Object3D) => meshes(o).reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3, 0);

describe('the throne room', () => {
  const royal = POSE_DEFS.royal!;

  it('stands him on a dais as high as the pose says', () => {
    expect(royal.lift).toBe(DAIS.lift);
    const dais = PROPS.dais!();
    const box = new THREE.Box3().setFromObject(dais.group);
    expect(box.max.y).toBeLessThan(0.03);
    expect(box.min.y).toBeCloseTo(-DAIS.lift, 1);
  });

  it('keeps the dais under the throne, the dog and his feet', () => {
    for (const { id, at } of royal.props!)
      if (id === 'throne' || id === 'dog') {
        expect(at![0]).toBeGreaterThan(DAIS.left);
        expect(at![1]).toBeLessThan(DAIS.front);
      }
  });

  it('is drawn in few calls and within the triangle budget', () => {
    const all = ['dais', 'regalia', 'throne'].map((id) => PROPS[id]!().group);
    expect(all.reduce((n, g) => n + meshes(g).length, 0)).toBeLessThan(30);
    expect(all.reduce((n, g) => n + triangles(g), 0)).toBeLessThan(60_000);
  });

  it('has jewels, set in gilt', () => {
    const group = new THREE.Group();
    const stones = gems();
    gem(group, stones[0]!, new THREE.MeshStandardMaterial(), 0.02, [0, 1, 0]);
    expect(stones).toHaveLength(4);
    expect(meshes(group)).toHaveLength(2);
  });

  it('lays cloth where it is told', () => {
    const g = cloth((u, v) => [u, 2, v], 4, 4);
    const box = new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute);
    expect(box.min.toArray()).toEqual([0, 2, 0]);
    expect(box.max.toArray()).toEqual([1, 2, 1]);
  });
});

describe('weld', () => {
  it('joins still meshes of a material and keeps their places', () => {
    const group = new THREE.Group();
    group.position.set(5, 0, 0);
    const material = new THREE.MeshStandardMaterial();
    for (const x of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(), material);
      m.position.x = x;
      group.add(m);
    }
    weld(group);
    expect(meshes(group)).toHaveLength(1);
    const box = new THREE.Box3().setFromObject(group);
    expect([box.min.x, box.max.x]).toEqual([3.5, 6.5]);
  });
});

describe('the dog', () => {
  it('holds still when motion is reduced', () => {
    expect(dogMoves(12.3, true)).toEqual({ chest: 1, turn: 0, nod: 0, wag: 0 });
  });

  it('breathes, looks about and wags, none of it far', () => {
    const seen = Array.from({ length: 600 }, (_, i) => dogMoves(i / 5, false));
    for (const m of seen) {
      expect(Math.abs(m.chest - 1)).toBeLessThan(0.02);
      expect(Math.abs(m.turn)).toBeLessThan(0.33);
      expect(Math.abs(m.wag)).toBeLessThan(0.31);
    }
    expect(Math.max(...seen.map((m) => Math.abs(m.turn)))).toBeGreaterThan(0.2);
    expect(Math.max(...seen.map((m) => Math.abs(m.wag)))).toBeGreaterThan(0.1);
  });

  it('turns a bone about an axis of the dog, whatever its parent does', () => {
    const parent = new THREE.Group(), bone = new THREE.Object3D();
    parent.rotation.z = Math.PI / 2;
    parent.add(bone);
    parent.updateMatrixWorld(true);
    const forward = () => new THREE.Vector3(0, 0, 1).applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion()));
    const before = forward();
    bender(bone, new THREE.Vector3(0, 1, 0))(0.4);
    parent.updateMatrixWorld(true);
    expect(forward().angleTo(before)).toBeCloseTo(0.4 * Math.sin(before.angleTo(new THREE.Vector3(0, 1, 0))), 1);
  });

  it('moves the loaded model’s bones', () => {
    const scene = new THREE.Group();
    const named = (name: string, parent: THREE.Object3D) => {
      const o = new THREE.Object3D();
      o.name = name;
      parent.add(o);
      return o;
    };
    const chest = named('chest', scene), neck = named('neck1', chest), head = named('head', neck);
    for (const n of ['clavicleL', 'clavicleR']) named(n, chest);
    named('tail2', scene);
    const move = liven(scene);
    const rest = head.quaternion.clone();
    move(14, false);
    expect(chest.scale.x).not.toBe(1);
    expect(neck.scale.x * chest.scale.x).toBeCloseTo(1);
    expect(head.quaternion.angleTo(rest)).toBeGreaterThan(0.01);
    move(14, true);
    expect(chest.scale.x).toBe(1);
  });

  it('is a prop that waits for its model', () => {
    const d = PROPS.dog!();
    expect(() => d.update!(1, 900, false)).not.toThrow();
  });
});

describe('the studio desk', () => {
  it('turns the console’s front to him and stands it on the desk', () => {
    const scene = new THREE.Group();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.15, 0.455).translate(0, 0.075, 0)));
    const box = new THREE.Box3().setFromObject(seatConsole(scene, 0.665));
    expect(box.min.x).toBeCloseTo(-0.145, 3);
    expect(box.min.y).toBeCloseTo(0.665, 3);
    expect(scene.children[0]!.castShadow).toBe(true);
  });

  it('keeps the hand’s places where the pose has them', () => {
    const t = PROPS.desk!();
    const floor = new THREE.Group();
    floor.add(t.group);
    const c = contactsOf([t], floor);
    expect(c.handL!.at).toEqual([-0.19, expect.closeTo(0.718), 0.04]);
    expect(c.elbowL!.at).toEqual([-0.19, expect.closeTo(0.718), -0.24]);
    expect(c.fader!.at[0]).toBeGreaterThan(-0.14);
  });
});

describe('downloaded models', () => {
  it('are put in their props when they arrive', () => {
    const load = vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, got) => {
      const scene = new THREE.Group();
      scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
      got({ scene } as never);
    });
    vi.stubGlobal('document', {});
    try {
      for (const id of ['plane', 'desk', 'dog']) {
        const t = PROPS[id]!();
        t.update?.(1, 900, false);
        expect(meshes(t.group).some((m) => m.geometry.type === 'BoxGeometry'), id).toBe(true);
      }
      expect(load.mock.calls.map(([url]) => url)).toEqual(['/scenes/props/plane.glb', '/scenes/props/console.glb', '/scenes/props/dog.glb']);
    } finally {
      vi.unstubAllGlobals();
      load.mockRestore();
    }
  });
});
