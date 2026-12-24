/*
 * Debug wind visual (owyn-9ah.58; docs/architecture/client.md § Hair): a ring fan upwind of the head, streamlines
 * flowing past it, and a corner readout. Shown with ?debug=1 or View > Show wind. One LineSegments (one draw call),
 * rebuilt on the CPU each frame from the same gust field the hair shader uses (src/wind.ts windField); world-fixed
 * like the wind, so it stays put while the head orbits. Created on first show; hidden = no updates, no draw.
 */
import * as THREE from 'three';
import { getWind } from './hair';
import { compassSvg } from './compass';
import { windDirWorld, windField, windTime } from './wind';

const FAN_DIST = 0.45; // m upwind of the head
const FAN_R = 0.12; // ring radius; blades span 0.06..FAN_R so the face behind stays clear
const RING_SEG = 32;
const BLADES = 5;
const LINES = 48;
const DOWNWIND = 0.3; // streamlines run from the fan to this far past the head (m)
const VERTS = (RING_SEG + BLADES + LINES) * 2;

export type WindViz = ReturnType<typeof createWindViz>;

/** `view()`: world eye centres and the lens (avatar.debugEyes); the wind aims just below and behind the eyes . `add`: the avatar's addOverlay. */
export function createWindViz(add: (o: THREE.Object3D) => void, view: () => { eyes: { x: number; y: number; z: number }[]; lens: { x: number; y: number; z: number } }, hudHost: HTMLElement) {
  const pos = new Float32Array(VERTS * 3);
  const col = new Float32Array(VERTS * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  lines.renderOrder = 10;
  lines.name = 'windviz';
  lines.visible = false;
  add(lines);

  const hud = document.createElement('div');
  hud.className = 'windviz-hud';
  hud.hidden = true;
  hudHost.appendChild(hud);

  // streamline seeds: a disc across the wind (u, v in -1..1) and a progress 0..1 along it
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const parts = Array.from({ length: LINES }, () => {
    const r = Math.sqrt(rnd()) * 1.1;
    const a = rnd() * Math.PI * 2;
    return { u: r * Math.cos(a), v: r * Math.sin(a), k: rnd() };
  });
  let spin = 0;
  let last = -1;
  let gust0 = 1;
  let hudAt = 0;
  const c = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  let vi = 0;
  const put = (x: THREE.Vector3, b: number) => {
    pos.set([x.x, x.y, x.z], vi * 3);
    col.set([0.55 * b, 0.85 * b, 1.0 * b], vi * 3);
    vi++;
  };

  function update(nowMs = performance.now()) {
    if (!lines.visible) return;
    const dt = last < 0 ? 0 : Math.min((nowMs - last) / 1000, 0.1);
    last = nowMs;
    const w = getWind();
    const t = windTime(nowMs);
    const strength = Math.min(Math.max(w.strength, 0), 1.5);
    const gust = Math.min(Math.max(w.gust, 0), 1);
    const wd = windDirWorld(w.dir);
    dir.set(wd.x, wd.y, wd.z);
    side.crossVectors(dir, up).normalize();
    const { eyes: es, lens } = view();
    c.set(0, 0, 0);
    for (const e of es) c.x += e.x / es.length, c.y += e.y / es.length, c.z += e.z / es.length;
    if (es.length) c.y -= 0.03;
    // the shader samples the field in head-mesh space; along-wind phase is the same in any frame, so take the
    // head centre as the origin (the HUD gust is exactly the field at the mesh origin)
    gust0 = strength > 0 ? windField({ x: 0, y: 0, z: 0 }, wd, 0, t, gust)[0] : 0;
    spin += dt * (1 + 14 * strength * gust0);
    vi = 0;
    // wind from the viewer's side: keep the fan in front of the lens, halfway, and small enough to frame the face
    const camUp = -((lens.x - c.x) * dir.x + (lens.y - c.y) * dir.y + (lens.z - c.z) * dir.z);
    const fanD = camUp > 0 ? Math.min(FAN_DIST, 0.5 * camUp) : FAN_DIST;
    const fanR = camUp > 0 ? Math.min(FAN_R, Math.max(0.03, 0.25 * (camUp - fanD))) : FAN_R;
    const fan = c.clone().addScaledVector(dir, -fanD);
    const ring = (i: number) => {
      const a = (i / RING_SEG) * Math.PI * 2;
      return p.copy(fan).addScaledVector(side, Math.cos(a) * fanR).addScaledVector(up, Math.sin(a) * fanR);
    };
    const bFan = strength > 0 ? 0.7 : 0.25;
    for (let i = 0; i < RING_SEG; i++) {
      put(ring(i), bFan);
      put(ring(i + 1), bFan);
    }
    for (let i = 0; i < BLADES; i++) {
      const a = spin + (i / BLADES) * Math.PI * 2;
      for (const [r, da] of [[fanR * 0.5, 0], [fanR * 0.95, 0.35]] as const)
        put(p.copy(fan).addScaledVector(side, Math.cos(a + da) * r).addScaledVector(up, Math.sin(a + da) * r), bFan * 0.8);
    }
    const speed = 0.15 + 0.5 * strength; // m/s at gust 1
    for (const q of parts) {
      const along = -fanD + q.k * (DOWNWIND + fanD);
      p.copy(c).addScaledVector(dir, along).addScaledVector(side, q.u * FAN_R).addScaledVector(up, q.v * FAN_R);
      const rel = { x: p.x - c.x, y: p.y - c.y, z: p.z - c.z };
      const g = strength > 0 ? windField(rel, wd, 0, t, gust)[0] : 0;
      q.k += (dt * speed * g) / (DOWNWIND + fanD);
      if (q.k > 1) q.k -= 1;
      const fade = Math.sin(Math.PI * Math.min(Math.max(q.k, 0), 1));
      const b = fade * Math.min(1, 0.15 + 0.45 * strength * g);
      const len = 0.015 + 0.04 * strength * g;
      put(p, 0);
      put(p.addScaledVector(dir, len), b);
    }
    geo.attributes.position!.needsUpdate = true;
    geo.attributes.color!.needsUpdate = true;
    if (nowMs - hudAt > 100) {
      hudAt = nowMs;
      const bar = Math.round(Math.min(gust0 / 2, 1) * 100);
      hud.innerHTML = `${compassSvg(w.dir, 36)}<div><div>wind ${strength.toFixed(2)} · from ${Math.round(w.dir)}° · gusty ${gust.toFixed(2)}</div><div class="windviz-bar"><i style="width:${bar}%"></i></div><small>gust ×${gust0.toFixed(2)}</small></div>`;
    }
  }

  function setVisible(on: boolean) {
    lines.visible = on;
    hud.hidden = !on;
    last = -1;
    if (on) update();
  }

  /** for the headless check */
  function probe() {
    return { visible: lines.visible, verts: VERTS, spin, gust: gust0, sample: Array.from(pos.slice((RING_SEG + BLADES) * 6, (RING_SEG + BLADES) * 6 + 12)), blade: Array.from(pos.slice(RING_SEG * 6, RING_SEG * 6 + 6)) };
  }
  return { update, setVisible, probe, object: lines };
}
