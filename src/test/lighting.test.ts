// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { setupLighting, studio, TONE } from '../lighting';
import { fakeRenderer } from './fake-webgl';

vi.mock('three', async (load) => ({ ...(await load<typeof THREE>()), PMREMGenerator: (await import('./fake-webgl')).FakePMREM }));
vi.mock('three/examples/jsm/environments/RoomEnvironment.js', () => ({ RoomEnvironment: class {} }));

const names = (scene: THREE.Scene) => scene.children.filter((o) => (o as THREE.Light).isLight).map((o) => o.name);

describe('lighting', () => {
  it('v1: the original five lights, AgX by default, no shadows', () => {
    const renderer = fakeRenderer(), scene = new THREE.Scene();
    const l = setupLighting(renderer, scene, 'v1');
    expect(renderer.toneMapping).toBe(TONE.agx);
    expect(names(scene)).toEqual(['key', 'fill', 'rim', 'rim2', 'hemi']);
    expect(scene.environment).toBe(l.baseEnv);
    l.fitShadow(new THREE.Box3());
    l.setShadows(true, 1024);
    expect(renderer.shadowMap.enabled).toBe(false);
    setupLighting(renderer, new THREE.Scene(), 'v1', 'aces');
    expect(renderer.toneMapping).toBe(TONE.aces);
  });

  it('v2: portrait rig with a shadow fitted around the head', () => {
    const renderer = fakeRenderer(), scene = new THREE.Scene();
    const l = setupLighting(renderer, scene, 'v2');
    expect(renderer.toneMapping).toBe(TONE.neutral);
    expect(names(scene)).toEqual(['key', 'fill', 'rim', 'rim2']);
    const box = new THREE.Box3(new THREE.Vector3(-0.1, 0, -0.1), new THREE.Vector3(0.1, 0.2, 0.1));
    l.fitShadow(box);
    const r = box.getSize(new THREE.Vector3()).length() / 2;
    expect(l.key.target.position.toArray()).toEqual([0, 0.1, 0]);
    expect(l.key.shadow.camera.right).toBeCloseTo(r);
    expect(l.key.position.distanceTo(l.key.target.position)).toBeCloseTo(2 * r);
    expect(setupLighting(renderer, new THREE.Scene(), 'v2', 'agx') && renderer.toneMapping).toBe(TONE.agx);
  });

  it('v2: shadows on and off, dropping the old map when its size changes', () => {
    const renderer = fakeRenderer(), scene = new THREE.Scene();
    const l = setupLighting(renderer, scene, 'v2');
    const dispose = vi.fn();
    l.key.shadow.map = { dispose } as unknown as THREE.WebGLRenderTarget;
    l.setShadows(true, 1024);
    expect(renderer.shadowMap.enabled).toBe(true);
    expect(l.key.castShadow).toBe(true);
    expect(dispose).toHaveBeenCalled();
    expect(l.key.shadow.map).toBeNull();
    l.setShadows(false, 1024);
    expect(l.key.castShadow).toBe(false);
  });

  it('builds a studio with its softbox toward the key', () => {
    const panels = studio().children.filter((o) => (o as THREE.Mesh).isMesh);
    expect(panels).toHaveLength(6);
    const softbox = panels[2] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    expect(softbox.geometry.type).toBe('CircleGeometry');
    expect(softbox.position.x).toBeLessThan(0);
    expect(softbox.material.color.r).toBeGreaterThan(10);
  });
});
