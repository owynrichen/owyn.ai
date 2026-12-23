// Debug-only viewport marker (shown with the camera debug window): a ring where the gaze ray from the eyes toward the
// world-space lookAt target passes ~0.3 m in front of the head (the target itself sits at the viewer, behind the
// lens), and a ray from each eye toward the target. Never added to the scene outside debug.
import * as THREE from 'three';
import type { Vec3 } from '../gaze';

const AHEAD = 0.3;

export class GazeMarker {
  readonly group = new THREE.Group();
  private ring: THREE.Mesh;
  private rays: THREE.Line[];

  constructor() {
    this.group.name = 'camera-debug-marker';
    this.group.renderOrder = 999;
    const mat = new THREE.MeshBasicMaterial({ color: 0xff3333, transparent: true, opacity: 0.6, depthTest: false, side: THREE.DoubleSide });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.008, 0.013, 32), mat);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.003, 16), mat);
    this.ring.add(dot);
    const lineMat = new THREE.LineBasicMaterial({ color: 0xffd400, transparent: true, opacity: 0.7, depthTest: false });
    this.rays = [0, 1].map(() => new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), lineMat));
    this.group.add(this.ring, ...this.rays);
    this.group.visible = false;
  }

  /** `eyes`: world eye centres; `target`: the world lookAt point, or null to hide; `lens`: the render camera. */
  update(eyes: Vec3[], target: Vec3 | null, lens: Vec3) {
    if (!target || !eyes.length) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    const mid = eyes.reduce<THREE.Vector3>((a, e) => a.add(new THREE.Vector3(e.x, e.y, e.z).multiplyScalar(1 / eyes.length)), new THREE.Vector3());
    const t = new THREE.Vector3(target.x, target.y, target.z);
    const dir = t.clone().sub(mid).normalize();
    const at = mid.clone().addScaledVector(dir, AHEAD);
    this.ring.position.copy(at);
    this.ring.lookAt(lens.x, lens.y, lens.z);
    this.rays.forEach((ray, i) => {
      const e = eyes[i] ?? eyes[0]!;
      const from = new THREE.Vector3(e.x, e.y, e.z);
      const to = from.clone().addScaledVector(t.clone().sub(from).normalize(), AHEAD);
      ray.geometry.setFromPoints([from, to]);
      ray.visible = i < eyes.length;
    });
  }
}
