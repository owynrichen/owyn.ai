// Scene lighting for the head: v1 (the original rig: RoomEnvironment reflections, four directionals and a
// hemisphere) and v2 (a portrait rig whose reflection environment is built from the same lights, so catchlights and
// skin highlights come from the key, plus a soft key-light shadow). See docs/architecture/client.md.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { SkinVersion } from './skin';

export type ToneMap = 'agx' | 'aces' | 'neutral';
export const TONE: Record<ToneMap, THREE.ToneMapping> = {
  agx: THREE.AgXToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  neutral: THREE.NeutralToneMapping,
};

// key direction (from the head toward the light): camera-left, ~25 degrees up; much higher and its catchlight
// (the env softbox below) hides under the upper lid
const KEY_DIR = new THREE.Vector3(-0.95, 0.8, 1.6).normalize();

/** A small studio for reflections: dark room, a big warm softbox at the key, a cool fill card, a rim strip. */
export function studio() {
  const scene = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(12, 8, 12), new THREE.MeshBasicMaterial({ color: 0x1b1a1a, side: THREE.BackSide }));
  room.position.y = 1;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.MeshBasicMaterial({ color: 0x2a2522 })); // warm bounce from below
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -2.5;
  const panel = (w: number, h: number, color: number, intensity: number, dir: THREE.Vector3, dist: number, round = false) => {
    const m = new THREE.Mesh(round ? new THREE.CircleGeometry(w / 2, 32) : new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) }));
    m.position.copy(dir).normalize().multiplyScalar(dist);
    m.lookAt(0, 0, 0);
    return m;
  };
  scene.add(
    room,
    floor,
    panel(1.6, 1.6, 0xfff0e0, 32, KEY_DIR, 4.5, true), // softbox: small and bright, so it reads as the eyes' catchlight
    panel(2.5, 3.5, 0xdfe8ff, 1.6, new THREE.Vector3(1.6, 0.1, 1.1), 5), // fill card
    panel(0.8, 4, 0xffffff, 6, new THREE.Vector3(0.6, 0.8, -1.6), 4.5), // rim strip
    panel(0.8, 4, 0xffe6cc, 3, new THREE.Vector3(-0.8, 0.5, -1.4), 4.5),
  );
  return scene;
}

/** What the shadow map has to cover with a body: an upright cylinder, so turning the view about it changes nothing. */
export type ShadowBounds = { x: number; z: number; y0: number; y1: number; radius: number };

/**
 * Fits a directional light's shadow camera to the bounds as seen from the light, without moving the light. The bounds only
 * change with the head and the framing, never per frame, so the shadow's texels stay put.
 */
export function fitShadowCamera(light: THREE.DirectionalLight, b: ShadowBounds) {
  const at = light.getWorldPosition(new THREE.Vector3());
  const back = at.clone().sub(light.target.getWorldPosition(new THREE.Vector3())).normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(back);
  if (right.lengthSq() < 1e-8) right.set(1, 0, 0); // straight down
  right.normalize();
  const up = back.clone().cross(right);
  const to = new THREE.Vector3(b.x, (b.y0 + b.y1) / 2, b.z).sub(at), half = (b.y1 - b.y0) / 2;
  const reach = (axis: THREE.Vector3) => b.radius * Math.hypot(axis.x, axis.z) + half * Math.abs(axis.y);
  const cam = light.shadow.camera;
  cam.left = to.dot(right) - reach(right);
  cam.right = to.dot(right) + reach(right);
  cam.bottom = to.dot(up) - reach(up);
  cam.top = to.dot(up) + reach(up);
  // a margin in depth for what casts from outside the bounds (a hat's brim)
  cam.near = -to.dot(back) - reach(back) - 0.1;
  cam.far = -to.dot(back) + reach(back) + 0.1;
  cam.updateProjectionMatrix();
}

export type Lighting = {
  key: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  /** the environment set here (the camera-lit env in src/camera/env-light.ts blends over it and restores it) */
  baseEnv: THREE.Texture;
  /** Fits the key light's shadow camera around a box (the head). */
  fitShadow(box: THREE.Box3): void;
  setShadows(on: boolean, mapSize: number): void;
};

/** the rig's lights are named so the scene debug editor (src/scenedebug/) can find them */
function nameLights(lights: Record<string, THREE.Light>) {
  for (const [name, l] of Object.entries(lights)) l.name = name;
}

/** `makePmrem`: WebGPURenderer has a generator of its own (src/tsl/renderer.ts). */
export function setupLighting(renderer: THREE.WebGLRenderer, scene: THREE.Scene, version: SkinVersion, tone?: ToneMap, makePmrem = (r: THREE.WebGLRenderer) => new THREE.PMREMGenerator(r)): Lighting {
  const pmrem = makePmrem(renderer);
  if (version === 'v1') {
    renderer.toneMapping = TONE[tone ?? 'agx'];
    renderer.toneMappingExposure = 1.05;
    const baseEnv = (scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture);
    scene.environmentIntensity = 0.35;
    pmrem.dispose();
    const key = new THREE.DirectionalLight(0xfff1e0, 2.4);
    key.position.set(-1.2, 1.4, 1.6);
    const fill = new THREE.DirectionalLight(0xdbe6ff, 0.55);
    fill.position.set(1.5, 0.2, 1.2);
    const rim = new THREE.DirectionalLight(0xffffff, 2.2);
    rim.position.set(0.6, 1.2, -1.6);
    const rim2 = new THREE.DirectionalLight(0xffe2c8, 1.2);
    rim2.position.set(-0.8, 0.6, -1.4);
    const hemi = new THREE.HemisphereLight(0xe8eeff, 0x2a2420, 0.35);
    nameLights({ key, fill, rim, rim2, hemi });
    scene.add(key, fill, rim, rim2, hemi);
    return { key, fill, baseEnv, fitShadow() {}, setShadows() {} };
  }

  renderer.toneMapping = TONE[tone ?? 'neutral'];
  renderer.toneMappingExposure = 1.0;
  const env = studio();
  const baseEnv = (scene.environment = pmrem.fromScene(env, 0.02).texture);
  scene.environmentIntensity = 0.32;
  pmrem.dispose();
  env.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });

  // warm key with the shadow, cool low fill (a 3:1-ish ratio keeps the face modelled), two rims for separation
  const key = new THREE.DirectionalLight(0xffe9d6, 2.7);
  key.position.copy(KEY_DIR).multiplyScalar(2);
  const fill = new THREE.DirectionalLight(0xd2dfff, 0.5);
  fill.position.set(1.6, 0.1, 1.1);
  const rim = new THREE.DirectionalLight(0xf2f6ff, 2.0);
  rim.position.set(0.6, 0.8, -1.6);
  const rim2 = new THREE.DirectionalLight(0xffe2c8, 1.1);
  rim2.position.set(-0.8, 0.5, -1.4);
  nameLights({ key, fill, rim, rim2 });
  scene.add(key, key.target, fill, rim, rim2);

  renderer.shadowMap.type = THREE.PCFShadowMap;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.0015;
  key.shadow.radius = 3;
  key.shadow.blurSamples = 12;

  return {
    key,
    fill,
    baseEnv,
    fitShadow(box) {
      const c = box.getCenter(new THREE.Vector3());
      const r = box.getSize(new THREE.Vector3()).length() / 2;
      key.target.position.copy(c);
      key.position.copy(c).addScaledVector(KEY_DIR, r * 2);
      const cam = key.shadow.camera;
      cam.left = cam.bottom = -r;
      cam.right = cam.top = r;
      cam.near = r * 0.5;
      cam.far = r * 3.5;
      cam.updateProjectionMatrix();
      key.target.updateMatrixWorld();
    },
    setShadows(on, mapSize) {
      renderer.shadowMap.enabled = on;
      key.castShadow = on;
      if (key.shadow.mapSize.x !== mapSize) {
        key.shadow.mapSize.set(mapSize, mapSize);
        key.shadow.map?.dispose();
        key.shadow.map = null;
      }
      renderer.shadowMap.needsUpdate = true;
    },
  };
}
