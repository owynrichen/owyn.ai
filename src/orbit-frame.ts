import * as THREE from 'three';

/** Use the current geometry, not the conservative bounds covering all possible morphs at once. */
export function measureNeck(head: THREE.Object3D) {
  const bounds = new THREE.Box3().setFromObject(head, true);
  const centre = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  return {
    bounds,
    centre,
    size,
    neck: new THREE.Vector3(centre.x, bounds.min.y + size.y * 0.1, centre.z - size.z * 0.1),
  };
}
