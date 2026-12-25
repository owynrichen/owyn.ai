// The scene editor's "Face pulls": the head's shape keys drawn as bones would be (a ball where each pulls, an arrow for
// which way and how far), live, and changed by dragging or with sliders. The maths and the saving are in
// src/facepulls.ts. See docs/architecture/client.md "Face pulls".
import * as THREE from 'three';
import { LIMITS, NO_PULL, PULL_GROUPS, type Handle, type HeadPulls, type Pull } from '../facepulls';
import { PresetStore, UNSAVED, type Preset } from '../pullpresets';
import { btn, h, label, row, section, slider, type El } from './dom';
import type { SceneDebugHost } from './runtime';

const LEFT = /Left$/, RIGHT = /Right$/;
const otherSide = (k: string) => (LEFT.test(k) ? k.replace(LEFT, 'Right') : RIGHT.test(k) ? k.replace(RIGHT, 'Left') : null);
const colourOf = (key: string) => PULL_GROUPS.find((g) => g.keys.includes(key.replace(/(Left|Right)$/, '*')) || g.keys.includes(key))?.colour ?? 0xffffff;
/** the heat map's red end (mm) */
const HOT = 10;
/** how near a click has to be to grab a ball or a tip (CSS px) */
const GRAB = 11;

type Bone = { key: string; h: Handle; group: THREE.Group; ball: THREE.Mesh; tip: THREE.Mesh; live: THREE.Mesh; shaft: THREE.Mesh };
type Show = 'all' | 'moving' | 'selected';

export class PullsPanel {
  readonly section: HTMLDetailsElement;
  private body = h('div');
  private root = new THREE.Group();
  private bones: Bone[] = [];
  private pulls: HeadPulls | null = null;
  private on = false;
  private visible = true;
  private show: Show = 'all';
  private heat: 'off' | 'key' | 'live' = 'off';
  private heatMesh: THREE.Mesh | null = null;
  private selected = 'mouthSmileLeft';
  private both = true;
  /** the selected key held at this weight, 0 = the face plays as usual */
  private hold = 0;
  private drag: { key: string; what: 'ball' | 'tip'; plane: THREE.Plane; from: THREE.Vector3; start: Pull; h: Handle } | null = null;
  private queued = false;
  private presets = new PresetStore();

  constructor(private host: SceneDebugHost, private say: (msg: string, err?: boolean) => void, private onOpen: (on: boolean) => void = () => {}) {
    this.root.name = 'face-pulls';
    this.section = section('Face pulls', this.body);
    this.section.dataset.section = 'pulls';
    this.section.open = false;
    this.section.addEventListener('toggle', () => this.setOn(this.section.open));
    window.addEventListener('pointerdown', this.onDown, true);
    window.addEventListener('pointermove', this.onMove, true);
    window.addEventListener('pointerup', this.onUp, true);
    window.addEventListener('pointercancel', this.onUp, true);
    host.facePulls!.onHead(() => {
      this.pulls = null;
      this.clear();
      if (this.on) this.build();
    });
  }

  setVisible(on: boolean) {
    this.visible = on;
    this.setOn(on && this.section.open);
  }

  get open() {
    return this.on;
  }

  private setOn(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.onOpen(on);
    if (on) {
      this.build();
      requestAnimationFrame(this.frame);
    } else {
      this.setHold(0);
      this.clear();
    }
  }

  // ---- in the scene ----

  private clear() {
    this.drag = null;
    this.root.removeFromParent();
    for (const b of this.bones) b.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) (m.material as THREE.Material).dispose();
    });
    this.root.clear();
    this.bones = [];
    this.setHeat('off');
  }

  private build() {
    this.pulls = this.host.facePulls!.current();
    if (this.pulls) {
      // the group's own space is face mm
      this.pulls.head.add(this.root);
      this.root.matrixAutoUpdate = false;
      this.root.matrix.copy(this.pulls.toLocal);
      for (const key of this.pulls.keys()) this.bones.push(this.bone(key));
      if (!this.bones.some((b) => b.key === this.selected)) this.selected = this.bones[0]?.key ?? '';
    }
    this.draw();
  }

  private bone(key: string): Bone {
    const mat = (opacity: number) => new THREE.MeshBasicMaterial({ color: colourOf(key), depthTest: false, depthWrite: false, transparent: true, opacity, toneMapped: false });
    const mesh = (g: THREE.BufferGeometry, opacity: number, order: number) => {
      const m = new THREE.Mesh(g, mat(opacity));
      m.renderOrder = order;
      m.raycast = () => {};
      return m;
    };
    const group = new THREE.Group();
    const b = { key, h: this.pulls!.now(key)!, group, ball: mesh(BALL, 0.95, 1003), tip: mesh(CONE, 0.95, 1002), shaft: mesh(ROD, 0.4, 1000), live: mesh(ROD, 1, 1001) };
    group.add(b.shaft, b.live, b.tip, b.ball);
    this.root.add(group);
    this.placeBone(b);
    return b;
  }

  private placeBone(b: Bone) {
    b.h = this.pulls!.now(b.key)!;
    b.group.position.set(...b.h.at);
    b.group.quaternion.setFromUnitVectors(UP, new THREE.Vector3(...b.h.way).normalize());
    const len = Math.max(b.h.mm, 0.5);
    b.shaft.scale.set(0.5, len, 0.5);
    b.tip.position.y = len;
  }

  private frame = () => {
    if (!this.on) return;
    requestAnimationFrame(this.frame);
    if (!this.pulls) return;
    const { head } = this.pulls;
    for (const b of this.bones) {
      const w = head.morphTargetInfluences![head.morphTargetDictionary![b.key]!] ?? 0;
      const sel = b.key === this.selected;
      b.group.visible = this.visible && (this.show === 'all' || (this.show === 'moving' ? w > 0.02 || sel : sel));
      b.live.visible = w > 0.01;
      b.live.scale.set(sel ? 1.3 : 0.9, Math.max(0.01, w * b.h.mm), sel ? 1.3 : 0.9);
      b.ball.scale.setScalar(sel ? 1.7 : 1.1);
      b.tip.scale.setScalar(sel ? 1.5 : 1);
      (b.shaft.material as THREE.Material).opacity = sel ? 0.8 : 0.4;
    }
    if (this.heat === 'live') this.paint();
  };

  // ---- heat map: a second skin over the first, coloured by how far each vertex goes ----

  private setHeat(mode: typeof this.heat) {
    this.heat = mode;
    if (mode === 'off' || !this.pulls) {
      this.heatMesh?.removeFromParent();
      (this.heatMesh?.material as THREE.Material | undefined)?.dispose();
      this.heatMesh = null;
      return;
    }
    if (!this.heatMesh) {
      const { head } = this.pulls;
      const g = head.geometry;
      if (!g.getAttribute('pullHeat')) g.setAttribute('pullHeat', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count), 1).setUsage(THREE.DynamicDrawUsage));
      const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      mat.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float pullHeat;\nvarying float vHeat;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeat = pullHeat;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vHeat;').replace(
          '#include <color_fragment>',
          `float t = clamp(vHeat / ${HOT.toFixed(1)}, 0.0, 1.0);
diffuseColor.rgb = clamp(vec3(3.0 * t - 1.0, 1.5 - abs(3.0 * t - 1.5), 2.0 - 3.0 * t), 0.0, 1.0);
diffuseColor.a = 0.7 * smoothstep(0.1, 1.0, vHeat);`,
        );
      };
      mat.customProgramCacheKey = () => 'owyn-pull-heat';
      const m = new THREE.Mesh(g, mat);
      m.name = 'pull-heat';
      m.morphTargetInfluences = head.morphTargetInfluences;
      m.morphTargetDictionary = head.morphTargetDictionary;
      m.frustumCulled = false;
      m.raycast = () => {};
      m.renderOrder = 5;
      head.add(m);
      this.heatMesh = m;
    }
    this.paint();
  }

  private paint() {
    const a = this.pulls?.head.geometry.getAttribute('pullHeat') as THREE.BufferAttribute | undefined;
    if (!a) return;
    this.pulls!.heat(this.heat === 'live' ? null : this.selected, a.array as Float32Array);
    a.needsUpdate = true;
  }

  // ---- dragging ----

  private pointer(ev: PointerEvent) {
    const r = this.host.renderer.domElement.getBoundingClientRect();
    return { r, x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  private rayAt(ev: PointerEvent) {
    const { r, x, y } = this.pointer(ev);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / r.width) * 2 - 1, 1 - (y / r.height) * 2), this.host.camera);
    return ray.ray;
  }

  private onDown = (ev: PointerEvent) => {
    const canvas = this.host.renderer.domElement;
    if (!this.on || !this.pulls || ev.target !== canvas) return;
    const { r, x, y } = this.pointer(ev);
    let best = GRAB, hit: { b: Bone; what: 'ball' | 'tip' } | null = null;
    const v = new THREE.Vector3();
    for (const b of this.bones) {
      if (!b.group.visible) continue;
      for (const what of ['ball', 'tip'] as const) {
        b[what].getWorldPosition(v).project(this.host.camera);
        // the selected one wins where they crowd
        const d = Math.hypot(((v.x + 1) / 2) * r.width - x, ((1 - v.y) / 2) * r.height - y) - (b.key === this.selected ? 4 : 0);
        if (d < best) [best, hit] = [d, { b, what }];
      }
    }
    if (!hit) return;
    ev.stopImmediatePropagation();
    const { b, what } = hit;
    this.select(b.key);
    const normal = this.pulls.normalAt(b.h).transformDirection(this.root.matrixWorld);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, b[what].getWorldPosition(new THREE.Vector3()));
    const from = this.rayAt(ev).intersectPlane(plane, new THREE.Vector3());
    if (from) this.drag = { key: b.key, what, plane, from: this.root.worldToLocal(from), start: this.pull(b.key), h: b.h };
  };

  private onMove = (ev: PointerEvent) => {
    const g = this.drag;
    if (!g || !this.pulls) return;
    const to = this.rayAt(ev).intersectPlane(g.plane, new THREE.Vector3());
    if (!to) return;
    const by = this.root.worldToLocal(to).sub(g.from);
    const { up, out } = this.pulls.along(g.h);
    if (g.what === 'ball') this.edit(g.key, { up: g.start.up + by.dot(up), out: g.start.out + by.dot(out) });
    else {
      // the tip: its angle in the surface and its length
      const way = new THREE.Vector3(...g.h.way).multiplyScalar(g.h.mm);
      const was = Math.atan2(way.dot(up), way.dot(out));
      const lift = way.clone().addScaledVector(up, -way.dot(up)).addScaledVector(out, -way.dot(out)); // what points out of the surface
      way.add(by);
      const turn = THREE.MathUtils.euclideanModulo(THREE.MathUtils.radToDeg(Math.atan2(way.dot(up), way.dot(out)) - was) + 180, 360) - 180;
      const flat = Math.hypot(way.dot(up), way.dot(out));
      this.edit(g.key, { turn: g.start.turn + turn, strength: (g.start.strength * Math.hypot(flat, lift.length())) / g.h.mm });
    }
  };

  private onUp = () => {
    if (!this.drag) return;
    this.drag = null;
    this.draw();
  };

  // ---- changes ----

  private pull(key: string): Pull {
    const { store, name } = this.host.facePulls!;
    return { ...NO_PULL, ...store.get(name())[key] };
  }

  private edit(key: string, change: Partial<Pull>) {
    const { store, name } = this.host.facePulls!;
    store.edit(name(), key, change);
    const other = this.both && otherSide(key);
    if (other) store.replace(name(), { ...store.get(name()), [other]: { ...store.get(name())[key] } });
    this.refresh();
  }

  /** the head and the handles, once per frame at most (each change re-uploads the head's morph targets) */
  private refresh() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.host.facePulls!.refresh();
      if (!this.pulls) return;
      for (const b of this.bones) this.placeBone(b);
      if (this.heat === 'key') this.paint();
      this.numbers();
      this.presetState();
    });
  }

  private presetState() {
    const { store, name } = this.host.facePulls!;
    const on = this.presets.match(name(), store.get(name()));
    for (const b of this.body.querySelectorAll<HTMLButtonElement>('[data-preset]')) {
      const is = b.dataset.preset === on?.id;
      b.classList.toggle('sd-on', is);
      b.setAttribute('aria-pressed', String(is));
    }
  }

  private select(key: string) {
    if (key === this.selected) return;
    this.selected = key;
    if (this.hold) this.setHold(this.hold);
    if (this.heat === 'key') this.paint();
    this.draw();
  }

  private setHold(w: number) {
    if (!w && !this.hold) return;
    this.hold = w;
    const other = this.both && otherSide(this.selected);
    this.host.setPose?.(w ? { [this.selected]: w, ...(other && { [other]: w }) } : null);
  }

  // ---- presets ----

  /** Puts a preset on the face. What was there and is saved nowhere is kept as "unsaved changes". */
  private use(p: Preset) {
    const { store, name } = this.host.facePulls!;
    const head = name(), now = store.get(head);
    if (!this.presets.match(head, now)) this.presets.save(head, UNSAVED, now);
    store.replace(head, structuredClone(p.pulls));
    this.refresh();
    this.draw();
    this.say(`${p.name}: on`);
  }

  private presetRows(): El[] {
    const { store, name } = this.host.facePulls!;
    const head = name(), now = store.get(head);
    const on = this.presets.match(head, now);
    const field = h('input', { type: 'text', placeholder: 'preset name', value: on && !on.builtin ? on.name : '' });
    const area = h('textarea', { rows: 2, placeholder: 'paste presets here, then Import presets' });
    const attempt = (fn: () => string) => {
      try {
        const msg = fn();
        this.draw();
        this.say(msg);
      } catch (err) {
        this.say(err instanceof Error ? err.message : String(err), true);
      }
    };
    const own = () => {
      if (!on || on.builtin) throw new Error('choose a saved preset first');
      return on.name;
    };
    const buttons = this.presets.list(head).map((p) => {
      const b = btn(p.name, () => this.use(p));
      b.dataset.preset = p.id;
      b.setAttribute('aria-pressed', String(p.id === on?.id));
      if (p.id === on?.id) b.classList.add('sd-on');
      return b;
    });
    return [
      h('div', { className: 'sd-small', textContent: `Presets for ${head}: ${on ? `"${on.name}" is on` : 'changed, not saved'}` }),
      h('div', { className: 'sd-row sd-presets' }, ...buttons),
      row(field),
      row(
        btn('save current as', () => attempt(() => `saved as "${this.presets.save(head, field.value, store.get(head)).name}"`)),
        btn('rename', () => attempt(() => {
          this.presets.rename(head, own(), field.value);
          return 'renamed';
        })),
        btn('delete', () => attempt(() => {
          this.presets.delete(head, own());
          return 'deleted (the face keeps it until another is chosen)';
        })),
      ),
      row(
        btn('Export presets', () => {
          area.value = this.presets.export(head);
          navigator.clipboard.writeText(area.value).then(() => this.say('presets copied'), () => this.say('clipboard blocked: the JSON is in the box'));
        }),
        btn('Import presets', () => attempt(() => `${this.presets.import(head, area.value)} preset(s) imported`)),
      ),
      area,
    ];
  }

  // ---- panel ----

  private info = h('div', { className: 'sd-small' });
  private numbers() {
    const b = this.bones.find((x) => x.key === this.selected);
    if (!b) return;
    const { at, angle, mm, sigma } = b.h;
    this.info.textContent = `pulls from ${Math.abs(at[0]).toFixed(1)} mm out, ${at[1].toFixed(1)} mm up (from between the eyes); ${angle.toFixed(0)}° (0 = straight out, 90 = straight up); ${mm.toFixed(1)} mm at full; ${sigma.toFixed(1)} mm wide`;
  }

  private draw() {
    if (!this.pulls) {
      this.body.replaceChildren(h('div', { className: 'sd-small', textContent: 'no head with shape keys is shown' }));
      return;
    }
    const { store, name } = this.host.facePulls!;
    const choose = <T extends string>(options: Record<T, string>, now: T, fn: (v: T) => void) => {
      const s = h('select', {}, ...Object.entries<string>(options).map(([value, textContent]) => h('option', { value, textContent, selected: value === now })));
      s.addEventListener('change', () => fn(s.value as T));
      return s;
    };
    const both = h('input', { type: 'checkbox', checked: this.both });
    both.addEventListener('change', () => (this.both = both.checked));
    const changed = store.get(name());
    const list = choose(Object.fromEntries(this.bones.map((b) => [b.key, b.key + (changed[b.key] ? ' *' : '')])), this.selected, (k) => this.select(k));
    const e = this.pull(this.selected);
    const control = (text: string, f: keyof Pull, step: number, fmt: (v: number) => string) => {
      const el = label(text, slider(LIMITS[f][0], LIMITS[f][1], step, e[f], (v) => this.edit(this.selected, { [f]: v }), fmt));
      el.dataset.pull = f;
      return el;
    };
    const mm = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)} mm`;
    const area = h('textarea', { rows: 3, placeholder: 'paste face pulls here, then Import' });
    const dot = h('span', { className: 'sd-key' });
    dot.style.background = `#${colourOf(this.selected).toString(16).padStart(6, '0')}`;
    const kids: El[] = [
      ...this.presetRows(),
      h('div', { className: 'sd-small', textContent: 'Drag a ball to move where it pulls, an arrow tip for direction and strength. The thick part of an arrow is what is on now.' }),
      row(label('show', choose({ all: 'all', moving: 'moving now', selected: 'selected' }, this.show, (v) => (this.show = v))), label('heat', choose({ off: 'off', key: 'selected key', live: 'live' }, this.heat, (v) => this.setHeat(v)))),
      row(dot, list, h('label', {}, both, ' both sides')),
      this.info,
      label('hold it at', slider(0, 1, 0.01, this.hold, (v) => this.setHold(v))),
      control('up / down', 'up', 0.1, mm),
      control('out / in', 'out', 0.1, mm),
      control('direction', 'turn', 1, (v) => `${v > 0 ? '+' : ''}${v.toFixed(0)}°`),
      control('strength', 'strength', 0.01, (v) => `x ${v.toFixed(2)}`),
      control('width', 'reach', 0.01, (v) => `x ${v.toFixed(2)}`),
      row(
        btn('reset this pull', () => {
          this.edit(this.selected, NO_PULL);
          this.draw();
        }),
        btn('reset all pulls', () => {
          store.replace(name(), {});
          this.refresh();
          this.draw();
          this.say(`${name()} is as it came`);
        }),
      ),
      h('div', { className: 'sd-small', textContent: `Saved on this device for ${name()}. Lip-sync and expressions use the changed keys.` }),
      row(
        btn('Copy face pulls', async () => {
          area.value = store.export(name());
          try {
            await navigator.clipboard.writeText(area.value);
            this.say('face pulls copied');
          } catch {
            this.say('clipboard blocked: the JSON is in the box');
          }
        }),
        btn('Import pulls', () => {
          try {
            const made = store.import(name(), area.value);
            this.refresh();
            this.draw();
            this.say(made === name() ? 'face pulls imported' : `face pulls imported (they were made on ${made})`);
          } catch (err) {
            this.say(`not imported: ${err instanceof Error ? err.message : err}`, true);
          }
        }),
      ),
      area,
    ];
    this.body.replaceChildren(...kids);
    this.numbers();
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const BALL = new THREE.SphereGeometry(1, 16, 12);
const CONE = new THREE.ConeGeometry(0.9, 2.2, 12);
const ROD = new THREE.CylinderGeometry(0.45, 0.45, 1, 8).translate(0, 0.5, 0);
