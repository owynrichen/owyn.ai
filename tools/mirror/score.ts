// The three-way score of mirror mode (docs/art/mirror-capture.md): for each held expression, what the tracker read, what the
// mapping sent to his face, and how far his face then moved, each against the person's own. Pure.
import { LIMITS, otherSide } from '../../src/camera/mirror.ts';
import { SCRIPT, type Item, type Segment, type Take } from './script.ts';

export type Shapes = Record<string, number>;
export type Row = { t: number; m?: Shapes; bs: Shapes };

export const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : NaN;
};
const inside = (rows: Row[], [a, b]: [number, number]) => rows.filter((r) => r.t >= a && r.t <= b);
/** the median of each value over a stretch; a weight that isn't there is 0 (the page drops those) */
export function typical(rows: Row[], what: 'm' | 'bs'): Shapes {
  const seen = rows.flatMap((r) => (r[what] ? [r[what]!] : []));
  return Object.fromEntries([...new Set(seen.flatMap((s) => Object.keys(s)))].map((k) => [k, median(seen.map((s) => s[k] ?? 0))]));
}

/** a hold as movement from the neutral stretches nearest to it (before and after), so that slow drift doesn't count */
export function movement(rows: Row[], hold: [number, number], neutral: Take['neutral'], what: 'm' | 'bs', delay = 0): Shapes | null {
  // what follows a moment later is read a moment later, and not past the end of what it follows
  const shift = ([a, b]: [number, number]): [number, number] => (delay ? [Math.min(a + delay, b), b + delay / 3] : [a, b]);
  const on = typical(inside(rows, shift(hold)), what);
  const before = neutral.filter((n) => n[1] <= hold[0]).at(-1);
  const after = neutral.find((n) => n[0] >= hold[1]);
  const rest = [before, after].flatMap((n) => (n ? inside(rows, shift(n)) : []));
  const off = typical(rest, what);
  if (!rest.length || !inside(rows, shift(hold)).length) return null;
  return Object.fromEntries([...new Set([...Object.keys(on), ...Object.keys(off)])].map((k) => [k, (on[k] ?? 0) - (off[k] ?? 0)]));
}

const SIDEWAYS = /^(chinSide|mouthSide)$/;
/** what a mirror shows: the person's left is his right */
export const mirrored = (m: Shapes): Shapes =>
  Object.fromEntries(Object.entries(m).map(([k, v]) => (SIDEWAYS.test(k) ? [k, -v] : [/[a-z]L$/.test(k) ? `${k.slice(0, -1)}R` : /[a-z]R$/.test(k) ? `${k.slice(0, -1)}L` : k, v])));

/** how much of `his` is in `ours`: 1 = all of it, 0 = nothing, below 0 = the opposite */
export function copied(his: Shapes, ours: Shapes, keys: string[]): number {
  let ab = 0, aa = 0;
  for (const k of keys) { ab += (his[k] ?? 0) * (ours[k] ?? 0); aa += (his[k] ?? 0) ** 2; }
  return aa ? ab / aa : NaN;
}
/** whether it is the same movement, whatever its size: 1 = the same, 0 = unrelated */
export function alike(his: Shapes, ours: Shapes, keys: string[]): number {
  const n = (s: Shapes) => Math.hypot(...keys.map((k) => s[k] ?? 0));
  return (copied(his, ours, keys) * n(his)) / n(ours);
}
/** left minus right over both, in what an expression moves: 1 = left only, -1 = right only, 0 = even */
export function oneSided(m: Shapes, moves: string[]): number | null {
  const bases = [...new Set(moves.filter((k) => /[a-z][LR]$/.test(k)).map((k) => k.slice(0, -1)))];
  if (!bases.length) return null;
  const size = (s: 'L' | 'R') => Math.hypot(...bases.map((b) => m[b + s] ?? 0));
  return size('L') + size('R') ? (size('L') - size('R')) / (size('L') + size('R')) : 0;
}

/** how far his face runs behind: a few readings a second, then eased */
const LATE_S = 0.3;
/** below this a movement is lost in the measurement (mm) */
export const NOISE_MM = 1;

export type Score = {
  id: string; label: string; side?: 'L' | 'R'; quick?: boolean;
  /** mean over the item's ARKit keys: the reference, what the page's tracker read, what was sent; and the ceiling on that */
  reference: number | null; tracker: number | null; sent: number | null; cap: number | null;
  /** size of his movement (mm, over the measures of the item) and how much of it our face made, and how alike */
  mm: number; copied: number | null; alike: number | null; sides: { his: number | null; ours: number | null };
  /** where it is lost first */
  lost: 'tracker' | 'mapping' | 'face' | 'nothing' | 'no movement';
};

/**
 * `person`: the take as filmed (measure.py); `ours`: our face in the recording, on the take's clock; `read` and `sent`: the page's
 * readings and the weights it drove the face with; `arkit`: Live Link Face's values. Without them the reference is MediaPipe on
 * the full-size take, which misses what MediaPipe always misses. Our side is turned back into the person's left and right first.
 */
export function score(take: Take, { person, ours, read, sent, arkit }: { person: Row[]; ours: Row[]; read: Row[]; sent: Row[]; arkit?: Row[] | null }): Score[] {
  const r2 = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? null : +x.toFixed(2));
  return take.segments.flatMap((s: Segment): Score[] => {
    const item = SCRIPT.find((i) => i.id === s.id) as Item;
    const his = movement(person, s.hold, take.neutral, 'm');
    const mine = movement(ours, s.hold, take.neutral, 'm', LATE_S);
    if (!his || !mine) return [];
    const back = mirrored(mine);
    const mean = (m: Shapes | null, keys: string[]) => (m && keys.length ? keys.reduce((a, k) => a + (m[k] ?? 0), 0) / keys.length : null);
    const reference = mean(movement(arkit ?? person, s.hold, take.neutral, 'bs'), item.keys);
    const tracker = mean(movement(read, s.hold, take.neutral, 'bs', LATE_S), item.keys);
    const sentTo = mean(movement(sent, s.hold, take.neutral, 'bs', LATE_S), item.keys.map(otherSide));
    const cap = item.keys.length ? item.keys.reduce((a, k) => a + (LIMITS[k]?.max ?? 0), 0) / item.keys.length : null;
    const mm = Math.hypot(...item.moves.map((k) => his[k] ?? 0));
    const c = copied(his, back, item.moves);
    const lost = mm < NOISE_MM ? 'no movement' : c >= 0.6 ? 'nothing'
      : tracker === null || tracker < Math.max(0.15, 0.5 * (reference ?? 0)) ? 'tracker'
        : (sentTo ?? 0) < 0.5 * Math.max(tracker, reference ?? 0) ? 'mapping' : 'face';
    return [{
      id: item.id, label: item.label, ...(item.side ? { side: item.side } : {}), ...(s.quick ? { quick: true } : {}), reference: r2(reference), tracker: r2(tracker), sent: r2(sentTo), cap: r2(cap),
      mm: r2(mm)!, copied: r2(c), alike: r2(alike(his, back, item.moves)), sides: { his: r2(oneSided(his, item.moves)), ours: r2(oneSided(back, item.moves)) }, lost,
    }];
  });
}

/** rows that got worse than an earlier run by more than `slack` of his movement: a fix must not cost another expression */
export function worse(before: Score[], after: Score[], slack = 0.1): string[] {
  const key = (s: Score) => `${s.id}${s.quick ? ' (quick)' : ''}`;
  return after.flatMap((a) => {
    const b = before.find((x) => key(x) === key(a));
    return b && b.copied !== null && a.copied !== null && Math.abs(a.copied - 1) > Math.abs(b.copied - 1) + slack ? [`${key(a)}: copied ${b.copied} -> ${a.copied}`] : [];
  });
}

const pct = (x: number | null) => (x === null ? '-' : `${Math.round(100 * x)}%`);
const num = (x: number | null) => (x === null ? '-' : x.toFixed(2));
export function table(rows: Score[], reference = 'ARKit'): string {
  const side = (x: number | null) => (x === null ? '-' : Math.abs(x) < 0.1 ? 'even' : `${x > 0 ? 'left' : 'right'} ${num(Math.abs(x))}`);
  return [
    `| expression | ${reference} | tracker | sent (most allowed) | his movement, mm | copied | alike | one-sided: him / Owyn | lost at |`, '|---|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.label}${r.quick ? ' (quick)' : ''} | ${num(r.reference)} | ${num(r.tracker)} | ${num(r.sent)} (${num(r.cap)}) | ${r.mm.toFixed(1)} | ${pct(r.copied)} | ${num(r.alike)} | ${side(r.sides.his)} / ${side(r.sides.ours)} | ${r.lost} |`),
  ].join('\n');
}
