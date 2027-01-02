// Stiff cloth for collars (docs/art/cloth.md, "Collars"): a garment's points that carry `_flap` (0 where they are sewn down,
// 1 at the free edge) hang from a ring of points round his neck, each a stiff, damped spring after the place the skinning
// has for it. So a collar gives a little as his head turns and in wind, and never flops. The points are moved on the
// processor, as offsets to the positions before skinning, so shadows, weave and both renderers need nothing of their own,
// and a collar that hasn't moved is exactly the skinned one.
import * as THREE from 'three';
import table from '../config/collar.json';
import { DETAIL, type ClothWind } from './cloth';
import { windField } from './wind';

export type CollarDef = {
  /** pull back to the skinned shape (1/s²) and what damps its speed (1/s) */
  stiff: number;
  damp: number;
  /** how much of the wind it takes */
  wind: number;
  /** how far the free edge may go, and how far in towards his neck (face mm) */
  loose: number;
  in: number;
};
export const COLLARS = table as Record<string, CollarDef>;

/** points round the neck, steps a second (half on the middle tier) and at most in a frame, the share of his movement that carries the collar */
const POINTS = 16, RATE = 240, MOST = 8, CARRY = 0.6;
/** m/s² at wind strength 1, across the cloth */
const WIND = 9;
/** metres in one frame that are no movement of his, and the offset (metres) that counts as none */
const JUMP = 0.08, NONE = 2e-6;

const TAU = 2 * Math.PI;

/** a free point of a mesh: which, how free, and its place between two points of the ring */
type Free = { i: number; k: number; a: number; b: number; u: number };
type Held = { attr: THREE.BufferAttribute; base: Float32Array; free: Free[] };

const m = new THREE.Matrix4(), s = new THREE.Matrix4(), l = new THREE.Matrix3(), v = new THREE.Vector3(), w = new THREE.Vector3();

export class Flap {
  /** how many points move */
  readonly points: number;
  private readonly skeleton: THREE.Skeleton;
  private readonly bind: THREE.Matrix4;
  private readonly held: Held[] = [];
  /** the ring at rest (world), which way out each is, and the bones it goes with */
  private readonly rest: THREE.Vector3[];
  private readonly out: THREE.Vector3[];
  private readonly own: Array<Array<[number, number]>>;
  private readonly target: THREE.Vector3[];
  private readonly was: THREE.Vector3[];
  private readonly x: THREE.Vector3[];
  private readonly speed: THREE.Vector3[];
  /** each point's offset in the mesh's own space */
  private readonly offset: THREE.Vector3[];
  private readonly inverse: THREE.Matrix3[] = [];
  private readonly normal: THREE.Vector3[] = [];
  /** how much of gravity his tipping adds: as made it hangs at rest already */
  private readonly down: THREE.Vector3[] = [];
  private settled = false;
  private still = true;

  constructor(readonly def: CollarDef, meshes: THREE.SkinnedMesh[], private readonly unit: number, private readonly rate: number = RATE) {
    const first = meshes[0]!;
    this.skeleton = first.skeleton;
    this.bind = first.bindMatrix.clone();
    const found = meshes.flatMap((mesh) => {
      const g = mesh.geometry, flap = g.getAttribute('_flap'), p = g.getAttribute('position');
      return Array.from({ length: p.count }, (_, i) => ({ mesh, i, k: flap.getX(i), at: new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.bindMatrix) })).filter((q) => q.k > 0);
    });
    const axis = found.reduce((t, q) => t.add(q.at), new THREE.Vector3()).divideScalar(found.length || 1);
    const angle = (p: THREE.Vector3) => (Math.atan2(p.x - axis.x, p.z - axis.z) + TAU) % TAU;
    const ring = Array.from({ length: POINTS }, () => ({ at: new THREE.Vector3(), sum: 0, own: new Map<number, number>() }));
    for (const q of found) {
      const r = ring[Math.round((angle(q.at) / TAU) * POINTS) % POINTS]!, g = q.mesh.geometry, si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
      r.at.addScaledVector(q.at, q.k);
      r.sum += q.k;
      for (let j = 0; j < 4; j++) if (sw.getComponent(q.i, j) > 0) r.own.set(si.getComponent(q.i, j), (r.own.get(si.getComponent(q.i, j)) ?? 0) + q.k * sw.getComponent(q.i, j));
    }
    // (an open collar has no points in front: those places are left out)
    const used = ring.flatMap((r, i) => (r.sum ? [i] : []));
    this.rest = used.map((i) => ring[i]!.at.divideScalar(ring[i]!.sum));
    this.out = this.rest.map((p) => new THREE.Vector3(p.x - axis.x, 0, p.z - axis.z).normalize());
    this.own = used.map((i) => [...ring[i]!.own].map(([b, k]): [number, number] => [b, k / ring[i]!.sum]));
    this.points = used.length;
    const clone = () => this.rest.map((p) => p.clone());
    this.target = clone();
    this.was = clone();
    this.x = clone();
    this.speed = this.rest.map(() => new THREE.Vector3());
    this.offset = this.rest.map(() => new THREE.Vector3());
    const nearest = (place: number, step: number) => {
      for (let j = 0; j < POINTS; j++) {
        const k = used.indexOf((((place + step * j) % POINTS) + POINTS) % POINTS);
        if (k >= 0) return k;
      }
      return 0;
    };
    for (const mesh of meshes) {
      const attr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const free = found.filter((q) => q.mesh === mesh).map(({ i, k, at }) => {
        const t = (angle(at) / TAU) * POINTS, c = Math.floor(t);
        return { i, k, a: nearest(c, -1), b: nearest(c + 1, 1), u: t - c };
      });
      this.held.push({ attr, base: Float32Array.from(attr.array), free });
    }
  }

  /** Where the skinning has the ring now. */
  private follow() {
    const { bones, boneInverses } = this.skeleton;
    this.own.forEach((own, i) => {
      s.elements.fill(0);
      for (const [b, k] of own) {
        m.multiplyMatrices(bones[b]!.matrixWorld, boneInverses[b]!);
        for (let e = 0; e < 16; e++) s.elements[e]! += k * m.elements[e]!;
      }
      this.was[i]!.copy(this.target[i]!);
      this.target[i]!.copy(this.rest[i]!).applyMatrix4(s);
      // (and back again: what an offset in the world is before skinning)
      l.setFromMatrix4(m.multiplyMatrices(s, this.bind)).invert();
      this.inverse[i] = (this.inverse[i] ?? new THREE.Matrix3()).copy(l);
      this.normal[i] = (this.normal[i] ?? new THREE.Vector3()).copy(this.out[i]!).transformDirection(s);
      this.down[i] = (this.down[i] ?? new THREE.Vector3()).set(s.elements[4]!, s.elements[5]! - 1, s.elements[6]!);
    });
  }
  /** Moves the collar by `dt` seconds, after the bones are posed. `wind` null: still air. */
  step(dt: number, wind: ClothWind | null = null) {
    this.follow();
    const { def, unit } = this, steps = Math.min(Math.max(Math.round(dt * this.rate), 1), MOST), h = dt / steps;
    const cut = !this.settled || this.target.some((t, i) => t.distanceTo(this.was[i]!) > JUMP);
    this.settled = true;
    this.x.forEach((x, i) => {
      const t = this.target[i]!, speed = this.speed[i]!, n = this.normal[i]!;
      if (cut) {
        x.copy(t);
        speed.set(0, 0, 0);
      } else x.addScaledVector(v.subVectors(t, this.was[i]!), CARRY);
      const force = w.copy(this.down[i]!).multiplyScalar(9.81);
      if (wind) {
        const { dir } = wind, [g, flutter] = windField(x, dir, i / this.points, wind.t, wind.gust);
        const push = WIND * def.wind * wind.strength * g, lift = push * (dir.x * n.x + dir.y * n.y + dir.z * n.z + 0.35 * flutter);
        force.addScaledVector(n, lift).addScaledVector(v.set(dir.x, dir.y, dir.z), 0.25 * push);
      }
      for (let q = 0; q < steps && !cut; q++) {
        speed.addScaledVector(v.subVectors(t, x), def.stiff * h).addScaledVector(force, h).multiplyScalar(1 / (1 + def.damp * h));
        x.addScaledVector(speed, h);
      }
      // no further than it may, and hardly any way in: his neck is there
      const off = v.subVectors(x, t), deep = -def.in * unit - off.dot(n);
      if (deep > 0) off.addScaledVector(n, deep);
      off.clampLength(0, def.loose * unit);
      x.copy(t).add(off);
      this.offset[i]!.copy(off).applyMatrix3(this.inverse[i]!);
    });
    this.show();
  }

  private show() {
    const moved = this.offset.some((o) => o.length() > NONE);
    if (!moved && this.still) return;
    this.still = !moved;
    for (const { attr, base, free } of this.held) {
      const at = attr.array as Float32Array;
      for (const { i, k, a, b, u } of free) {
        v.lerpVectors(this.offset[a]!, this.offset[b]!, u).multiplyScalar(moved ? k : 0);
        at[3 * i] = base[3 * i]! + v.x;
        at[3 * i + 1] = base[3 * i + 1]! + v.y;
        at[3 * i + 2] = base[3 * i + 2]! + v.z;
      }
      attr.needsUpdate = true;
    }
  }

  /** Back to skinning alone. */
  takeOff() {
    for (const { attr, base } of this.held.splice(0)) {
      (attr.array as Float32Array).set(base);
      attr.needsUpdate = true;
    }
  }
}

/** A collar for each of `worn` that has an entry in the table and points marked free; none on the lowest tier. */
export function hangCollars(worn: Array<{ name: string; root: THREE.Object3D }>, unit: number, tier: keyof typeof DETAIL): Flap[] {
  if (!DETAIL[tier]) return [];
  return worn.flatMap((w) => {
    const meshes: THREE.SkinnedMesh[] = [];
    w.root.traverse((o) => void ((o as THREE.SkinnedMesh).isSkinnedMesh && (o as THREE.SkinnedMesh).geometry.getAttribute('_flap') && meshes.push(o as THREE.SkinnedMesh)));
    return Object.hasOwn(COLLARS, w.name) && meshes.length ? [new Flap(COLLARS[w.name]!, meshes, unit, DETAIL[tier] < 1 ? RATE / 2 : RATE)] : [];
  });
}
