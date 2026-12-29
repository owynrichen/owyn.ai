// What the props are built from (src/props.ts, src/regalia.ts).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { blobMaterial } from './blob-shadow';

/**
 * A named place on a prop for a hand, elbow, seat or foot: an empty called `contact.<name>` whose +y is the way out of the
 * surface. L and R are his.
 */
export function contact(group: THREE.Group, name: string, at: [number, number, number], normal: [number, number, number] = [0, 1, 0]) {
  const o = new THREE.Object3D();
  o.name = `contact.${name}`;
  o.position.set(...at);
  o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...normal).normalize());
  group.add(o);
}

export const std = (color: string, roughness: number, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

export function mesh(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, at: [number, number, number] = [0, 0, 0], turn: [number, number, number] = [0, 0, 0]) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(...at);
  m.rotation.set(...turn);
  m.castShadow = m.receiveShadow = true;
  group.add(m);
  return m;
}

export const lathe = (profile: Array<[number, number]>, sides = 32) => new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), sides);

/** a soft dark patch where something stands on the floor */
export function shadow(group: THREE.Group, wide: number, deep: number, dark = 0.75) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(wide, deep).rotateX(-Math.PI / 2),
    blobMaterial(dark, 1.4),
  );
  m.position.y = 0.003;
  m.renderOrder = -1;
  group.add(m);
}

/** The still meshes of a prop joined by material: one draw each. */
export function weld(group: THREE.Group) {
  group.updateMatrixWorld(true);
  const back = group.matrixWorld.clone().invert();
  const parts = new Map<THREE.Material, { meshes: THREE.Mesh[]; geometries: THREE.BufferGeometry[] }>();
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !(m.material instanceof THREE.MeshStandardMaterial)) return;
    const got = parts.get(m.material) ?? { meshes: [], geometries: [] };
    parts.set(m.material, got);
    got.meshes.push(m);
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    got.geometries.push(g.applyMatrix4(back.clone().multiply(m.matrixWorld)));
  });
  for (const [material, { meshes, geometries }] of parts) {
    const joined = mergeGeometries(geometries);
    if (!joined) continue;
    for (const m of meshes) m.removeFromParent(), m.geometry.dispose();
    mesh(group, joined, material);
  }
  return group;
}

/** A model from public/scenes/props/, handed over when it has loaded. (None in tests; a failed load leaves it out.) */
export function fromFile(name: string, got: (scene: GLTF['scene']) => void) {
  if (typeof document === 'undefined') return;
  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(`/scenes/props/${name}.glb`, ({ scene }) => got(scene));
}
