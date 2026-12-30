// What the server is told about the covering: where the patches are and roughly why, nothing about who or what is under them.
import { MAX_COVERS, type Cover } from '../../shared/protocol';
import type { Area } from './find';

const KIND: Record<Area['by'], Cover['kind']> = { face: 'face', recent: 'face', person: 'maybe', faint: 'maybe', shade: 'maybe', tap: 'tap' };
/** in hundredths, outwards; the tiny slack is for sums like 0.2 + 0.4 */
const down = (v: number) => Math.max(0, Math.floor(v * 100 + 1e-6));
const up = (v: number) => Math.min(100, Math.ceil(v * 100 - 1e-6));
const inside = (a: Cover, b: Cover) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

/** Found faces first, then the largest; without what lies inside another area of the same kind, and at most MAX_COVERS. */
export function coversOf(areas: readonly Area[]): Cover[] {
  const all = areas
    .map((a): Cover => {
      const [x, y] = [down(a.x), down(a.y)];
      return { kind: KIND[a.by], x: x / 100, y: y / 100, w: (up(a.x + a.w) - x) / 100, h: (up(a.y + a.h) - y) / 100 };
    })
    .filter((c) => c.w > 0 && c.h > 0)
    .sort((a, b) => Number(b.kind === 'face') - Number(a.kind === 'face') || b.w * b.h - a.w * a.h);
  const out: Cover[] = [];
  for (const c of all) if (!out.some((o) => o.kind === c.kind && inside(c, o))) out.push(c);
  return out.slice(0, MAX_COVERS);
}
