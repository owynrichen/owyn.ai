import { expect, it } from 'vitest';
import { ellipsoid, grid } from '../wardrobe/geo.ts';
import { deepest, fine, jump, part, Skin } from './clash.ts';

const ball = ellipsoid([0, 0, 0], [50, 50, 50], 24);

it('measures how far a point is out of a surface, or in it', () => {
  const skin = new Skin(ball);
  expect(skin.height([0, 70, 0])).toBeCloseTo(20, 0);
  expect(skin.height([0, 40, 0])).toBeCloseTo(-10, 0);
  expect(skin.height([0, 400, 0])).toBeNull();
  expect(deepest([[0, 70, 0], [0, 40, 0], [0, 0, 35]], skin)).toBeCloseTo(15, 0);
  expect(deepest([[0, 90, 0]], skin)).toBe(0);
});

it('takes part of a mesh', () => {
  const top = part(ball, (i) => ball.P[i]![1] > 0);
  expect(top.F.length).toBeGreaterThan(0);
  expect(new Skin(top).height([0, -60, 0], 40)).toBeNull();
});

it('divides large faces until the middle of a table is found too', () => {
  const table = grid([[[0, 0, 0], [300, 0, 0]], [[0, 0, 200], [300, 0, 200]]]);
  expect(new Skin(table).height([150, 10, 100])).toBeNull();
  const cut = fine(table);
  expect(Math.abs(new Skin(cut).height([150, 10, 100])!)).toBeCloseTo(10);
  for (const t of cut.F) for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) expect(Math.hypot(...cut.P[t[a]]!.map((v, k) => v - cut.P[t[b]]![k]!))).toBeLessThanOrEqual(15);
});

it('finds the frame an arm jumps in', () => {
  expect(jump([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]])).toBe(0);
  expect(jump([[0, 0, 0], [1, 0, 0], [22, 0, 0], [23, 0, 0]])).toBe(20);
  expect(jump([])).toBe(0);
});
