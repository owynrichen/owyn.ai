import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { HeadPulls, NO_PULL, parsePulls, PullStore, PULLS_KEY, type Pulls } from '../facepulls';

/** A curved face: a grid of skin with a mouth slit at y = -65 (two rows on the same spot), eyes and hair, in metres. */
function model() {
  const pos: number[] = [], idx: number[] = [];
  const rows = [30, 20, 10, 0, -10, -20, -30, -40, -50, -57, -62, -65, -65, -68, -73, -80, -90, -100];
  const cols = Array.from({ length: 33 }, (_, i) => (i - 16) * 4);
  for (const y of rows) for (const x of cols) pos.push(x / 1000, y / 1000, (20 - x * x / 120) / 1000);
  rows.slice(1).forEach((y, r) => {
    if (y === rows[r]) return;
    for (let c = 0; c < cols.length - 1; c++) {
      const a = r * cols.length + c, b = a + cols.length;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  });
  const lower = (i: number) => Math.floor(i / cols.length) >= 12;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.morphTargetsRelative = true;
  const key = (f: (x: number, y: number, i: number) => [number, number, number]) =>
    new THREE.Float32BufferAttribute(Array.from({ length: pos.length / 3 }, (_, i) => f(pos[3 * i]! * 1000, pos[3 * i + 1]! * 1000, i).map((v) => v / 1000)).flat(), 3);
  const bell = (x: number, y: number, cx: number, cy: number) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 200);
  const keys = {
    mouthSmileLeft: key((x, y) => [2 * bell(x, y, 24, -65), 10 * bell(x, y, 24, -65), 0]),
    mouthSmileRight: key((x, y) => [-2 * bell(x, y, -24, -65), 10 * bell(x, y, -24, -65), 0]),
    mouthPressLeft: key((x, y, i) => [0, (lower(i) ? 3 : 1) * bell(x, y, 16, -65), 0]),
    jawOpen: key((x, _y, i) => [0, lower(i) ? -20 * Math.exp(-((x / 40) ** 4)) : 0, 0]),
    lipSeal: key((x, y, i) => [0, lower(i) ? 8 * Math.exp(-((x / 40) ** 4)) * Math.max(0, 1 - (-65 - y) / 20) : 0, 0]),
  };
  g.morphAttributes.position = Object.values(keys);
  const head = new THREE.Mesh(g);
  head.name = 'head';
  head.morphTargetDictionary = Object.fromEntries(Object.keys(keys).map((k, i) => [k, i]));
  const root = new THREE.Group();
  root.add(head);
  for (const [name, x] of [['eye-L', 30], ['eye-R', -30]] as const) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8));
    eye.name = name;
    eye.position.x = x / 1000;
    root.add(eye);
  }
  const hair = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0.024, -0.065, 0.016], 3)));
  hair.name = 'facial-hair';
  hair.geometry.morphAttributes.position = [new THREE.Float32BufferAttribute([0.002, 0.01, 0], 3)];
  hair.morphTargetDictionary = { mouthSmileLeft: 0 };
  root.add(hair);
  return { root, head, hair, n: cols.length, row: (r: number, c: number) => r * cols.length + c };
}
const made = () => {
  const m = model();
  return { ...m, pulls: HeadPulls.of(m.root)! };
};
const both = (e: Pulls[string]): Pulls => ({ mouthSmileLeft: e, mouthSmileRight: e });

describe('face pulls', () => {
  it('reads a key as a point, a direction and a length', () => {
    const h = made().pulls.handle('mouthSmileLeft')!;
    expect(h.at[0]).toBeCloseTo(24, 0);
    expect(h.at[1]).toBeCloseTo(-65, 0);
    expect(h.mm).toBeCloseTo(Math.hypot(2, 10), 0);
    expect(h.sigma).toBeGreaterThan(5);
    expect(h.angle).toBeGreaterThan(70);
  });

  it('leaves the head alone at the defaults, and gives it back after a reset', () => {
    const { pulls, head } = made();
    const was = [...head.geometry.morphAttributes.position!];
    pulls.set(both({ ...NO_PULL }));
    expect(head.geometry.morphAttributes.position).toEqual(was);
    pulls.set({ ...both({ turn: -20 }), jawOpen: { strength: 1.5 } });
    expect(head.geometry.morphAttributes.position![0]).not.toBe(was[0]);
    pulls.set({});
    head.geometry.morphAttributes.position!.forEach((a, i) => expect(a).toBe(was[i]));
  });

  it('turns outward on both sides, keeping the length', () => {
    const { pulls } = made();
    const was = pulls.handle('mouthSmileLeft')!;
    pulls.set(both({ turn: -30 }));
    for (const k of ['mouthSmileLeft', 'mouthSmileRight']) {
      const h = pulls.now(k)!;
      expect(h.angle).toBeCloseTo(was.angle - 30, 0);
      expect(h.mm).toBeCloseTo(was.mm, 1);
      expect(Math.sign(h.way[0])).toBe(k.endsWith('Left') ? 1 : -1);
    }
  });

  it('moves the pull point, and scales strength and width', () => {
    const { pulls } = made();
    const peak = () => {
      const d = pulls.delta('mouthSmileLeft', true)!;
      let best = 0;
      for (let i = 0; i < d.length; i += 3) if (Math.hypot(d[i]!, d[i + 1]!, d[i + 2]!) > Math.hypot(d[best]!, d[best + 1]!, d[best + 2]!)) best = i;
      return [pulls.face.p[best]!, pulls.face.p[best + 1]!];
    };
    const was = pulls.handle('mouthSmileLeft')!;
    pulls.set({ mouthSmileLeft: { out: 6, up: 7 } });
    expect(peak()[0]).toBeGreaterThan(26);
    expect(peak()[1]).toBeGreaterThan(-63);
    pulls.set({ mouthSmileLeft: { strength: 0.5, reach: 1.5 } });
    expect(pulls.now('mouthSmileLeft')!.mm).toBeCloseTo(was.mm / 2, 1);
    expect(pulls.now('mouthSmileLeft')!.sigma).toBeGreaterThan(was.sigma);
  });

  it('takes the hair along', () => {
    const { pulls, hair } = made();
    pulls.set({ mouthSmileLeft: { turn: -45 } });
    const a = hair.geometry.morphAttributes.position![0]!;
    expect(a.getX(0)).toBeGreaterThan(0.005);
    expect(a.getY(0)).toBeLessThan(0.009);
  });

  it('keeps the gap between the lips, whatever is done to a key that does not part them', () => {
    const { pulls, head, row } = made();
    const gap = (key: string, c: number) => {
      const a = head.geometry.morphAttributes.position![head.morphTargetDictionary![key]!]!;
      return (a.getY(row(11, c)) - a.getY(row(12, c))) * 1000;
    };
    // the two rows are on the same spot here, so the weld joins them: tell them apart
    const p = head.geometry.getAttribute('position');
    for (let c = 0; c < 33; c++) p.setY(row(12, c), -0.0655);
    const fresh = HeadPulls.of(head.parent!)!;
    expect(fresh.face.pairs.length).toBeGreaterThan(10);
    const was = [16, 18, 20, 22].map((c) => gap('mouthPressLeft', c));
    fresh.set({ mouthPressLeft: { strength: 2, turn: 40, up: 5 } });
    [16, 18, 20, 22].forEach((c, i) => expect(Math.abs(gap('mouthPressLeft', c) - was[i]!)).toBeLessThan(0.3));
    expect(pulls).toBeTruthy();
  });

  it('still seals the lips over a changed jaw', () => {
    const { head, row } = made();
    const p = head.geometry.getAttribute('position');
    for (let c = 0; c < 33; c++) p.setY(row(12, c), -0.0655);
    const pulls = HeadPulls.of(head.parent!)!;
    pulls.set({ jawOpen: { strength: 1.6 } });
    const at = (key: string, i: number) => head.geometry.morphAttributes.position![head.morphTargetDictionary![key]!]!.getY(i) * 1000;
    expect(at('jawOpen', row(12, 16))).toBeCloseTo(-32, 0);
    for (const c of [12, 16, 20]) expect(0.4 * at('jawOpen', row(12, c)) + at('lipSeal', row(12, c))).toBeCloseTo(0, 1);
  });

  it('does a mesh that shares the head\'s morph targets once (the beard\'s shells)', () => {
    const { root, head } = model();
    const plain = HeadPulls.of(root)!;
    plain.set(both({ strength: 1.5 }));
    const want = plain.now('mouthSmileLeft')!.mm;
    const again = model();
    const shell = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', again.head.geometry.getAttribute('position')));
    shell.geometry.morphAttributes = again.head.geometry.morphAttributes;
    shell.morphTargetDictionary = again.head.morphTargetDictionary;
    again.head.add(shell);
    const pulls = HeadPulls.of(again.root)!;
    pulls.set(both({ strength: 1.5 }));
    expect(pulls.now('mouthSmileLeft')!.mm).toBeCloseTo(want, 3);
    expect(head).toBeTruthy();
  });
});

describe('saved pulls', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  it('are kept per head, without defaults, and gone after a reset', () => {
    const s = memory();
    const a = new PullStore(s);
    a.edit('b7', 'mouthSmileLeft', { turn: -18.004, strength: 1, up: 99 });
    expect(new PullStore(s).get('b7')).toEqual({ mouthSmileLeft: { turn: -18, up: 20 } });
    expect(new PullStore(s).get('b9')).toEqual({});
    a.edit('b7', 'mouthSmileLeft', NO_PULL);
    expect(s.getItem(PULLS_KEY)).toBeNull();
  });
  it('round-trip through Copy and Import; a bad paste changes nothing', () => {
    const a = new PullStore(memory()), b = new PullStore(memory());
    a.edit('b7', 'browInnerUp', { reach: 1.4 });
    expect(b.import('b9', a.export('b7'))).toBe('b7');
    expect(b.get('b9')).toEqual(a.get('b7'));
    for (const bad of ['{', '{"v":2,"pulls":{}}', '{"v":1,"pulls":{"nose":{}}}', '{"v":1,"pulls":{"jawOpen":{"strength":9}}}', '{"v":1,"pulls":{"jawOpen":{"size":1}}}']) expect(() => b.import('b9', bad)).toThrow();
    expect(b.get('b9')).toEqual({ browInnerUp: { reach: 1.4 } });
  });
  it('refuses prototype names', () => {
    expect(() => parsePulls(JSON.parse('{"__proto__":{"turn":1}}'))).toThrow();
  });
});
