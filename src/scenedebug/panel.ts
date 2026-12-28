// The scene debug editor's panel and viewport gizmos (?scenedebug=1, or the "Scene editor" toggle in the ?debug=1
// panel). Light gizmos sit on a small sphere around the head (directional lights only have a direction, and the real
// positions are out of frame); drag one with TransformControls to move the light around the head (its distance is a
// slider), or switch to rotate (R) to re-aim it. See docs/architecture/client.md "Scene debug editor".
import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { BUILTIN_PRESETS, HDRIS, kelvinToHex, parsePreset, PresetError, serialisePreset, type LightSpec, type LightType, type Preset, type ToneMap, type Vec3 } from './preset';
import { SETTINGS, type NumberDef } from '../settings/registry';
import type { SceneRuntime } from './runtime';
import { expressionSection } from './expressions-panel';
import { PullsPanel } from './pulls-panel';

const GIZMO_R = 0.17; // metres from the head's centre

import { ROOMS } from './rooms';
import { LAYER_KEYS } from '../layers';
import { CATALOGUE, SLOTS, type Slot } from '../wardrobe';
import { btn, h, input, label, row, section, slider, type El } from './dom';
export class ScenePanel {
  readonly root: HTMLDivElement;
  private selected: string | null = 'key';
  private gizmos = new THREE.Group();
  private tc: TransformControls;
  private ray = new THREE.Raycaster();
  private status: HTMLDivElement;
  private body: HTMLDivElement;
  private visible = true;
  private dragging = false;
  private pulls: PullsPanel | null = null;

  constructor(private rt: SceneRuntime) {
    RectAreaLightUniformsLib.init(); // for rect lights added here
    const { scene, camera, renderer } = rt.host;
    // first: a grabbed face pull keeps the pointer from the lights and the orbit
    if (rt.host.facePulls) this.pulls = new PullsPanel(rt.host, (msg, err) => this.say(msg, err), () => this.syncGizmos());
    this.gizmos.name = 'scenedebug-gizmos';
    scene.add(this.gizmos);
    this.tc = new TransformControls(camera, renderer.domElement);
    this.tc.setSize(0.6);
    this.tc.addEventListener('objectChange', () => this.onGizmoMove());
    this.tc.addEventListener('dragging-changed', (e) => {
      this.dragging = !!(e as unknown as { value: boolean }).value;
      if (!this.dragging) this.syncGizmos();
    });
    scene.add(this.tc.getHelper());

    const canvas = renderer.domElement;
    // window capture runs before the orbit and TransformControls handlers on the canvas
    window.addEventListener('pointerdown', this.onPointerDown, true);
    window.addEventListener('pointerup', () => delete canvas.dataset.noOrbit, true);
    window.addEventListener('keydown', this.onKey);

    this.root = h('div', { className: 'scenedebug-panel' });
    this.status = h('div', { className: 'sd-status' });
    this.body = h('div');
    this.root.append(h('div', { className: 'sd-title' }, 'Scene editor ', h('small', {}, 'click a light, drag to move, R rotate, T translate')), this.body, this.status);
    document.body.append(this.root, styleTag());
    rt.onChange = () => this.render();
    this.render();
  }

  setVisible(on: boolean) {
    this.visible = on;
    this.root.hidden = !on;
    this.pulls?.setVisible(on);
    this.syncGizmos();
  }

  private say(msg: string, err = false) {
    this.status.textContent = msg;
    this.status.classList.toggle('err', err);
  }

  // ---- viewport ----

  private onPointerDown = (ev: PointerEvent) => {
    const canvas = this.rt.host.renderer.domElement;
    if (!this.gizmos.visible || ev.target !== canvas) return;
    const r = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, 1 - ((ev.clientY - r.top) / r.height) * 2);
    this.ray.setFromCamera(ndc, this.rt.host.camera);
    const hit = this.ray.intersectObjects(this.gizmos.children, false)[0];
    if (hit) {
      this.select(hit.object.userData.id as string);
      canvas.dataset.noOrbit = '1';
    } else if (this.tc.axis) canvas.dataset.noOrbit = '1';
  };

  private onKey = (ev: KeyboardEvent) => {
    if (!this.visible || ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement || ev.target instanceof HTMLSelectElement) return;
    if (ev.key === 'r' || ev.key === 'R') this.tc.setMode('rotate');
    else if (ev.key === 't' || ev.key === 'T') this.tc.setMode('translate');
  };

  private gizmoFor(id: string) {
    return this.gizmos.children.find((g) => g.userData.id === id) as THREE.Mesh | undefined;
  }

  /** gizmo spheres on a small sphere around the head, a line toward each light's aim */
  private syncGizmos() {
    if (this.dragging) return;
    const c = this.rt.centre();
    const want = new Set<string>();
    for (const [id, e] of this.rt.lights) {
      if (e.spec.type === 'hemisphere') continue;
      want.add(id);
      let g = this.gizmoFor(id);
      if (!g) {
        g = new THREE.Mesh(new THREE.SphereGeometry(0.006, 16, 12), new THREE.MeshBasicMaterial({ depthTest: false, toneMapped: false }));
        g.renderOrder = 999;
        g.userData.id = id;
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]), new THREE.LineBasicMaterial({ depthTest: false, transparent: true, opacity: 0.6 }));
        line.renderOrder = 998;
        line.raycast = () => {};
        g.add(line);
        this.gizmos.add(g);
      }
      const s = e.spec;
      const dir = new THREE.Vector3(...s.position).normalize();
      g.position.copy(c).addScaledVector(dir, GIZMO_R);
      g.lookAt(c.clone().add(new THREE.Vector3(...(s.target ?? [0, 0, 0]))));
      const m = g.material as THREE.MeshBasicMaterial;
      m.color.set(s.color);
      m.opacity = s.enabled ? 1 : 0.35;
      m.transparent = !s.enabled;
      g.scale.setScalar(id === this.selected ? 1.6 : 1);
      const line = g.children[0] as THREE.Line;
      line.scale.setScalar(GIZMO_R * 0.6);
      (line.material as THREE.LineBasicMaterial).color.set(s.color);
    }
    for (const g of [...this.gizmos.children]) {
      if (want.has(g.userData.id as string)) continue;
      (g as THREE.Mesh).geometry.dispose();
      g.removeFromParent();
    }
    const sel = this.selected && this.gizmoFor(this.selected);
    this.gizmos.visible = this.visible && !this.pulls?.open; // out of the way of the face's handles
    if (sel && this.gizmos.visible) this.tc.attach(sel);
    else this.tc.detach();
  }

  private onGizmoMove() {
    const id = this.selected;
    const e = id && this.rt.lights.get(id);
    const g = id && this.gizmoFor(id);
    if (!e || !g) return;
    const c = this.rt.centre();
    const s = { ...e.spec };
    const dist = new THREE.Vector3(...s.position).length();
    const dir = g.position.clone().sub(c);
    if (dir.lengthSq() < 1e-8) return;
    dir.normalize();
    if (this.tc.mode === 'rotate') {
      // aim along the gizmo's +z; keep the aim point's distance from the light
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(g.quaternion);
      const pos = new THREE.Vector3(...s.position);
      const reach = pos.distanceTo(new THREE.Vector3(...(s.target ?? [0, 0, 0])));
      s.target = v3(pos.addScaledVector(fwd, reach));
    } else {
      const pos = dir.multiplyScalar(dist);
      if (s.target) {
        // keep aiming at the same point relative to the head
        s.position = v3(pos);
      } else s.position = v3(pos);
    }
    this.rt.setLight(s);
    this.renderLight();
  }

  // ---- panel ----

  private select(id: string | null) {
    this.selected = id;
    this.render();
  }

  render() {
    this.body.replaceChildren(this.presetsSection(), this.lightsSection(), h('div', { className: 'sd-light' }), this.envSection(), this.sceneSection(), ...this.wardrobeSection(), ...this.hairSection(), ...this.expressionSection(), ...(this.pulls ? [this.pulls.section] : []));
    this.renderLight();
    this.syncGizmos();
  }

  private presetsSection() {
    const sel = h('select', { title: 'built-in presets' }, ...Object.keys(BUILTIN_PRESETS).map((n) => h('option', { value: n, textContent: n })));
    const area = h('textarea', { rows: 3, placeholder: 'paste preset JSON here, then Import' });
    const file = h('input', { type: 'file', accept: '.json,application/json' });
    const load = async (p: Preset, label: string) => {
      await this.rt.apply(p);
      this.say(`applied ${label}`);
    };
    const tryLoad = async (text: string, label: string) => {
      try {
        await load(parsePreset(text), label);
      } catch (e) {
        this.say(e instanceof PresetError ? `invalid preset: ${e.message}` : String(e), true);
      }
    };
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      if (f) await tryLoad(await f.text(), f.name);
      file.value = '';
    });
    return section(
      'Presets',
      row(sel, btn('Load', () => void load(BUILTIN_PRESETS[sel.value]!, sel.value)), btn('Reset to default', () => void load(this.rt.initial, 'the default (as loaded)'))),
      row(
        btn('Copy JSON', async () => {
          const json = serialisePreset(this.rt.snapshot());
          area.value = json;
          try {
            await navigator.clipboard.writeText(json);
            this.say('copied to the clipboard');
          } catch {
            this.say('clipboard blocked: the JSON is in the box');
          }
        }),
        btn('Download', () => {
          const a = h('a', { href: URL.createObjectURL(new Blob([serialisePreset(this.rt.snapshot())], { type: 'application/json' })), download: `${this.rt.name || 'scene'}.json` });
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }),
        btn('Copy URL', async () => {
          const u = new URL(location.href);
          u.searchParams.delete('scene');
          u.searchParams.set('preset', JSON.stringify(this.rt.snapshot()));
          await navigator.clipboard.writeText(u.toString()).catch(() => (area.value = u.toString()));
          this.say('URL with ?preset= copied');
        }),
      ),
      area,
      row(btn('Import', () => void tryLoad(area.value, 'pasted JSON')), file),
      row(label('name', input('text', this.rt.name, (v) => (this.rt.name = v)))),
    );
  }

  private lightsSection() {
    const list = h('div', { className: 'sd-list' });
    const camEnv = this.rt.host.camEnv;
    const item = (id: string, text: string, enabled: boolean | null) => {
      const it = h('div', { className: 'sd-item' + (this.selected === id ? ' sel' : ''), dataset: { light: id } });
      if (enabled !== null) {
        const cb = h('input', { type: 'checkbox', checked: enabled, title: 'on' });
        cb.addEventListener('change', () => {
          const e = this.rt.lights.get(id)!;
          this.rt.setLight({ ...e.spec, enabled: cb.checked });
          this.syncGizmos();
        });
        it.append(cb);
      }
      const name = h('span', { textContent: text });
      name.addEventListener('click', () => this.select(id));
      const solo = h('button', { textContent: 'solo', className: this.rt.solo === id ? 'on' : '', title: 'only this light (and no environment)' });
      solo.addEventListener('click', () => {
        this.rt.setSolo(this.rt.solo === id ? null : id);
        this.render();
      });
      it.append(name, solo);
      list.append(it);
    };
    for (const [id, e] of this.rt.lights) item(id, `${id} (${e.spec.type}${e.builtin ? '' : ', extra'})`, e.spec.enabled);
    item('env', `environment: ${this.rt.env.source}${this.rt.env.hdri ? ' ' + this.rt.env.hdri : ''}${camEnv ? ` (camera env ${camEnv.light.stats().on ? 'live' : 'off'})` : ''}`, null);
    const add = (type: LightType) =>
      btn(`+ ${type}`, () => {
        const id = this.rt.newLightId(type);
        const spec: LightSpec = { id, type, enabled: true, color: '#ffffff', intensity: type === 'directional' ? 1 : type === 'rect' ? 4 : 5, position: [0.6, 0.4, 0.8] };
        if (type !== 'point') spec.target = [0, 0, 0];
        if (type === 'spot') Object.assign(spec, { angle: 25, penumbra: 0.5, distance: 0, decay: 2 });
        if (type === 'point') Object.assign(spec, { distance: 0, decay: 2 });
        if (type === 'rect') Object.assign(spec, { width: 0.5, height: 0.5 });
        if (type !== 'rect') Object.assign(spec, { castShadow: false, shadow: { radius: 3, bias: -0.0004, normalBias: 0.0015, mapSize: 512 } });
        this.rt.setLight(spec);
        this.select(id);
      });
    return section('Lights', list, row(add('directional'), add('point'), add('spot'), add('rect')));
  }

  private renderLight() {
    const box = this.body.querySelector<HTMLDivElement>('.sd-light');
    if (!box) return;
    const id = this.selected;
    if (id === 'env') return box.replaceChildren(this.camEnvSection());
    const e = id ? this.rt.lights.get(id) : undefined;
    if (!e) return box.replaceChildren();
    const s = e.spec;
    const set = (patch: Partial<LightSpec>, rerender = false) => {
      this.rt.setLight({ ...this.rt.lights.get(s.id)!.spec, ...patch });
      this.syncGizmos();
      if (rerender) this.renderLight();
    };
    const pos = new THREE.Vector3(...s.position);
    const kids: El[] = [
      row(
        label('colour', input('color', s.color, (v) => set({ color: v, kelvin: undefined }))),
        label('K', slider(1000, 12000, 100, s.kelvin ?? 6500, (k) => set({ kelvin: k, color: kelvinToHex(k) }, false), (k) => `${k} K`)),
      ),
      label('intensity', slider(0, s.type === 'spot' || s.type === 'point' ? 100 : s.type === 'rect' ? 40 : 10, 0.05, s.intensity, (v) => set({ intensity: v }))),
    ];
    if (s.type !== 'hemisphere') {
      kids.push(
        label('distance (m)', slider(0.2, 6, 0.05, pos.length(), (d) => set({ position: v3(pos.clone().normalize().multiplyScalar(d)) }))),
        h('div', { className: 'sd-small', textContent: `position ${s.position.map((v) => v.toFixed(2)).join(', ')}${s.target ? `  aim ${s.target.map((v) => v.toFixed(2)).join(', ')}` : ''} (m, head-relative)` }),
        row(btn('aim at head', () => set({ target: [0, 0, 0] }, true)), btn(this.tc.mode === 'rotate' ? 'mode: rotate (T)' : 'mode: move (R)', () => {
          this.tc.setMode(this.tc.mode === 'rotate' ? 'translate' : 'rotate');
          this.renderLight();
        })),
      );
    }
    if (s.type === 'point' || s.type === 'spot') {
      kids.push(label('range (0 = ∞)', slider(0, 10, 0.1, s.distance ?? 0, (v) => set({ distance: v }))), label('decay', slider(0, 2, 0.05, s.decay ?? 2, (v) => set({ decay: v }))));
    }
    if (s.type === 'spot') kids.push(label('cone °', slider(1, 89, 1, s.angle ?? 30, (v) => set({ angle: v }))), label('penumbra', slider(0, 1, 0.01, s.penumbra ?? 0.5, (v) => set({ penumbra: v }))));
    if (s.type === 'rect') kids.push(label('width', slider(0.05, 4, 0.05, s.width ?? 0.6, (v) => set({ width: v }))), label('height', slider(0.05, 4, 0.05, s.height ?? 0.6, (v) => set({ height: v }))), h('div', { className: 'sd-small', textContent: 'rect area: standard GGX + Lambert (no skin SSS), no shadow' }));
    if (s.type === 'hemisphere') kids.push(label('ground', input('color', s.groundColor ?? '#2a2420', (v) => set({ groundColor: v }))));
    if (s.type === 'directional' || s.type === 'spot' || s.type === 'point') {
      const sh = s.shadow ?? { radius: 3, bias: -0.0004, normalBias: 0.0015, mapSize: 1024 };
      const shadowOn = h('input', { type: 'checkbox', checked: !!s.castShadow });
      shadowOn.addEventListener('change', () => set({ castShadow: shadowOn.checked, shadow: sh }));
      const size = h('select', {}, ...[256, 512, 1024, 2048, 4096].map((n) => h('option', { value: String(n), textContent: `${n}²`, selected: n === sh.mapSize })));
      size.addEventListener('change', () => set({ shadow: { ...sh, mapSize: +size.value } }));
      kids.push(
        row(label('shadow', shadowOn), label('map', size)),
        label('softness', slider(0, 25, 0.5, sh.radius, (v) => set({ shadow: { ...(this.rt.lights.get(s.id)!.spec.shadow ?? sh), radius: v } }))),
        label('bias', slider(-0.005, 0.005, 0.0001, sh.bias, (v) => set({ shadow: { ...(this.rt.lights.get(s.id)!.spec.shadow ?? sh), bias: v } }))),
        label('normal bias', slider(0, 0.02, 0.0005, sh.normalBias, (v) => set({ shadow: { ...(this.rt.lights.get(s.id)!.spec.shadow ?? sh), normalBias: v } }))),
      );
      if (!this.rt.host.renderer.shadowMap.enabled) kids.push(h('div', { className: 'sd-small', textContent: 'shadows are off at this quality tier' }));
    }
    if (!e.builtin) kids.push(btn('remove light', () => {
      this.rt.removeLight(s.id);
      this.select('key');
    }));
    box.replaceChildren(section(`Light: ${s.id}`, ...kids));
  }

  private camEnvSection() {
    const camEnv = this.rt.host.camEnv;
    if (!camEnv) return section('Camera env', h('div', { className: 'sd-small', textContent: 'n/a (v1 shading)' }));
    return section(
      'Camera env',
      h('div', { className: 'sd-small', textContent: `${camEnv.debugLine()}. Pick "camera" as the environment source to use it (needs the camera on).` }),
      label('strength', slider(0, 1, 0.01, camEnv.light.opts.strength, (v) => camEnv.light.setStrength(v))),
    );
  }

  private envSection() {
    const env = this.rt.env;
    const src = h(
      'select',
      {},
      h('option', { value: 'studio', textContent: 'procedural studio (default)', selected: env.source === 'studio' }),
      ...(this.rt.host.camEnv ? [h('option', { value: 'camera', textContent: 'camera-lit (camera on)', selected: env.source === 'camera' })] : []),
      ...Object.entries(HDRIS).map(([k, v]) => h('option', { value: `hdri:${k}`, textContent: v.label, selected: env.source === 'hdri' && env.hdri === k })),
    );
    const setEnv = async (patch: Partial<typeof env>) => {
      this.say('loading…');
      try {
        await this.rt.setEnv({ ...this.rt.env, ...patch });
        this.say('');
      } catch (e) {
        this.say(String(e), true);
      }
    };
    src.addEventListener('change', () => {
      const v = src.value;
      const id = v.slice(5);
      void setEnv(v.startsWith('hdri:') ? { source: 'hdri', hdri: id, rotation: HDRIS[id]!.rotation, intensity: HDRIS[id]!.intensity } : { source: v as 'studio' | 'camera', hdri: undefined }).then(() => this.render());
    });
    const tone = h('select', {}, ...(['neutral', 'agx', 'aces', 'none'] as ToneMap[]).map((t) => h('option', { value: t, textContent: t, selected: this.rt.tone.operator === t })));
    tone.addEventListener('change', () => this.rt.setTone({ ...this.rt.tone, operator: tone.value as ToneMap }));
    return section(
      'Environment',
      src,
      label('rotation °', slider(-180, 180, 1, env.rotation, (v) => void setEnv({ rotation: v }))),
      label('intensity', slider(0, 3, 0.01, env.intensity, (v) => void setEnv({ intensity: v }))),
      row(label('tone mapping', tone)),
      label('exposure', slider(0.1, 3, 0.01, this.rt.tone.exposure, (v) => this.rt.setTone({ ...this.rt.tone, exposure: v }))),
    );
  }

  /** the same settings as Settings > View > Outfit, Hat, Glasses, Wig */
  private wardrobeSection() {
    const store = this.rt.host.settings;
    if (!store) return [];
    const pick = (slot: Slot) => {
      const now = store.str(slot);
      const sel = h('select', { title: slot }, h('option', { value: '', textContent: "auto (the room's)", selected: !now }), ...Object.entries(CATALOGUE[slot]).map(([id, c]) => h('option', { value: id, textContent: c.label, selected: now === id })));
      sel.addEventListener('change', () => store.set(slot, sel.value || null));
      return row(label(slot, sel));
    };
    // dragging one sets it; "auto" hands all of them back to the outfit and room
    const layer = (d: NumberDef) => label(d.label.toLowerCase(), slider(d.min, d.max, d.step, store.num(d.key) ?? 0, (v) => store.set(d.key, v)));
    const layers = SETTINGS.filter((d): d is NumberDef => d.type === 'number' && (LAYER_KEYS as readonly string[]).includes(d.key));
    const auto = btn('overlays: auto', () => {
      for (const k of LAYER_KEYS) store.set(k, null);
      this.render();
    });
    const drunk = h('input', { type: 'checkbox', checked: store.bool('drunk') === true });
    drunk.addEventListener('change', () => store.set('drunk', drunk.checked));
    return [section('Wardrobe', ...SLOTS.map(pick), ...layers.map(layer), auto, row(label('drunk mode', drunk)))];
  }

  /** the same settings as Settings > Hair and beard (saved with them, not in the preset) */
  private hairSection() {
    const store = this.rt.host.settings;
    if (!store) return [];
    const defs = SETTINGS.filter((d): d is NumberDef => d.group === 'hair' && d.type === 'number');
    const reset = btn('reset hair and beard', () => {
      store.resetGroup('hair');
      this.render();
    });
    return [section('Hair and beard', ...defs.map((d) => label(d.label.toLowerCase(), slider(d.min, d.max, d.step, store.num(d.key) ?? 0, (v) => store.set(d.key, v)))), reset)];
  }

  private expressionSection() {
    const { expressions, settings } = this.rt.host;
    return expressions ? [expressionSection(expressions, settings, (msg, err) => this.say(msg, err))] : [];
  }

  private sceneSection() {
    const bg = this.rt.background;
    const type = h('select', {}, ...(['css', 'color', 'gradient', 'env'] as const).map((t) => h('option', { value: t, textContent: t === 'css' ? 'page (CSS gradient)' : t === 'env' ? 'environment (HDRI)' : t, selected: bg.type === t })));
    const setBg = (b: typeof bg) => void this.rt.setEnv(this.rt.env, b);
    type.addEventListener('change', () => {
      const t = type.value;
      setBg(t === 'color' ? { type: 'color', color: '#202020' } : t === 'gradient' ? { type: 'gradient', top: '#3a3d44', bottom: '#0d0e10' } : t === 'env' ? { type: 'env', blur: 0.3, intensity: 1 } : { type: 'css' });
      setTimeout(() => this.render());
    });
    const room = h('select', { title: 'room behind him' }, h('option', { value: '', textContent: 'none', selected: !this.rt.room }), ...Object.entries(ROOMS).map(([id, r]) => h('option', { value: id, textContent: r.label, selected: this.rt.room === id })));
    room.addEventListener('change', () => void this.rt.setRoom(room.value || null).then(() => this.render(), (e: Error) => this.say(e.message, true)));
    const kids: El[] = [row(label('room', room)), row(label('background', type))];
    if (bg.type === 'color') kids.push(label('colour', input('color', bg.color, (v) => setBg({ type: 'color', color: v }))));
    if (bg.type === 'gradient') kids.push(row(label('top', input('color', bg.top, (v) => setBg({ ...bg, top: v }))), label('bottom', input('color', bg.bottom, (v) => setBg({ ...bg, bottom: v })))));
    if (bg.type === 'env') kids.push(label('blur', slider(0, 1, 0.01, bg.blur, (v) => setBg({ ...bg, blur: v }))), label('intensity', slider(0, 3, 0.01, bg.intensity, (v) => setBg({ ...bg, intensity: v }))));
    this.rt.backdrops.forEach((b, i) => {
      const upd = (patch: Partial<typeof b>) => {
        this.rt.backdrops[i] = { ...this.rt.backdrops[i]!, ...patch };
        this.rt.syncBackdrops();
      };
      kids.push(
        h('div', { className: 'sd-small', textContent: `backdrop ${b.id}` }),
        row(input('color', b.color, (v) => upd({ color: v })), btn('remove', () => {
          this.rt.backdrops.splice(i, 1);
          this.rt.syncBackdrops();
          this.render();
        })),
        label('behind (m)', slider(0.1, 4, 0.05, -b.position[2], (v) => upd({ position: [b.position[0], b.position[1], -v] }))),
        label('size (m)', slider(0.2, 10, 0.1, b.size[0], (v) => upd({ size: [v, v * 0.75] }))),
      );
    });
    kids.push(btn('+ backdrop plane', () => {
      let n = 1;
      while (this.rt.backdrops.some((b) => b.id === `wall${n}`)) n++;
      this.rt.backdrops.push({ id: `wall${n}`, color: '#505050', roughness: 0.95, position: [0, 0, -0.6], rotation: [0, 0, 0], size: [4, 3], receiveShadow: true });
      this.rt.syncBackdrops();
      this.render();
    }));
    return section('Scene', ...kids);
  }
}

const v3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

function styleTag() {
  return h(
    'style',
    {},
    `.scenedebug-panel{position:fixed;top:8px;right:8px;z-index:60;width:320px;max-height:calc(100vh - 16px);overflow:auto;background:rgba(18,18,20,.92);color:#ddd;font:12px/1.35 system-ui,sans-serif;border-radius:8px;padding:8px;box-shadow:0 4px 20px rgba(0,0,0,.5)}
.scenedebug-panel .sd-title{font-weight:600;margin-bottom:4px}.scenedebug-panel .sd-title small{font-weight:400;opacity:.6}
.scenedebug-panel details{border-top:1px solid #333;padding:4px 0}.scenedebug-panel summary{cursor:pointer;font-weight:600}
.scenedebug-panel .sd-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:3px 0}
.scenedebug-panel .sd-label{display:flex;gap:6px;align-items:center;margin:2px 0}.scenedebug-panel .sd-label>span:first-child{min-width:74px;opacity:.8}
.scenedebug-panel .sd-slider{display:flex;gap:4px;align-items:center;flex:1}.scenedebug-panel .sd-slider input{flex:1;min-width:0}.scenedebug-panel output{min-width:48px;text-align:right;opacity:.8}
.scenedebug-panel button,.scenedebug-panel select,.scenedebug-panel textarea{background:#2a2a2e;color:#ddd;border:1px solid #444;border-radius:4px;font:inherit;padding:2px 6px}
.scenedebug-panel button.on{background:#6a4a10}.scenedebug-panel textarea{width:100%;box-sizing:border-box}
.scenedebug-panel .sd-item{display:flex;gap:6px;align-items:center;padding:2px 4px;border-radius:4px}.scenedebug-panel .sd-item span{flex:1;cursor:pointer}
.scenedebug-panel .sd-presets button.sd-on{background:#3b6ea8}
.scenedebug-panel .sd-item.sel{background:#33405a}.scenedebug-panel .sd-small{opacity:.65;font-size:11px;margin:2px 0}
.scenedebug-panel .sd-expr{border-top:1px solid #2a2a2e;padding:3px 0}.scenedebug-panel .sd-expr details{border:0;padding:0}.scenedebug-panel .sd-expr summary{font-weight:400;opacity:.7}
.scenedebug-panel .sd-key{display:inline-block;width:9px;height:9px;border-radius:50%;flex:none}
.scenedebug-panel .sd-status{min-height:1em;opacity:.8}.scenedebug-panel .sd-status.err{color:#f88}`,
  );
}
