import { describe, expect, it } from 'vitest';
import { parseArkit, timecode } from './arkit.ts';
import { alike, copied, median, mirrored, movement, oneSided, score, table, typical, worse, type Row, type Score } from './score.ts';
import { checkTake, SCRIPT, type Take } from './script.ts';

const rows = (from: number, to: number, f: (t: number) => Omit<Row, 't'>): Row[] => Array.from({ length: Math.round((to - from) * 20) + 1 }, (_, i) => ({ t: from + i / 20, ...f(from + i / 20) }));
const take: Take = { video: 'x.mov', neutral: [[0, 1], [3, 4]], segments: [{ id: 'smirk-left', hold: [1.5, 2.5] }] };
const on = (t: number) => (t >= 1.4 && t <= 2.7 ? 1 : 0);
/** the person's left corner moves; his right answers with `size` of it, driven by `sent` */
const run = (o: { size?: number; tracker?: number; sent?: number; arkit?: Row[] } = {}) => score(take, {
  person: rows(0, 4, (t) => ({ m: { cornerOutL: 4 * on(t), cornerUpL: 3 * on(t), cornerOutR: 0, cornerUpR: 0, cheekUpL: 0 }, bs: { mouthSmileLeft: 0.6 * on(t), mouthDimpleLeft: 0.4 * on(t) } })),
  ours: rows(0, 4, (t) => ({ m: { cornerOutR: 4 * (o.size ?? 1) * on(t), cornerUpR: 3 * (o.size ?? 1) * on(t), cornerOutL: 0, cornerUpL: 0, cheekUpR: 0 }, bs: {} })),
  read: rows(0, 4, (t) => ({ bs: { mouthSmileLeft: (o.tracker ?? 0.5) * on(t), mouthDimpleLeft: (o.tracker ?? 0.5) * on(t) } })),
  // the page drops weights at 0
  sent: rows(0, 4, (t): { bs: Record<string, number> } => ({ bs: on(t) ? { mouthSmileRight: o.sent ?? 0.5, mouthDimpleRight: o.sent ?? 0.5 } : {} })),
  arkit: o.arkit,
})[0]!;

describe('mirror score', () => {
  it('reads the script: ids once, a right for every left, keys on the right side', () => {
    expect(new Set(SCRIPT.map((i) => i.id)).size).toBe(SCRIPT.length);
    const right = SCRIPT.find((i) => i.id === 'sneer-right')!;
    expect(right).toMatchObject({ side: 'R', keys: ['noseSneerRight'], moves: ['nostrilUpR', 'upperLipUpR', 'browInUpR'] });
  });
  it('says what a take file lacks', () => {
    const w = checkTake({ video: 'x', neutral: [], segments: [{ id: 'grin', hold: [2, 1] }, { id: 'smile', hold: [1, 2], quick: true }] });
    expect(w).toEqual(expect.arrayContaining(['unknown item grin', 'grin: empty hold', 'not in the take: smile', 'no neutral stretch']));
  });
  it('takes medians, a missing weight being 0', () => {
    expect(median([3, 1, 2, 4])).toBe(2.5);
    expect(median([])).toBeNaN();
    expect(typical([{ t: 0, bs: {} }, { t: 1, bs: {} }, { t: 2, bs: { a: 1 } }], 'bs')).toEqual({ a: 0 });
  });
  it('measures a hold against the neutral stretches beside it', () => {
    const drift = rows(0, 4, (t) => ({ bs: { a: t + on(t) } }));
    expect(movement(drift, [1.5, 2.5], take.neutral, 'bs')!.a).toBeCloseTo(1, 1);
    expect(movement(drift, [9, 10], take.neutral, 'bs')).toBeNull();
    expect(movement(drift, [1.5, 2.5], [], 'bs')).toBeNull();
  });
  it('mirrors sides and sideways movement, and nothing else', () => {
    expect(mirrored({ cornerUpL: 1, cornerUpR: 2, chinSide: 3, gap: 4 })).toEqual({ cornerUpR: 1, cornerUpL: 2, chinSide: -3, gap: 4 });
  });
  it('tells size from likeness', () => {
    expect(copied({ a: 2, b: 0 }, { a: 1, b: 5 }, ['a', 'b'])).toBeCloseTo(0.5);
    expect(alike({ a: 2, b: 0 }, { a: 1, b: 0 }, ['a', 'b'])).toBeCloseTo(1);
    expect(alike({ a: 2, b: 0 }, { a: 0, b: 1 }, ['a', 'b'])).toBeCloseTo(0);
    expect(copied({}, {}, ['a'])).toBeNaN();
    expect(oneSided({ xL: 1, cornerUpL: 3, cornerUpR: 1 }, ['cornerUpL'])).toBeCloseTo(0.5);
    expect(oneSided({}, ['cornerUpL'])).toBe(0);
    expect(oneSided({ gap: 1 }, ['gap'])).toBeNull();
  });
  it('finds where an expression is lost', () => {
    expect(run()).toMatchObject({ mm: 5, copied: 1, alike: 1, sides: { his: 1, ours: 1 }, lost: 'nothing', reference: 0.5, tracker: 0.5, sent: 0.5, side: 'L' });
    expect(run({ size: 0.2, tracker: 0.05 }).lost).toBe('tracker');
    expect(run({ size: 0.2, sent: 0.1 }).lost).toBe('mapping');
    expect(run({ size: 0.2 }).lost).toBe('face');
  });
  it('uses ARKit as the reference when there is one', () => {
    const arkit = rows(0, 4, (t) => ({ bs: { mouthSmileLeft: on(t), mouthDimpleLeft: on(t) } }));
    expect(run({ arkit, size: 0.2, tracker: 0.4 })).toMatchObject({ reference: 1, lost: 'tracker' });
  });
  it('leaves out what the recording does not cover, and calls stillness that', () => {
    const still = rows(0, 4, () => ({ m: { nostrilOutL: 1, nostrilOutR: 1 }, bs: {} }));
    const t: Take = { ...take, segments: [{ id: 'nostrils', hold: [1.5, 2.5], quick: true }, { id: 'smile', hold: [8, 9] }] };
    const r = score(t, { person: still, ours: still, read: still, sent: still });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ lost: 'no movement', tracker: null, reference: null, cap: null, copied: null, quick: true });
    expect(table(r, 'stand-in')).toContain('| nostril flare (quick) | - | - | - (-) | 0.0 | - | - | even / even | no movement |');
  });
  it('writes the table and catches a fix that costs another row', () => {
    const a = run();
    expect(table([a])).toContain('| smirk, left | 0.50 | 0.50 | 0.50 (0.55) | 5.0 | 100% | 1.00 | left 1.00 / left 1.00 | nothing |');
    expect(table([{ ...a, sides: { his: null, ours: -1 } }])).toContain('| - / right 1.00 |');
    const b = { ...a, copied: 0.7 } as Score;
    expect(worse([a], [b])).toEqual(['smirk-left: copied 1 -> 0.7']);
    expect(worse([b], [a])).toEqual([]);
    expect(worse([], [a])).toEqual([]);
  });
});

describe('Live Link Face CSV', () => {
  const head = 'Timecode,BlendShapeCount,EyeBlinkLeft,JawOpen,HeadYaw,LeftEyeYaw';
  it('reads values by their ARKit names on the video clock', () => {
    const r = parseArkit(`${head}\n23:59:59:59.000,61,0.1,0.5,0.2,0\n00:00:00:00.000,61,0.2,0.6,0.2,0\n00:00:00:01.0,0\n`, 60, 0.5);
    expect(r).toEqual([{ t: 0.5, bs: { eyeBlinkLeft: 0.1, jawOpen: 0.5 } }, { t: 0.5167, bs: { eyeBlinkLeft: 0.2, jawOpen: 0.6 } }]);
  });
  it('refuses other files', () => {
    expect(() => parseArkit('V,0,1\n')).toThrow('not a Live Link Face');
    expect(() => timecode('12:00', 60)).toThrow('not a timecode');
  });
});
