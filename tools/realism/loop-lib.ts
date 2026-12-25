// The decisions of the realism loop (docs/art/realism-loop.md "The loop"), without any I/O: which knob next, is a round
// accepted, when to stop. Works on numbers only.
import { badness, shortfall, type Check, type Row } from '../likeness/checklist.ts';
import { KNOBS, movesCheck, type Layer, type Values } from './knobs.ts';
import type { Nums } from './job.ts';

export type Limits = { rounds: number; hours: number; accepted: number; rejected: number };
/** `--rounds` and `--hours` can't go above these. */
export const CAPS = { rounds: 30, hours: 8 };

export type Round = {
  n: number; run: string; values: Values; parent: string; target: string; verdict: 'start' | 'accepted' | 'rejected';
  reasons: string[]; score: number; broken: number; checks: Record<string, number | null>;
};
export type State = {
  session: string; head: string; sha256: string; layers: Layer[]; knobs: string[]; search: 'steps' | 'bayes'; limits: Limits; started: string;
  rounds: Round[]; best: number; /** rounds before the last checkpoint */ since: number; bead?: string; /** the round Owyn's candidate was compared with */ before?: number; waiting?: string;
};

/** Checks the loop doesn't steer by but must not make worse: a guard against gaming one number. */
const GUARD = /^(perc|hist)\./;

/** A third of the photos never steers the loop; it is only looked at when a candidate is proposed. */
export function splitPhotos(names: string[]): { tune: string[]; held: string[] } {
  const sorted = [...names].sort();
  return { tune: sorted.filter((_, i) => i % 3 !== 1), held: sorted.filter((_, i) => i % 3 === 1) };
}

/** The run's numbers with every per-photo one recomputed over `names` only, the way the suite does it (realism.py: median;
 * run.ts: mean). Numbers without a per-photo part stay. */
export function overPhotos(aggregate: Nums, realism: Record<string, Nums>, suite: Record<string, { metrics?: Nums }>, names: string[]): Nums {
  const out = { ...aggregate };
  const collect = (rows: Array<Nums | undefined>) => {
    const by = new Map<string, number[]>();
    for (const row of rows) for (const [k, v] of Object.entries(row ?? {})) by.set(k, [...(by.get(k) ?? []), v]);
    return by;
  };
  for (const [k, v] of collect(names.map((n) => realism[n]))) {
    const s = v.sort((a, b) => a - b), m = s.length >> 1;
    if (`real.${k}` in out) out[`real.${k}`] = s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
  }
  for (const [k, v] of collect(names.map((n) => suite[n]?.metrics))) if (k in out) out[k] = v.reduce((a, b) => a + b, 0) / v.length;
  return out;
}

const noiseOf = (c: Check) => Math.max(c.noise ?? 0, 1e-3);
/** Sum of the shortfalls in units of each check's noise, blocking ones counted double; 0 = everything passes. A shortfall counts at most 50 so
 * one hopeless check can't drown the others. */
export const score = (rows: Row[]) => rows.reduce((n, r) => n + (r.value === null ? 0 : Math.min(50, shortfall(r.check, r.value) / noiseOf(r.check)) * (r.check.block ? 2 : 1)), 0);

/** Failing checks, blocking ones first, then by how far they miss. */
export function targets(rows: Row[]): string[] {
  const miss = (r: Row) => shortfall(r.check, r.value!) / noiseOf(r.check);
  return rows.filter((r) => r.pass === false).sort((a, b) => Number(!!b.check.block) - Number(!!a.check.block) || miss(b) - miss(a)).map((r) => r.check.id);
}

export type Judgement = { ok: boolean; reasons: string[]; broken: number };
/** The acceptance rules. `target` = a check id, or `score` for the Bayesian search. */
export function judge(best: Row[], now: Row[], target: string, budget: string[] = []): Judgement {
  const reasons = [...budget];
  let broken = 0;
  const was = new Map(best.map((r) => [r.check.id, r]));
  for (const r of now) {
    const b = was.get(r.check.id);
    if (!b || b.value === null) continue;
    const { check } = r;
    if (r.value === null) {
      reasons.push(`${check.id} could no longer be measured`);
      continue;
    }
    const noise = noiseOf(check), worse = badness(check, r.value) - badness(check, b.value);
    if (check.id === target && worse >= -2 * noise) reasons.push(worse > 0 ? `${check.id} moved the wrong way` : `${check.id} improved by ${(-worse).toFixed(3)}, less than twice its noise (${noise})`);
    if (b.pass && !r.pass) reasons.push(`${check.id} passed and now fails`);
    else if (worse > 2 * noise && (check.block || GUARD.test(check.id))) reasons.push(`${check.id} got worse by ${worse.toFixed(3)} (noise ${noise})`);
    else continue;
    if (check.block) broken += worse / noise;
  }
  if (target === 'score' && score(best) - score(now) < 2) reasons.push(`the total shortfall fell by ${(score(best) - score(now)).toFixed(1)}, less than 2 noise bands`);
  return { ok: !reasons.length, reasons, broken };
}

/** Do the photos that never steered agree? Only checks that use photos say anything (their value differs between the sets). */
export function heldOutAgrees(start: Row[], best: Row[], aimed: string[]): string[] {
  const was = new Map(start.map((r) => [r.check.id, r]));
  return best.flatMap((r) => {
    const b = was.get(r.check.id);
    if (!b || b.value === null || r.value === null || !(aimed.includes(r.check.id) || GUARD.test(r.check.id))) return [];
    const worse = badness(r.check, r.value) - badness(r.check, b.value);
    return worse > 2 * noiseOf(r.check) ? [`${r.check.id} is worse by ${worse.toFixed(3)} on the held-out photos`] : [];
  });
}

const round = (x: number) => Math.round(x * 1e4) / 1e4;
export const keyOf = (v: Values) => JSON.stringify(Object.entries(v).sort());
export const startValues = (knobs: string[]): Values => Object.fromEntries(knobs.map((k) => [k, KNOBS[k]!.start]));

/** The next round of the coordinate search: the worst failing check that one of the knobs can move, one step up or down from the
 * best values, not tried before. A direction that was just accepted goes on first. null = nothing left to try. */
export function nextStep(s: State, best: Row[], tried: Set<string>): { values: Values; target: string } | null {
  const at = s.rounds[s.best]!.values, parent = s.rounds.find((r) => r.run === s.rounds[s.best]!.parent)?.values;
  const order = [...s.knobs].sort((a, b) => Number(!!parent && at[b] !== parent[b]) - Number(!!parent && at[a] !== parent[a]));
  for (const target of targets(best)) {
    for (const id of order) {
      const k = KNOBS[id]!;
      if (!movesCheck(k, target)) continue;
      const up = parent && at[id]! < parent[id]! ? -1 : 1;
      for (const f of [up, -up, 2 * up, -2 * up]) {
        const v = round(Math.min(k.max, Math.max(k.min, at[id]! + f * k.step)));
        const values = { ...at, [id]: v };
        if (v !== at[id] && !tried.has(keyOf(values))) return { values, target };
      }
    }
  }
  return null;
}

/** Why the loop has to stop, or null. */
export function stopReason(s: State, rows: Row[], hours: number): string | null {
  const done = s.rounds.slice(s.since);
  if (rows.every((r) => !r.check.block || r.pass)) return 'every blocking check passes';
  if (done.filter((r) => r.verdict === 'accepted').length >= s.limits.accepted) return `${s.limits.accepted} accepted changes: Owyn's turn`;
  const lastGood = done.findLastIndex((r) => r.verdict !== 'rejected');
  if (done.length - 1 - lastGood >= s.limits.rejected) return `${s.limits.rejected} rejected in a row`;
  if (done.filter((r) => r.verdict !== 'start').length >= s.limits.rounds) return `the budget of ${s.limits.rounds} rounds is used up`;
  if (hours >= s.limits.hours) return `the budget of ${s.limits.hours} h is used up`;
  return null;
}
