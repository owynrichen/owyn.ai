// Cloth for the loose parts of what he wears (docs/art/cloth.md): one mechanism, which a garment joins with an entry in
// config/cloth.json. Below the garment's `top` a coarse cage of points hangs round him. Each frame the points go where the
// skinning would put them, and from there are moved by swing, wind, their neighbours and his legs; the garment's vertices
// hang from the four nearest. The points are bones to the renderer, so shadows, weave, levels of detail and the WebGPU
// renderer need nothing of their own, and a cage that hasn't moved gives exactly the skinned garment.
// Cages are laid out in face mm from the eyes at rest; the simulation is in world metres.
import * as THREE from 'three';
import table from '../config/cloth.json';
import { bone as rigBone } from './rig';
import { windField } from './wind';

export type ClothDef = {
  /** face mm: above this the garment is only skinned */
  top: number;
  rows: number;
  cols: number;
  /** open in front: half the opening's angle (radians); a closed ring without it */
  open?: number;
  /** how far the hem may go from where the skinning has it, and how far in towards him (face mm) */
  loose: number;
  in: number;
  /** pull back to the skinned shape (1/s²; a 40 cm pendulum has about 25), and what the air takes from its speed (1/s) */
  stiff: number;
  damp: number;
  /** how much of the wind it takes */
  wind: number;
  /** kept off the legs (face mm) */
  gap: number;
  /** strips instead of a ring round him (scarf ends, a tie): each from x to x (face mm), `cols` points wide, flat on his front */
  strips?: Array<[number, number]>;
  /** face mm: the cage ends here and is held there too (a tie tucked under a buttoned jacket); below it only skinned */
  to?: number;
};
/** the top of what he sits on: `into` takes the world to its middle (y up out of it), `half` its width and depth in metres */
export type Seat = { into: THREE.Matrix4; half: [number, number]; round?: boolean };
export const CLOTH = table as unknown as Record<string, ClothDef>;

/** the wind on cloth: which way it blows (world), its strength and gusts as src/hair.ts has them, and its clock */
export type ClothWind = { dir: { x: number; y: number; z: number }; strength: number; gust: number; t: number };

/** steps a second (half as many on the middle tier) and at most in a frame; the share of his own movement that carries the cloth along instead of swinging it */
const RATE = 240, MOST = 8, CARRY = 0.6;
/** m/s² at wind strength 1, across the cloth */
const WIND = 9;
/** share of a bend and of a skewed cell taken out each step; how much of its slide cloth loses on a leg */
const BEND = 0.3, SHEAR = 0.3, GRIP = 0.4;
/** steps from the pose at rest to the present one when cloth is put on */
const SETTLE = 160;
/** the legs' shape: a ring of the trousers every so many face mm, from below the crotch, where they part, to below the knee */
const LEG = { from: -835, to: -1240, every: 70 };
/** face mm from the trousers at the hips, even where a garment was drawn closer */
const LEAST = 7;
/** past this much of an arm's weight a point is sleeve, and left alone */
const ARM = 0.3;
/** metres under a seat's top that still count as on it, and face mm kept above it */
const SEAT_DEEP = 0.2, SEAT_GAP = 6;
/** quiet frames before it stops being worked out, and metres in one frame that are no movement of his */
const SLEEP = 40, JUMP = 0.08;

const TAU = 2 * Math.PI;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const isArm = (name: string) => /Shoulder|Arm|Hand/i.test(name);

/** a point of a mesh at rest: where it is (face mm) and what holds it */
type Rest = { at: THREE.Vector3; own: Array<[number, number]>; arm: number };
type Frame = { eyeMid: THREE.Vector3; unit: number };

function restOf(mesh: THREE.SkinnedMesh, { eyeMid, unit }: Frame, arms: boolean[]): Rest[] {
  const g = mesh.geometry, p = g.getAttribute('position'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  return Array.from({ length: p.count }, (_, i) => {
    const own: Array<[number, number]> = [];
    for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > 0) own.push([si.getComponent(i, k), sw.getComponent(i, k)]);
    return { at: new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.bindMatrix).sub(eyeMid).divideScalar(unit), own, arm: own.reduce((s, [b, w]) => s + (arms[b] ? w : 0), 0) };
  });
}

const strongest = (w: Map<number, number>, most: number): Array<[number, number]> => {
  const top = [...w].sort((a, b) => b[1] - a[1]).slice(0, most), sum = top.reduce((s, [, v]) => s + v, 0);
  return top.map(([b, v]) => [b, v / sum]);
};

/** the angle round him from straight ahead, to his left, 0 to 2 pi */
const angleOf = (x: number, z: number) => (Math.atan2(x, z) + TAU) % TAU;

/** Where a cage's points are at rest (face mm), what bones they go with, and where an (x, y, z) sits among them. */
export class Cage {
  readonly at: THREE.Vector3[] = [];
  readonly own: Array<Array<[number, number]>> = [];
  readonly bottom: number;
  /** points across: all of them, and in each strip (a ring is one) */
  readonly cols: number;
  constructor(readonly def: ClothDef, readonly rows: number, readonly per: number, private readonly axis: { x: number; z: number }, points: Rest[]) {
    const strips = def.strips;
    this.cols = per * (strips?.length ?? 1);
    const near = points.filter((p) => p.at.y < def.top + 40 && p.arm < ARM).map((p) => ({ ...p, a: angleOf(p.at.x - axis.x, p.at.z - axis.z), r: Math.hypot(p.at.x - axis.x, p.at.z - axis.z) }));
    const inside = strips ? near.filter((p) => p.at.y < def.top && strips.some(([a, b]) => p.at.x > a && p.at.x < b)) : near;
    this.bottom = def.to ?? inside.reduce((m, p) => Math.min(m, p.at.y), def.top - 1);
    const down = (def.top - this.bottom) / (rows - 1), wide = strips ? 0 : (TAU * 170) / this.cols;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < this.cols; c++) {
        const y = def.top - r * down, strip = strips?.[Math.floor(c / per)];
        const a = strip ? 0 : this.angle(c), x = strip ? strip[0] + ((strip[1] - strip[0]) * (c % per)) / (per - 1) : 0;
        // the mean of the garment about there, the nearest counting most
        let sum = 0, radius = 0;
        const own = new Map<number, number>();
        for (const p of strip ? inside : near) {
          const across = strip ? Math.abs(p.at.x - x) / ((strip[1] - strip[0]) / (per - 1)) : (Math.abs(((p.a - a + 3 * Math.PI) % TAU) - Math.PI) * 170) / wide, up = (p.at.y - y) / down;
          const w = Math.exp(-3 * (across * across + up * up)) + 1e-12 / (1e-3 + across * across + up * up);
          sum += w;
          radius += w * (strip ? p.at.z : p.r);
          for (const [b, k] of p.own) own.set(b, (own.get(b) ?? 0) + w * k);
        }
        this.at.push(strip ? new THREE.Vector3(x, y, radius / sum) : new THREE.Vector3(axis.x + (Math.sin(a) * radius) / sum, y, axis.z + (Math.cos(a) * radius) / sum));
        this.own.push(strongest(own, 4));
      }
  }

  get closed() {
    return this.def.open === undefined && !this.def.strips;
  }

  private angle(c: number) {
    const gap = this.def.open;
    return gap === undefined ? (TAU * c) / this.cols : gap + ((TAU - 2 * gap) * c) / (this.cols - 1);
  }

  /** the column left of a place and how far on to the next, the row above it and how far down */
  place(p: THREE.Vector3): { c: number; right: number; u: number; r: number; v: number } {
    const down = clamp(((this.def.top - p.y) / (this.def.top - this.bottom)) * (this.rows - 1), 0, this.rows - 1);
    const r = Math.min(Math.floor(down), this.rows - 2), v = down - r;
    const { strips, open: gap } = this.def;
    if (strips) {
      const off = ([a, b]: [number, number]) => Math.abs(p.x - (a + b) / 2);
      const k = strips.reduce((best, s, i) => (off(s) < off(strips[best]!) ? i : best), 0), [a, b] = strips[k]!;
      const across = clamp((p.x - a) / (b - a), 0, 1) * (this.per - 1), c = Math.min(Math.floor(across), this.per - 2);
      return { c: k * this.per + c, right: k * this.per + c + 1, u: across - c, r, v };
    }
    const a = angleOf(p.x - this.axis.x, p.z - this.axis.z);
    const across = gap === undefined ? (a / TAU) * this.cols : clamp(((a - gap) / (TAU - 2 * gap)) * (this.cols - 1), 0, this.cols - 1);
    const c = Math.min(Math.floor(across), this.closed ? this.cols - 1 : this.cols - 2);
    return { c, right: (c + 1) % this.cols, u: across - c, r, v };
  }
}

/** a leg as balls down the middle of the trousers, each on its bone, with a cone from one to the next (face mm at rest) */
export type LegBall = { bone: number; at: THREE.Vector3; r: number };

export function legBalls(points: Rest[], bones: THREE.Bone[], axisX: number, knee: number): LegBall[][] {
  const id = (n: string) => bones.findIndex((b) => b.name === rigBone(n));
  return (['L', 'R'] as const).map((s) => {
    const side = s === 'L' ? 1 : -1, thigh = id(`thigh${s}`), shin = id(`shin${s}`);
    const mine = points.filter((p) => side * (p.at.x - axisX) > 0 && p.at.y < LEG.from + LEG.every && p.at.y > LEG.to - LEG.every);
    const balls: LegBall[] = [];
    for (let y = LEG.from; y >= LEG.to && thigh >= 0 && shin >= 0; y -= LEG.every) {
      const ring = mine.filter((p) => Math.abs(p.at.y - y) < LEG.every / 2);
      if (ring.length < 6) continue;
      const mid = (k: 'x' | 'z') => (Math.min(...ring.map((p) => p.at[k])) + Math.max(...ring.map((p) => p.at[k]))) / 2;
      const at = new THREE.Vector3(mid('x'), y, mid('z'));
      const far = ring.map((p) => Math.hypot(p.at.x - at.x, p.at.z - at.z)).sort((a, b) => a - b);
      balls.push({ bone: y > knee ? thigh : shin, at, r: far[Math.floor(0.9 * (far.length - 1))]! });
    }
    return balls;
  });
}

/** a point of the trousers under point `i` of a cage: where it is and which way is out (rest, metres), and the least room between them */
type Under = { i: number; own: Array<[number, number]>; at: THREE.Vector3; out: THREE.Vector3; room: number };

type Link = { a: Uint16Array; b: Uint16Array; rest: Float32Array; k: number };

const m = new THREE.Matrix4(), v0 = new THREE.Vector3(), sum = new THREE.Vector3(), dir = new THREE.Vector3();

/** One garment's loose part. */
export class Cloth {
  readonly cage: Cage;
  private readonly skeleton: THREE.Skeleton;
  private readonly nodes: THREE.Bone[];
  private readonly undo: Array<() => void> = [];
  private readonly n: number;
  private readonly rest: Float32Array;
  /** where the skinning has the points, now and a frame ago; where they are, their speed */
  private readonly target: Float32Array;
  private readonly was: Float32Array;
  readonly x: Float32Array;
  private readonly speed: Float32Array;
  private readonly force: Float32Array;
  private readonly p: Float32Array;
  private readonly skin: Float32Array;
  private readonly turn: Float32Array;
  private readonly far: Float32Array;
  /** how much closer to a leg a point was made than the gap asks: it may stay so */
  private readonly close: Float32Array;
  private readonly links: Link[];
  private readonly used: number[];
  private readonly mats: THREE.Matrix4[];
  private readonly legs: LegBall[][];
  private readonly balls: Float32Array;
  private readonly ballsWas: Float32Array;
  private readonly ballsNow: Float32Array;
  /** what is under each point near the hips: the trousers' place there, on its bones; the way out; how near it may come */
  private readonly under: Under[];
  private readonly planes: Float32Array;
  private readonly rate: number;
  private settled = false;
  private quiet = 0;
  /** how many points move */
  readonly points: number;
  /** the first point of the held bottom row (all of them move below it without one) */
  private readonly end: number;
  /** what he sits on, set by the page before each step */
  seat: Seat | null = null;
  private readonly back = new THREE.Matrix4();

  constructor(readonly def: ClothDef, meshes: THREE.SkinnedMesh[], trousers: THREE.SkinnedMesh[], private readonly body: THREE.Skeleton, private readonly frame: Frame, detail = 1, private readonly sits = false) {
    const bones = body.bones, arms = bones.map((b) => isArm(b.name));
    const place = (name: string) => {
      const i = bones.findIndex((b) => b.name === rigBone(name));
      return i < 0 ? null : v0.setFromMatrixPosition(m.copy(body.boneInverses[i]!).invert()).sub(frame.eyeMid).divideScalar(frame.unit).clone();
    };
    const hips = place('hips') ?? new THREE.Vector3(0, -700, -130);
    const rests = meshes.map((x) => restOf(x, frame, arms));
    const cage = (this.cage = new Cage(def, Math.max(3, Math.round((def.rows - 1) * detail) + 1), Math.max(def.strips ? 2 : 8, Math.round(def.cols * detail)), hips, rests.flat()));
    this.rate = detail < 1 ? RATE / 2 : RATE;
    const n = (this.n = cage.at.length);
    this.points = n - cage.cols;
    this.end = def.to === undefined ? n : n - cage.cols;
    this.rest = Float32Array.from(cage.at.flatMap((p) => p.clone().multiplyScalar(frame.unit).add(frame.eyeMid).toArray()));
    this.target = this.rest.slice();
    this.was = this.rest.slice();
    this.x = this.rest.slice();
    this.p = this.rest.slice();
    this.speed = new Float32Array(3 * n);
    this.force = new Float32Array(3 * n);
    this.skin = new Float32Array(12 * n);
    this.turn = new Float32Array(9 * n);
    // (free by degrees: a garment has no hinge where the cage begins)
    this.far = Float32Array.from({ length: n }, (_, i) => def.loose * frame.unit * (Math.floor(i / cage.cols) / (cage.rows - 1)) ** 0.8);
    this.links = this.weave();
    this.legs = legBalls(trousers.flatMap((x) => restOf(x, frame, arms)), bones, hips.x, place('shinL')?.y ?? -1114);
    this.under = this.lining(trousers.flatMap((x) => restOf(x, frame, arms)));
    this.planes = new Float32Array(6 * this.under.length);
    this.used = [...new Set([...this.under.flatMap((u) => u.own.map(([b]) => b)), ...cage.own.flat().map(([b]) => b), ...this.legs.flat().map((b) => b.bone)])];
    this.mats = bones.map(() => new THREE.Matrix4());
    this.close = new Float32Array(n);
    this.balls = new Float32Array(4 * this.legs.flat().length);
    this.ballsWas = this.balls.slice();
    this.ballsNow = this.balls.slice();

    this.nodes = Array.from({ length: this.points }, () => new THREE.Bone());
    this.skeleton = new THREE.Skeleton([...bones, ...this.nodes], [...body.boneInverses, ...this.nodes.map(() => new THREE.Matrix4())]);
    meshes.forEach((mesh, k) => this.hang(mesh, rests[k]!));
  }

  /** The mesh's points below the top go with the cage. The top row is skinned as before: there a point keeps its own bones. */
  private hang(mesh: THREE.SkinnedMesh, rest: Rest[]) {
    const g = mesh.geometry, index = g.getAttribute('skinIndex'), weight = g.getAttribute('skinWeight'), held = mesh.skeleton;
    const idx = new Uint16Array(4 * rest.length), wt = new Float32Array(4 * rest.length), first = this.body.bones.length, { cols } = this.cage;
    rest.forEach((p, i) => {
      let w = p.own;
      if (p.at.y < this.def.top && p.at.y > (this.def.to ?? -Infinity) && p.arm < ARM) {
        const { c, right, u, r, v } = this.cage.place(p.at), node = (row: number, col: number) => first + (row - 1) * cols + col;
        const pinned = this.end < this.n && r + 2 === this.cage.rows;
        const low: Array<[number, number]> = pinned ? strongest(new Map(p.own), 2).map(([b, k]) => [b, k * v]) : [[node(r + 1, c), v * (1 - u)], [node(r + 1, right), v * u]];
        w = r ? [[node(r, c), (1 - v) * (1 - u)], [node(r, right), (1 - v) * u], ...low] : [...strongest(new Map(p.own), 2).map(([b, k]): [number, number] => [b, k * (1 - v)]), ...low];
      }
      w.forEach(([b, k], j) => {
        idx[4 * i + j] = b;
        wt[4 * i + j] = k;
      });
    });
    g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(wt, 4));
    mesh.skeleton = this.skeleton;
    this.undo.push(() => {
      g.setAttribute('skinIndex', index);
      g.setAttribute('skinWeight', weight);
      mesh.skeleton = held;
    });
  }

  /** Round the hips he isn't two legs: there each point keeps outside the trousers as they were under it, wherever they go. */
  private lining(points: Rest[]): Under[] {
    const { cage, frame, def } = this, { cols } = cage, reach = 50, near = 30, out: Under[] = [];
    const axes = new Float32Array(9);
    for (let i = cols; i < this.end; i++) {
      const at = cage.at[i]!;
      if (at.y < LEG.from - LEG.every) continue;
      this.axes(this.rest, i, axes, 0);
      const n = new THREE.Vector3().fromArray(axes, 6);
      let best: Rest | null = null, far = -Infinity;
      // (a point just above the belt minds it too: it comes up as the hips tip)
      for (const p of points) {
        v0.subVectors(p.at, at);
        const d = v0.dot(n), away = v0.addScaledVector(n, -d).length();
        // (the belt minds the points above it too, as it comes up when the hips tip; but only where the garment clears it as drawn)
        if (d > (away < near ? 20 : -LEAST) || d < -80 || away > reach) continue;
        if (d > far) [best, far] = [p, d];
      }
      if (best) out.push({ i, own: best.own, at: best.at.clone().multiplyScalar(frame.unit).add(frame.eyeMid), out: n, room: clamp(-far, LEAST, def.gap) * frame.unit });
    }
    return out;
  }

  /** The threads: along, down, across the cells and over two (against bending), in groups that share a stiffness. */
  private weave(): Link[] {
    const { rows, cols, closed, per } = this.cage;
    const link = (dr: number, dc: number, k: number): Link => {
      const pairs: Array<[number, number]> = [];
      for (let r = 0; r + dr < rows; r++)
        for (let c = 0; c < cols; c++) {
          const to = c + dc;
          if (!closed && (to < 0 || to >= cols || Math.floor(to / per) !== Math.floor(c / per))) continue;
          // (the top row is held: no thread along it)
          if (r + dr > 0 && (r * cols < this.end || (r + dr) * cols < this.end)) pairs.push([r * cols + c, (r + dr) * cols + ((to + cols) % cols)]);
        }
      return { a: Uint16Array.from(pairs, (q) => q[0]), b: Uint16Array.from(pairs, (q) => q[1]), rest: Float32Array.from(pairs, ([a, b]) => Math.hypot(this.rest[3 * a]! - this.rest[3 * b]!, this.rest[3 * a + 1]! - this.rest[3 * b + 1]!, this.rest[3 * a + 2]! - this.rest[3 * b + 2]!)), k };
    };
    return [link(2, 0, BEND), link(0, 2, BEND), link(1, 1, SHEAR), link(1, -1, SHEAR), link(0, 1, 1), link(1, 0, 1)];
  }

  /** Where the skinning has the points and his legs now. */
  private follow() {
    const { cage, target, skin, balls, frame } = this;
    for (const b of this.used) this.mats[b]!.multiplyMatrices(this.body.bones[b]!.matrixWorld, this.body.boneInverses[b]!);
    for (let i = 0; i < this.n; i++) {
      const s = 12 * i;
      skin.fill(0, s, s + 12);
      for (const [b, w] of cage.own[i]!) {
        const e = this.mats[b]!.elements;
        for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) skin[s + 3 * c + r]! += w * e[4 * c + r]!;
      }
      const X = this.rest[3 * i]!, Y = this.rest[3 * i + 1]!, Z = this.rest[3 * i + 2]!;
      for (let r = 0; r < 3; r++) target[3 * i + r] = skin[s + r]! * X + skin[s + 3 + r]! * Y + skin[s + 6 + r]! * Z + skin[s + 9 + r]!;
    }
    for (let i = cage.cols; i < this.n; i++) this.axes(target, i, this.turn, 9 * i);
    this.under.forEach((u, j) => {
      sum.set(0, 0, 0);
      dir.set(0, 0, 0);
      for (const [b, w] of u.own) {
        sum.addScaledVector(v0.copy(u.at).applyMatrix4(this.mats[b]!), w);
        dir.addScaledVector(v0.copy(u.out).transformDirection(this.mats[b]!), w);
      }
      dir.normalize().toArray(this.planes, 6 * j);
      sum.toArray(this.planes, 6 * j + 3);
    });
    let k = 0;
    for (const leg of this.legs)
      for (const b of leg) {
        v0.copy(b.at).multiplyScalar(frame.unit).add(frame.eyeMid).applyMatrix4(this.mats[b.bone]!).toArray(balls, k);
        balls[k + 3] = (b.r + this.def.gap) * frame.unit;
        k += 4;
      }
  }

  /** the cage's own axes at each point (along, down, out) for the places `at`, into `out` (columns) */
  private axes(at: Float32Array, i: number, out: Float32Array, o: number) {
    const { rows, cols, closed, per } = this.cage;
    const r = Math.floor(i / cols), c = i % cols, first = c - (c % per);
    const l = closed ? (c + cols - 1) % cols : Math.max(c - 1, first), ri = closed ? (c + 1) % cols : Math.min(c + 1, first + per - 1);
    const A = 3 * (r * cols + l), B = 3 * (r * cols + ri), C = 3 * (Math.max(r - 1, 0) * cols + c), D = 3 * (Math.min(r + 1, rows - 1) * cols + c);
    let dx = at[D]! - at[C]!, dy = at[D + 1]! - at[C + 1]!, dz = at[D + 2]! - at[C + 2]!;
    let s = 1 / (Math.hypot(dx, dy, dz) || 1);
    dx *= s; dy *= s; dz *= s;
    let ax = at[B]! - at[A]!, ay = at[B + 1]! - at[A + 1]!, az = at[B + 2]! - at[A + 2]!;
    const k = ax * dx + ay * dy + az * dz;
    ax -= k * dx; ay -= k * dy; az -= k * dz;
    s = 1 / (Math.hypot(ax, ay, az) || 1);
    ax *= s; ay *= s; az *= s;
    out[o] = ax; out[o + 1] = ay; out[o + 2] = az;
    out[o + 3] = dx; out[o + 4] = dy; out[o + 5] = dz;
    // down x along points out of him: along runs to his left in front
    out[o + 6] = dy * az - dz * ay; out[o + 7] = dz * ax - dx * az; out[o + 8] = dx * ay - dy * ax;
  }

  /** Moves the cloth by `dt` seconds, after the bones are posed. `wind` null: still air. */
  step(dt: number, wind: ClothWind | null = null) {
    this.was.set(this.target);
    this.ballsWas.set(this.balls);
    this.follow();
    this.pulls(wind);
    // (a cut, not a movement: another pose, the view turned at once)
    if (!this.settled || this.jumped()) this.settle();
    else {
      let moved = 0;
      for (let i = 0; i < 3 * this.n; i++) {
        const d = this.target[i]! - this.was[i]!;
        moved = Math.max(moved, Math.abs(d));
        this.x[i]! += CARRY * d;
      }
      for (let i = 0; i < this.balls.length; i++) moved = Math.max(moved, Math.abs(this.balls[i]! - this.ballsWas[i]!));
      if (moved > 2e-5 || wind) this.quiet = 0;
      if (this.quiet < SLEEP) {
        const steps = clamp(Math.round(dt * this.rate), 1, MOST);
        let fast = 0;
        for (let s = 1; s <= steps; s++) fast = this.substep(dt / steps, s / steps);
        this.quiet = fast < 2e-3 ? this.quiet + 1 : 0;
      }
    }
    this.show();
  }

  private jumped() {
    const { target, was } = this;
    for (let i = 0; i < 3 * this.cage.cols; i++) if (Math.abs(target[i]! - was[i]!) > JUMP) return true;
    return false;
  }

  /** Put on: he goes from standing at rest to how he is now, and the cloth is pushed there by his legs, not found on the wrong side of them. */
  private settle() {
    this.settled = true;
    this.speed.fill(0);
    // seated, the skinning has the hem over his lap already: it starts there and falls from it
    if (this.sits) {
      for (const a of [this.was, this.x, this.p]) a.set(this.target);
      this.ballsWas.set(this.balls);
      this.ballsNow.set(this.balls);
      this.close.fill(0);
      for (let i = this.cage.cols; i < this.end; i++) this.close[i] = this.offLegs(3 * i);
      this.p.set(this.target);
      for (let s = 1; s <= SETTLE; s++) {
        this.substep(1 / this.rate, 1);
        for (let i = 0; i < this.speed.length; i++) this.speed[i]! *= 0.95;
      }
      return;
    }
    this.was.set(this.rest);
    this.x.set(this.rest);
    let k = 0;
    for (const b of this.legs.flat()) {
      v0.copy(b.at).multiplyScalar(this.frame.unit).add(this.frame.eyeMid).toArray(this.ballsWas, k);
      this.ballsWas[k + 3] = this.balls[k + 3]!;
      k += 4;
    }
    this.close.fill(0);
    this.ballsNow.set(this.ballsWas);
    for (let i = this.cage.cols; i < this.end; i++) {
      v0.fromArray(this.rest, 3 * i).toArray(this.p, 3 * i);
      this.close[i] = this.offLegs(3 * i);
    }
    // his turn and place in one go, the legs' own movement by degrees: both start from the hips as they are now
    const hips = this.cage.own[0]!.reduce((a, b) => (b[1] > a[1] ? b : a))[0], move = this.mats[hips]!;
    for (const a of [this.was, this.x]) for (let i = 0; i < 3 * this.n; i += 3) v0.fromArray(a, i).applyMatrix4(move).toArray(a, i);
    for (let i = 0; i < k; i += 4) v0.fromArray(this.ballsWas, i).applyMatrix4(move).toArray(this.ballsWas, i);
    for (let s = 1; s <= SETTLE; s++) {
      this.substep(1 / this.rate, Math.min((2 * s) / SETTLE, 1));
      for (let i = 0; i < this.speed.length; i++) this.speed[i]! *= 0.95;
    }
  }

  /** What pulls at each point this frame: gravity and wind, m/s². */
  private pulls(wind: ClothWind | null) {
    const { force, skin, x, turn, def } = this, { cols } = this.cage, G = 9.81;
    for (let i = cols; i < this.n; i++) {
      const o = 3 * i, s = 12 * i;
      // as made it hangs at rest already: gravity only counts as far as he has tipped it (its down turned with him, less down)
      force[o] = G * skin[s + 3]!;
      force[o + 1] = G * (skin[s + 4]! - 1);
      force[o + 2] = G * skin[s + 5]!;
      if (!wind) continue;
      const nx = turn[9 * i + 6]!, ny = turn[9 * i + 7]!, nz = turn[9 * i + 8]!, { dir } = wind;
      const [g, flutter] = windField({ x: x[o]!, y: x[o + 1]!, z: x[o + 2]! }, dir, (i % cols) / cols, wind.t, wind.gust);
      const push = WIND * def.wind * wind.strength * g, lift = push * (dir.x * nx + dir.y * ny + dir.z * nz + 0.35 * flutter);
      force[o]! += lift * nx + 0.25 * push * dir.x;
      force[o + 1]! += lift * ny + 0.25 * push * dir.y;
      force[o + 2]! += lift * nz + 0.25 * push * dir.z;
    }
  }

  /** One step of `h` seconds, with him `k` of the way from the last frame to this. Returns the fastest point's speed. */
  private substep(h: number, k: number): number {
    const { p, x, speed, force, target, was, turn, far, def, frame } = this, { cols } = this.cage, n = this.n;
    const slow = Math.exp(-def.damp * h), pull = (def.stiff * h * h) / (1 + def.stiff * h * h);
    const back = def.in * frame.unit;
    const end = this.end, seat = this.seat;
    if (seat) this.back.copy(seat.into).invert();
    for (let i = 0; i < 3 * n; i++) if (i < 3 * cols || i >= 3 * end) p[i] = was[i]! + (target[i]! - was[i]!) * k;
    for (let i = cols; i < end; i++) {
      const o = 3 * i;
      const vx = (speed[o]! + force[o]! * h) * slow, vy = (speed[o + 1]! + force[o + 1]! * h) * slow, vz = (speed[o + 2]! + force[o + 2]! * h) * slow;
      const qx = x[o]! + vx * h, qy = x[o + 1]! + vy * h, qz = x[o + 2]! + vz * h;
      p[o] = qx + (was[o]! + (target[o]! - was[o]!) * k - qx) * pull;
      p[o + 1] = qy + (was[o + 1]! + (target[o + 1]! - was[o + 1]!) * k - qy) * pull;
      p[o + 2] = qz + (was[o + 2]! + (target[o + 2]! - was[o + 2]!) * k - qz) * pull;
    }
    for (const { a, b, rest, k: stiff } of this.links)
      for (let j = 0; j < a.length; j++) {
        const A = 3 * a[j]!, B = 3 * b[j]!, heldA = A < 3 * cols || A >= 3 * end, heldB = B < 3 * cols || B >= 3 * end;
        const dx = p[B]! - p[A]!, dy = p[B + 1]! - p[A + 1]!, dz = p[B + 2]! - p[A + 2]!, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < 1e-9) continue;
        const e = (stiff * (d - rest[j]!)) / d, eb = heldB ? 0 : heldA ? e : 0.5 * e, ea = heldA ? 0 : heldB ? e : 0.5 * e;
        p[A]! += ea * dx; p[A + 1]! += ea * dy; p[A + 2]! += ea * dz;
        p[B]! -= eb * dx; p[B + 1]! -= eb * dy; p[B + 2]! -= eb * dz;
      }
    const { balls, ballsWas, ballsNow, planes } = this;
    for (let i = 0; i < balls.length; i++) ballsNow[i] = ballsWas[i]! + (balls[i]! - ballsWas[i]!) * k;
    let fast = 0, next = 0;
    for (let i = cols; i < end; i++) {
      const o = 3 * i;
      // no further than it may, nor deeper into him than the skinning (which is clear of the trunk) has it
      const tx = was[o]! + (target[o]! - was[o]!) * k, ty = was[o + 1]! + (target[o + 1]! - was[o + 1]!) * k, tz = was[o + 2]! + (target[o + 2]! - was[o + 2]!) * k;
      let dx = p[o]! - tx, dy = p[o + 1]! - ty, dz = p[o + 2]! - tz;
      const nx = turn[9 * i + 6]!, ny = turn[9 * i + 7]!, nz = turn[9 * i + 8]!, deep = -back - (dx * nx + dy * ny + dz * nz);
      if (deep > 0) dx += deep * nx, dy += deep * ny, dz += deep * nz;
      const long = Math.sqrt(dx * dx + dy * dy + dz * dz), max = far[i]!;
      if (long > max) dx *= max / long, dy *= max / long, dz *= max / long;
      p[o] = tx + dx; p[o + 1] = ty + dy; p[o + 2] = tz + dz;
      if (this.under[next]?.i === i) {
        const j = 6 * next, px = planes[j]!, py = planes[j + 1]!, pz = planes[j + 2]!;
        const into = this.under[next++]!.room - ((p[o]! - planes[j + 3]!) * px + (p[o + 1]! - planes[j + 4]!) * py + (p[o + 2]! - planes[j + 5]!) * pz);
        if (into > 0) p[o]! += into * px, p[o + 1]! += into * py, p[o + 2]! += into * pz;
      }
      let touching = this.offLegs(o);
      if (seat) touching = Math.max(touching, this.offSeat(o, seat));
      for (let q = 0; q < 3; q++) {
        const s = ((p[o + q]! - x[o + q]!) / h) * (touching > 0 ? 1 - GRIP : 1);
        speed[o + q] = s;
        fast = Math.max(fast, Math.abs(s));
        x[o + q] = p[o + q]!;
      }
    }
    for (let i = 0; i < 3 * n; i++) if (i < 3 * cols || i >= 3 * end) x[i] = p[i]!;
    return fast;
  }

  /** Lays the point at `o` on top of the seat if it is in it; returns how deep it was. */
  private offSeat(o: number, { into, half: [w, d], round }: Seat): number {
    const q = v0.fromArray(this.p, o).applyMatrix4(into), top = SEAT_GAP * this.frame.unit;
    const on = round ? Math.hypot(q.x / w, q.z / d) < 1 : Math.abs(q.x) < w && Math.abs(q.z) < d;
    const deep = top - q.y;
    if (!on || deep <= 0 || deep > SEAT_DEEP) return 0;
    q.y = top;
    q.applyMatrix4(this.back).toArray(this.p, o);
    return deep;
  }

  /** Pushes the point at `o` out of his legs; returns how deep it was. */
  private offLegs(o: number): number {
    const { p, ballsNow: balls } = this, less = this.close[o / 3]!;
    let deepest = 0, j = 0;
    for (const leg of this.legs) {
      for (let q = 0; q < leg.length - 1; q++, j += 4) {
        const ax = balls[j]!, ay = balls[j + 1]!, az = balls[j + 2]!, ux = balls[j + 4]! - ax, uy = balls[j + 5]! - ay, uz = balls[j + 6]! - az;
        const wx = p[o]! - ax, wy = p[o + 1]! - ay, wz = p[o + 2]! - az;
        const t = clamp((wx * ux + wy * uy + wz * uz) / (ux * ux + uy * uy + uz * uz || 1), 0, 1);
        const dx = wx - t * ux, dy = wy - t * uy, dz = wz - t * uz, r = balls[j + 3]! + (balls[j + 7]! - balls[j + 3]!) * t - less, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r * r || d2 < 1e-12) continue;
        const d = Math.sqrt(d2), e = r / d - 1;
        deepest = Math.max(deepest, r - d);
        p[o]! += e * dx; p[o + 1]! += e * dy; p[o + 2]! += e * dz;
      }
      j += 4;
    }
    return deepest;
  }

  /** The points as bones: each as the skinning has it, turned as the cage is turned there, and moved to where the point is. */
  private show() {
    const { x, target, skin, turn } = this, { cols } = this.cage;
    for (let i = cols; i < this.n; i++) {
      const o = 3 * i, s = 12 * i, a = 9 * i, e = this.nodes[i - cols]!.matrixWorld.elements;
      this.axes(x, i, now, 0);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) rot[3 * c + r] = now[r]! * turn[a + c]! + now[3 + r]! * turn[a + 3 + c]! + now[6 + r]! * turn[a + 6 + c]!;
      for (let c = 0; c < 4; c++) {
        const w = c === 3 ? 1 : 0, sx = skin[s + 3 * c]! - w * target[o]!, sy = skin[s + 3 * c + 1]! - w * target[o + 1]!, sz = skin[s + 3 * c + 2]! - w * target[o + 2]!;
        for (let r = 0; r < 3; r++) e[4 * c + r] = rot[r]! * sx + rot[3 + r]! * sy + rot[6 + r]! * sz + w * x[o + r]!;
      }
    }
  }

  /** Back to skinning alone. */
  takeOff() {
    for (const f of this.undo.splice(0)) f();
    this.skeleton.dispose();
  }
}
const now = new Float32Array(9), rot = new Float32Array(9);

/** share of a cage's points each way on each quality tier; none on the lowest, where garments are only skinned */
export const DETAIL = { high: 1, mid: 0.75, low: 0 } as const;

const meshesOf = (root: THREE.Object3D) => {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((o) => void ((o as THREE.SkinnedMesh).isSkinnedMesh && out.push(o as THREE.SkinnedMesh)));
  return out;
};

function hangsBelow(mesh: THREE.SkinnedMesh, top: number, { eyeMid, unit }: Frame) {
  const p = mesh.geometry.getAttribute('position');
  for (let i = 0; i < p.count; i++) if ((v0.fromBufferAttribute(p, i).applyMatrix4(mesh.bindMatrix).y - eyeMid.y) / unit < top) return true;
  return false;
}

/** Cloth for each of `worn` that has an entry in the table; the other pieces on his legs are what it lies against. */
export function hangCloth(worn: Array<{ name: string; root: THREE.Object3D; lower: boolean }>, body: THREE.Skeleton, frame: Frame, tier: keyof typeof DETAIL, sits = false): Cloth[] {
  if (!DETAIL[tier]) return [];
  const trousers = worn.filter((w) => w.lower && !CLOTH[w.name]).flatMap((w) => meshesOf(w.root));
  return worn.flatMap((w) => {
    // (a collar's meshes are src/collar.ts's)
    const def = Object.hasOwn(CLOTH, w.name) ? CLOTH[w.name]! : null, meshes = meshesOf(w.root).filter((x) => !x.geometry.getAttribute('_flap'));
    // (another body's garment may end above where the cloth would begin)
    return def && meshes.some((x) => hangsBelow(x, def.top, frame)) ? [new Cloth(def, meshes, trousers, body, frame, DETAIL[tier], sits)] : [];
  });
}
