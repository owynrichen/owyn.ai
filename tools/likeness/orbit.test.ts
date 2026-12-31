import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/run';

/** a fake client page: dragging turns the view by the client's radians-per-pixel; `stuck` ignores drags */
const h = vi.hoisted(() => ({ shots: [] as string[], urls: [] as string[], stuck: false, at: [0, 0], from: [0, 0], view: { yaw: 0, pitch: 0, zoom: 1, spin: false, head: true }, camera: null as any, scene: null as any, closed: 0 }));

vi.mock('playwright-core', () => ({
  chromium: {
    launch: async () => ({
      close: async () => void h.closed++,
      newPage: async () => {
        const s = (Math.PI * 1.5) / 900;
        (globalThis as any).window = { __owynView: () => h.view, __owynScene: { setPanel: () => {}, runtime: { host: { scene: h.scene, camera: h.camera } } } };
        (globalThis as any).requestAnimationFrame = (f: () => void) => f();
        return {
          goto: async (u: string) => void h.urls.push(u),
          waitForTimeout: async () => {},
          waitForFunction: async (f: () => unknown) => void expect(f()).toBeTruthy(),
          evaluate: async (f: (a: unknown) => unknown, a?: unknown) => f(a),
          addStyleTag: async () => {},
          keyboard: { press: async () => Object.assign(h.view, { yaw: 0, pitch: 0 }) },
          $: async () => ({ boundingBox: async () => ({ x: 0, y: 0, width: 900, height: 900 }) }),
          mouse: {
            move: async (x: number, y: number) => void (h.at = [x, y]),
            down: async () => void (h.from = h.at),
            up: async () => {
              if (!h.stuck) Object.assign(h.view, { yaw: (h.at[0]! - h.from[0]!) * s, pitch: (h.at[1]! - h.from[1]!) * s });
            },
          },
          screenshot: async ({ path: p }: { path: string }) => void h.shots.push(p),
        };
      },
    }),
  },
}));
vi.mock('/tools/likeness/orbit-frame.mjs', async () => await vi.importActual('./orbit-frame.mjs'));

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-orbit-'));
afterAll(() => {
  fs.rmSync(out, { recursive: true, force: true });
  delete (globalThis as any).window;
  delete (globalThis as any).requestAnimationFrame;
});

function scene(withHead = true) {
  const scene = new THREE.Scene();
  const pivot = new THREE.Group(), holder = new THREE.Group();
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.2));
  head.name = withHead ? 'head' : 'other';
  const hidden = new THREE.Mesh(new THREE.BoxGeometry(9, 9, 9));
  hidden.visible = false;
  scene.add(pivot);
  pivot.add(holder);
  holder.add(head, hidden);
  return scene;
}
const run = (...args: string[]) => runScript(() => import('./orbit.mjs' as string), ['--out', out, ...args]);

beforeEach(() => {
  h.shots.length = h.urls.length = 0;
  h.stuck = false;
  h.scene = scene();
  h.camera = new THREE.PerspectiveCamera(28, 1);
});

describe('orbit review shots', () => {
  it('drags to each view, frames the visible head and takes one shot per view', async () => {
    const r = await run('--head', 'h1', '--views', 'front:0:0,side:90:-35', '--zoom', '2', '--settle', '1', '--base', 'http://b', '--viewport', '900x900');
    expect(r.error).toBeUndefined();
    expect(h.urls).toEqual(['http://b/?head=h1&orbit=1&renderer=webgl&body=0&clay=skin&scenedebug=1']);
    expect(h.shots).toEqual([path.join(out, 'h1_front.png'), path.join(out, 'h1_side.png')]);
    expect(h.view.yaw).toBeCloseTo(Math.PI / 2);
    // framed on the 0.3 m head, not the hidden 9 m box
    expect(h.camera.position.z).toBeGreaterThan(0.3);
    expect(h.camera.position.z).toBeLessThan(2);
    expect(r.out).toBe('h1_front.png h1_side.png');
    expect(h.closed).toBe(1);
  });

  it('fails if the drag did not reach the view, the model has no head, or the zoom is bad', async () => {
    h.stuck = true;
    expect((await run('--views', 'side:90:0')).error?.message).toContain('Orbit drag failed for side');
    h.stuck = false;
    h.scene = scene(false);
    expect((await run('--views', 'front:0:0')).error?.message).toContain('no head mesh');
    expect((await run('--zoom', '0')).error?.message).toContain('positive');
  });
});
