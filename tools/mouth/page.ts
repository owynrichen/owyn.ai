// The client's own avatar (its lights and tooth/tongue materials) with clay skin, framed on the mouth; driven by shots.ts.
import * as THREE from 'three';
import { createAvatar, type Avatar } from '../../src/avatar';
import type { Tier } from '../../src/skin';

let avatar: Avatar;
let pose = { yaw: 0, dist: 0.3, drop: 0.2 };
const mouth = new THREE.Vector3();

async function load(headUrl: string, tier: Tier, clay: boolean, hair: boolean) {
  avatar = createAvatar(document.getElementById('stage')!, { headUrl, tier, clay: clay ? true : 'skin' });
  if (!(await avatar.ready)) throw new Error('head did not load');
  const { scene, camera } = avatar.sceneDebugHost();
  scene.traverse((o) => {
    if (!hair && /hair|shell|beard/i.test(o.name)) o.visible = false;
  });
  const box = new THREE.Box3().setFromObject(scene.getObjectByName('teeth-upper')!);
  darkBag(scene.getObjectByName('head') as THREE.Mesh, box);
  mouth.set((box.min.x + box.max.x) / 2, box.min.y - 0.004, box.max.z);
  avatar.onFrame(() => {
    const a = THREE.MathUtils.degToRad(pose.yaw);
    camera.fov = 14;
    camera.position.set(mouth.x + Math.sin(a) * pose.dist, mouth.y + pose.dist * pose.drop, mouth.z + Math.cos(a) * pose.dist);
    camera.lookAt(mouth);
    camera.updateProjectionMatrix();
  });
}

/** The mouth's walls and bag are part of the head mesh, so clay skin paints them pale: show them near black, as in the real texture. */
function darkBag(head: THREE.Mesh, teeth: THREE.Box3) {
  const geo = head.geometry, pos = geo.getAttribute('position'), index = geo.getIndex()!;
  const root = Array.from({ length: pos.count }, (_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]!)));
  const weld = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const k = [pos.getX(i), pos.getY(i), pos.getZ(i)].join();
    if (weld.has(k)) root[find(i)] = find(weld.get(k)!);
    else weld.set(k, i);
  }
  const ix = Array.from(index.array);
  for (let t = 0; t < ix.length; t += 3) for (const j of [1, 2]) root[find(ix[t + j]!)] = find(ix[t]!);
  const size = new Map<number, number>();
  for (const i of ix) size.set(find(i), (size.get(find(i)) ?? 0) + 1);
  const main = [...size].sort((a, b) => b[1] - a[1])[0]![0];
  // walls: behind the lips, facing the middle of the mouth
  const nrm = geo.getAttribute('normal'), nm = new THREE.Matrix3().getNormalMatrix(head.matrixWorld);
  const mid = teeth.getCenter(new THREE.Vector3()).setY(teeth.min.y);
  const [p, n] = [new THREE.Vector3(), new THREE.Vector3()];
  const inside = (i: number) => {
    p.fromBufferAttribute(pos, i).applyMatrix4(head.matrixWorld);
    n.fromBufferAttribute(nrm, i).applyMatrix3(nm);
    return Math.abs(p.x - mid.x) < 0.045 && Math.abs(p.y - mid.y) < 0.035 && p.z < teeth.max.z + 0.002 && n.dot(p.sub(mid)) < 0;
  };
  const part = (bag: boolean) => ix.filter((_, k) => {
    const t = k - (k % 3);
    return (find(ix[t]!) !== main || [0, 1, 2].every((j) => inside(ix[t + j]!))) === bag;
  });
  const dark = new THREE.Mesh(geo.clone(), new THREE.MeshStandardMaterial({ color: 0x1c0b0a, roughness: 0.8, side: head.material instanceof THREE.Material ? head.material.side : THREE.DoubleSide }));
  dark.geometry.setIndex(part(true));
  geo.setIndex(part(false));
  dark.morphTargetInfluences = head.morphTargetInfluences;
  dark.morphTargetDictionary = head.morphTargetDictionary;
  head.add(dark);
}

/** weights, and the camera: yaw (degrees) round the mouth, distance (m), height over the mouth per metre */
async function show(w: Record<string, number>, view: Partial<typeof pose> = {}) {
  pose = { yaw: 0, dist: 0.3, drop: 0.2, ...view };
  avatar.setVisemes(w, 0);
  for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
}
Object.assign(window, { mouth: { load, show } });
