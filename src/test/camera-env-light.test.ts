// @vitest-environment jsdom
import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraEnvControl } from '../camera/env-control';
import { CameraEnvLight, type CameraEnvHost } from '../camera/env-light';
import type { CameraGaze } from '../camera/camera';
import { studio } from '../lighting';
import { fakeRenderer } from './fake-webgl';

vi.mock('three', async (load) => {
  const actual = await load<typeof THREE>();
  const fake = await import('./fake-webgl');
  return { ...actual, PMREMGenerator: fake.FakePMREM, CubeCamera: class { update() {} } };
});

beforeEach(() => {
  vi.stubGlobal('ImageData', class { data: Uint8ClampedArray; constructor(public width: number, public height: number) { this.data = new Uint8ClampedArray(width * height * 4); } });
});

function host() {
  const renderer = fakeRenderer();
  const scene = new THREE.Scene();
  const baseEnv = new THREE.Texture();
  scene.environment = baseEnv;
  scene.environmentIntensity = 0.32;
  const h: CameraEnvHost = { renderer, scene, studio, baseEnv, key: new THREE.DirectionalLight(0xffeedd), fill: new THREE.DirectionalLight(0xddeeff) };
  return { ...h, renderer, baseEnv };
}
const video = (readyState = 4) => Object.defineProperty(document.createElement('video'), 'readyState', { value: readyState, writable: true });
const settle = () => new Promise((r) => setTimeout(r));

describe('camera-lit environment', () => {
  it('keeps the studio until there is a ready video and it is enabled', () => {
    const h = host();
    const env = new CameraEnvLight(h);
    env.setEnabled(true);
    env.update(1000);
    env.setVideo(video(0));
    env.update(2000);
    expect(h.scene.environment).toBe(h.baseEnv);
    expect(env.stats().on).toBe(false);
    expect(h.renderer.renders).toHaveLength(0);
  });

  it('lights the face from the room, at its own rate, and tints key and fill', async () => {
    const h = host();
    Object.assign(h.renderer, { readRenderTargetPixelsAsync: async (...a: unknown[]) => (a[5] as Uint8Array).set([200, 100, 80, 255]) }); // a warm room
    const key = h.key.color.clone(), fill = h.fill.color.clone();
    const env = new CameraEnvLight(h, { hz: 2 });
    env.setVideo(video());
    env.setEnabled(true);
    env.setEnabled(true);
    env.update(1000);
    expect(h.scene.environment).not.toBe(h.baseEnv);
    expect(h.renderer.renders.length).toBe(3); // down, mean, blend
    expect(h.renderer.getRenderTarget()).toBeNull();
    expect(h.renderer.shadowMap.autoUpdate).toBe(true);
    env.update(1100);
    expect(h.renderer.renders.length).toBe(3);
    await settle();
    env.update(1600);
    await settle();
    env.update(2200);
    await settle();
    expect(env.stats()).toMatchObject({ on: true, updates: 3 });
    expect(env.stats().mean[0]).toBeCloseTo((200 / 255) ** 2, 2);
    expect(env.stats().gain[0]).toBeLessThan(1);
    expect(h.fill.color.r / h.fill.color.b).toBeGreaterThan(fill.r / fill.b);
    expect(h.key.color.r / h.key.color.b).toBeGreaterThan(key.r / key.b);
    expect(env.thumb).toBeNull();

    env.setEnabled(false);
    expect(h.scene.environment).toBe(h.baseEnv);
    expect(h.key.color.equals(key)).toBe(true);
    expect(h.fill.color.equals(fill)).toBe(true);
    expect(env.stats().on).toBe(false);
  });

  it('makes the debug thumbnail only when wanted, and survives a renderer without async readback', async () => {
    const h = host();
    const env = new CameraEnvLight(h);
    env.wantThumb = true;
    env.setVideo(video());
    env.setEnabled(true);
    env.flipX = false;
    env.update(1000);
    await settle();
    expect(env.thumb).toMatchObject({ width: 64, height: 32 });
    expect(env.thumb!.data[0]).toBe(128);
    Object.assign(h.renderer, { readRenderTargetPixelsAsync: async () => Promise.reject(new Error('unsupported')) });
    env.update(3000);
    await settle();
    env.update(5000);
    expect(env.stats().updates).toBe(3);
  });

  it('takes a new studio base and colours from the scene editor', () => {
    const h = host();
    const env = new CameraEnvLight(h);
    const other = new THREE.Texture();
    env.setBase(other, 0.9);
    expect(h.scene.environment).toBe(other);
    expect(h.scene.environmentIntensity).toBe(0.9);
    h.key.color.set(0x123456);
    env.rebaseColours();
    env.setVideo(video());
    env.setEnabled(true);
    env.update(1000);
    env.setBase(other, 0.5, 1.5);
    expect(h.scene.environmentIntensity).toBe(0.5);
    expect(h.scene.environment).not.toBe(other);
    expect(h.scene.environmentRotation.y).toBe(0); // the camera's picture isn't turned with the scene's HDRI
    env.setEnabled(false);
    expect(h.scene.environmentRotation.y).toBe(1.5);
    expect(h.key.color.getHex()).toBe(0x123456);
    env.setStrength(0.1);
    expect(env.opts.strength).toBe(0.1);
    env.dispose();
    expect(h.scene.environment).toBe(other);
  });

  describe('control', () => {
    function control(mode: 'auto' | 'on' | 'off', tier: 'high' | 'mid' | 'low') {
      const h = host();
      const el = video();
      const camera = { debugView: () => ({ video: el, aspect: 1.5, cfg: { hfovDeg: 70, flipX: false } }) } as unknown as CameraGaze;
      return new CameraEnvControl(h, camera, { mode, strength: 0.5 }, () => tier);
    }

    it('follows the camera and the quality tier', () => {
      const c = control('auto', 'mid');
      c.tick();
      expect(c.light).toMatchObject({ enabled: true, hfovDeg: 70, aspect: 1.5, flipX: false });
      expect(c.light.opts.hz).toBe(1);
      expect(c.debugLine()).toMatch(/^camenv on {2}1 Hz {2}k 0.50/);
      const low = control('auto', 'low');
      low.tick();
      expect(low.light.enabled).toBe(false);
      expect(low.debugLine()).toBe('camenv off');
    });

    it('is off by URL until toggled on in the debug window', () => {
      const c = control('off', 'low');
      expect(c.wanted).toBe(false);
      c.tick();
      expect(c.debugLine()).toBe('camenv off (toggled off)');
      c.wanted = true;
      c.tick();
      expect(c.light.enabled).toBe(true);
      expect(c.light.opts.hz).toBe(0.5);
    });
  });
});
