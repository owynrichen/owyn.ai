// The real page's avatar on its real head, body and clothes, without a GPU: scenes are posed and run through time, and what the
// skinning makes of every mesh is read back (src/test/scene-poses.test.ts). A test file using it mocks three's renderer:
//   vi.mock('three', async (load) => ({ ...(await load<object>()), WebGLRenderer: FakeRenderer, PMREMGenerator: FakePMREM }))
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { vi } from 'vitest';
import type { Viseme } from '../../shared/protocol';
import { bareGlb } from '../../tools/lipsync/geom';
import { merge, type Mesh } from '../../tools/wardrobe/geo';
import { createAvatar, type Avatar } from '../avatar';
import { poseFor, type PoseDef } from '../pose';
import { bone, shortBone } from '../rig';
import { chooseWear, type Slot } from '../wardrobe';
import { FakeRenderer } from './fake-webgl';
import { eyesTo60 } from '../eyespan';

/** the same numbers every run */
export function seeded(s: number) {
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** a made-up reply: `n` clauses of a dozen syllables, every third one stressed */
export function chatter(n: number): Viseme[] {
  const track: Viseme[] = [];
  let t = 0.3;
  for (let c = 0, k = 0; c < n; c++) {
    for (let i = 0; i < 12; i++, t += 0.19) {
      track.push({ t, viseme: 'viseme_DD', weight: 1, phoneme: `D${k % 2}` });
      track.push({ t: t + 0.07, viseme: 'viseme_aa', weight: 1, phoneme: `AA${k++ % 2}`, stress: i % 3 === 0 ? 1 : 0 });
    }
    track.push({ t, viseme: 'viseme_sil', weight: 1 });
    t += 0.5;
  }
  return track;
}

type Pick = (name: string, group: string) => boolean;
const groupOf = (m: THREE.Object3D) => {
  for (let o = m.parent; o; o = o.parent) if (o.name === 'props') return 'props';
  return m.parent?.name ?? '';
};

export type Stage = Awaited<ReturnType<typeof stage>>;

export async function stage() {
  let now = 1000, random = seeded(7);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(Math, 'random').mockImplementation(() => random());
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => new THREE.Texture());
  vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation(() => new THREE.Texture());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('ResizeObserver', class { observe() {} });
  vi.stubGlobal('fetch', async (url: string) => {
    const file = `public${url.replace(/\?.*/, '')}`;
    if (file.endsWith('.glb')) return new Response(bareGlb(file));
    return new Response((await import('node:fs')).readFileSync(file));
  });
  // (the plane, read here as the clothes are)
  const loading: Promise<unknown>[] = [];
  vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation(function (this: GLTFLoader, url, done) {
    // (through a Response: the page's own kind of buffer)
    loading.push(new Response(bareGlb(`public${url}`)).arrayBuffer().then((data) => this.parseAsync(data, '')).then(done));
  });
  const box = document.body.appendChild(document.createElement('div'));
  Object.defineProperty(box, 'clientWidth', { value: 540 });
  Object.defineProperty(box, 'clientHeight', { value: 960 });
  // (no hair and no skin bake: the body and the clothes are what is looked at)
  const avatar: Avatar = createAvatar(box, { tier: 'mid', skin: 'v1', clay: true, body: true, framing: 'full' });
  const { loop } = Object.assign(FakeRenderer.last, {});
  await avatar.ready;
  await vi.waitFor(() => { if (avatar.stats().body !== 'on') throw new Error('no body yet'); }, 60_000);
  const root = avatar.sceneDebugHost().scene;
  const eye = avatar.debugEyes().rest, unit = new THREE.Vector3(...(['x', 'y', 'z'] as const).map((k) => avatar.debugEyes().eyes[0]![k] - avatar.debugEyes().eyes[1]![k])).length() * eyesTo60(root.getObjectByName('head')) / 60;
  const run = () => FakeRenderer.last.loop ?? loop!;
  let speech: { track: Viseme[]; from: number } | null = null;
  const at = new THREE.Vector3();
  const mm = (v: THREE.Vector3) => [(v.x - eye.x) / unit, (v.y - eye.y) / unit, (v.z - eye.z) / unit] as [number, number, number];
  return {
    avatar,
    /** a scene's pose and clothes, from the same start each time */
    async set(scene: string, { pose = poseFor(scene), wear: chosen = {} }: { pose?: PoseDef | null; wear?: Partial<Record<Slot, string>> } = {}) {
      random = seeded(7);
      speech = null;
      avatar.setState('idle');
      avatar.setSpeech(null);
      const wear = chooseWear(chosen, scene);
      avatar.setWear(wear);
      const worn = Object.values(wear).join(' ');
      await vi.waitFor(() => { if (avatar.stats().wear !== worn) throw new Error(`wears ${avatar.stats().wear}`); }, 60_000);
      avatar.setStance(null);
      avatar.setStance(pose);
      await Promise.all(loading); // the props' own models
    },
    /** `s` seconds on, `fps` frames in each; `each` after every frame */
    run(s: number, each: (t: number) => void = () => {}, fps = 30) {
      for (let i = 0; i < Math.round(s * fps); i++) {
        now += 1000 / fps;
        if (speech) avatar.setSpeech({ track: speech.track, t: now / 1000 - speech.from });
        run()();
        each((i + 1) / fps);
      }
      root.updateMatrixWorld(true);
    },
    /** the hands put down the pose's `way` of resting, for as long as `run` lasts next */
    rest(way: number) {
      Object.assign(avatar.gestures, { way, restFor: 60 });
    },
    talk(clauses: number) {
      speech = clauses ? { track: chatter(clauses), from: now / 1000 } : null;
      avatar.gestures.newTurn();
      avatar.setState(clauses ? 'speaking' : 'idle');
      if (!clauses) avatar.setSpeech(null);
    },
    /** where a bone's joint is, face mm from the eyes */
    joint(name: string) {
      return mm(root.getObjectByName(bone(name))!.getWorldPosition(at));
    },
    /** the visible meshes `pick` takes (by their own name and their group's; what he touches has the group `props`), each as drawn now; face mm from the eyes */
    pieces(pick: Pick): Mesh[] {
      const out: Mesh[] = [];
      root.updateMatrixWorld(true);
      root.traverseVisible((o) => {
        const m = o as THREE.SkinnedMesh;
        if (!m.isMesh || !pick(m.name, groupOf(m))) return;
        m.skeleton?.update();
        const n = m.geometry.getAttribute('position').count, idx = m.geometry.index;
        out.push({
          P: Array.from({ length: n }, (_, i) => mm(m.getVertexPosition(i, at).applyMatrix4(m.matrixWorld))),
          F: Array.from({ length: (idx?.count ?? n) / 3 }, (_, t) => [0, 1, 2].map((k) => (idx ? idx.getX(3 * t + k) : 3 * t + k)) as [number, number, number]),
        });
      });
      return out;
    },
    /** `pieces` as one */
    meshes(pick: Pick): Mesh {
      return merge(...this.pieces(pick));
    },
    /** as `meshes`, with the bone that carries each point most */
    skinned(pick: Pick): Mesh & { bones: string[] } {
      const bones: string[] = [];
      root.traverseVisible((o) => {
        const m = o as THREE.SkinnedMesh;
        if (!m.isMesh || !pick(m.name, groupOf(m))) return;
        const si = m.geometry.getAttribute('skinIndex'), sw = m.geometry.getAttribute('skinWeight');
        for (let i = 0; i < m.geometry.getAttribute('position').count; i++) {
          const k = si ? [0, 1, 2, 3].reduce((a, b) => (sw.getComponent(i, b) > sw.getComponent(i, a) ? b : a), 0) : 0;
          bones.push(si ? shortBone(m.skeleton.bones[si.getComponent(i, k)]!.name) : '');
        }
      });
      return { ...this.meshes(pick), bones };
    },
  };
}
