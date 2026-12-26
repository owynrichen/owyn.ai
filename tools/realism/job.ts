// Shared by the realism job, the loop and the publish gate (docs/art/realism-loop.md): running the likeness suite once, one
// suite at a time, and the numbers-only history. Nothing here opens an image.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { badness, CHECKS, evaluate, perceptualChecks, type Check, type Row } from '../likeness/checklist.ts';
import { SUITE } from '../likeness/stable.ts';
import { readJson, reviewDir, root } from '../rating/share.ts';

export type Nums = Record<string, number>;
/** One run, as stored in data/art/realism-history.jsonl: ids, hashes and numbers only. */
export type Entry = {
  run: string; date: string; head: string; sha256: string; suite: number; gpu: string; code: string; look?: string;
  /** check id -> [value, passes]; null = not measured */
  checks: Record<string, [number | null, boolean | null]>;
  metrics: Nums;
};

export const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
/** Overridable so a test never touches the repo's file. */
export const historyFile = () => process.env.OWYN_REALISM_HISTORY ?? join(root, 'data/art/realism-history.jsonl');
export const shareHistory = (review: string) => join(review, 'realism', 'history.jsonl');

/** Every file that decides what the suite measures: what the render page imports, the suite's own scripts and its photo list. */
export function sources(from = root): string[] {
  const found = new Set<string>();
  const visit = (file: string) => {
    if (found.has(file)) return;
    found.add(file);
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      const at = resolve(dirname(file), spec!);
      const hit = [at, `${at}.ts`, `${at}.js`, join(at, 'index.ts')].find((f) => /\.\w+$/.test(f) && existsSync(f));
      if (hit) visit(hit);
    }
  };
  for (const f of ['run.ts', 'render.ts']) visit(join(from, 'tools/likeness', f));
  for (const f of ['realism.py', 'facemap.py', 'mp.py', 'hair.py', 'photo.py']) found.add(join(from, 'tools/likeness', f));
  for (const f of ['data/art/likeness-photos.json', 'data/art/lip-border.json', 'public/textures/skin-detail.webp']) found.add(join(from, f));
  return [...found].sort();
}

/** A hash of those files and the three.js version: two runs with the same one measured with the same code. */
export function codeHash(from = root): string {
  const h = createHash('sha256').update(readJson<{ dependencies: Record<string, string> }>(join(from, 'package.json')).dependencies.three!);
  for (const f of sources(from)) h.update(f.slice(from.length)).update(readFileSync(f));
  return h.digest('hex').slice(0, 16);
}

export const parseHistory = (text: string): Entry[] => text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Entry);
export const readHistory = (file: string): Entry[] => (existsSync(file) ? parseHistory(readFileSync(file, 'utf8')) : []);

/** Adds the entries a history file doesn't have yet (by run id), oldest first. Returns how many were new. */
export function addHistory(file: string, entries: Entry[]): number {
  const have = new Set(readHistory(file).map((e) => e.run));
  const fresh = entries.filter((e) => !have.has(e.run)).sort((a, b) => a.date.localeCompare(b.date));
  mkdirSync(dirname(file), { recursive: true });
  if (fresh.length) appendFileSync(file, fresh.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return fresh.length;
}

/** Runs that may be compared number by number with `e`: same suite, card and look. */
export const alike = (e: Pick<Entry, 'suite' | 'gpu' | 'look'>) => (o: Entry) => o.suite === e.suite && o.gpu === e.gpu && (o.look ?? '') === (e.look ?? '');
export const latest = (list: Entry[], ok: (e: Entry) => boolean): Entry | undefined => list.filter(ok).sort((a, b) => a.date.localeCompare(b.date)).at(-1);

type Results = { runId: string; date: string; glb: string; glbSha256: string; suite?: number; gpu?: string; look?: string; aggregate: Nums };

/** The checklist's rows of a finished run. `metrics` may replace the run's own numbers (the loop's photo split). */
export function rowsOf(dir: string, metrics?: Nums): Row[] {
  const spread = readJson<{ spread?: Record<string, number[] | number> }>(join(dir, 'realism.json')).spread ?? {};
  return evaluate([metrics ?? readJson<Results>(join(dir, 'results.json')).aggregate], [...CHECKS, ...perceptualChecks(spread)]);
}

export function entryOf(dir: string, code: string): Entry {
  const r = readJson<Results>(join(dir, 'results.json'));
  return {
    run: r.runId, date: r.date, head: basename(r.glb, '.glb'), sha256: r.glbSha256, suite: r.suite ?? 1, gpu: r.gpu ?? '', code, ...(r.look ? { look: r.look } : {}),
    checks: Object.fromEntries(rowsOf(dir).map((x) => [x.check.id, [x.value === null ? null : Math.round(x.value * 1e4) / 1e4, x.pass]])),
    metrics: r.aggregate,
  };
}

export type Change = { id: string; before: number; after: number; noise: number; status: 'same' | 'better' | 'worse' | 'fails' | 'passes'; block: boolean };

/** What moved between two runs. A move within twice a check's noise is `same`, unless the verdict flips by more than the noise. */
export function changes(before: Entry['checks'], after: Entry['checks'], checks: Check[]): Change[] {
  return checks.flatMap((c) => {
    const [a, passed] = before[c.id] ?? [null, null], [b, passes] = after[c.id] ?? [null, null];
    if (a === null || b === null) return [];
    const noise = c.noise ?? 0, d = badness(c, b) - badness(c, a);
    const beyond = (n: number) => Math.abs(d) > n + 1e-9;
    const status = passed && !passes && beyond(noise) ? 'fails' : !passed && passes && beyond(noise) ? 'passes' : beyond(2 * noise) ? (d > 0 ? 'worse' : 'better') : 'same';
    return [{ id: c.id, before: a, after: b, noise, status, block: !!c.block }];
  });
}
/** Every check a stored run can have; the perceptual limits are in the run's own verdicts, so they carry none here. */
export const allChecks = (): Check[] => [...CHECKS, ...perceptualChecks(new Proxy({}, { get: () => [0, 0, Infinity] }))];

const lockFile = () => join(process.env.OWYN_REALISM_CACHE ?? join(homedir(), '.cache/owyn-ai'), 'realism.lock');
/** One suite at a time on this machine: they share a graphics card, and the numbers of a run that has to wait mean the same, but
 * it takes far longer. Throws if another one is at work; a lock whose process is gone is taken over. */
export async function withLock<T>(f: () => T | Promise<T>): Promise<T> {
  const file = lockFile();
  mkdirSync(dirname(file), { recursive: true });
  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  if (existsSync(file)) {
    const pid = Number(readFileSync(file, 'utf8'));
    if (pid && alive(pid)) throw new Error(`another realism job is running (process ${pid})`);
    rmSync(file);
  }
  writeFileSync(file, String(process.pid), { flag: 'wx' });
  try {
    return await f();
  } finally {
    rmSync(file, { force: true });
  }
}

/** The full suite on one head, as every stored number is made. Returns the run's folder on the share. */
export function runSuite(o: { glb: string; run: string; label: string; look?: string }): string {
  const args = ['tsx', 'tools/likeness/run.ts', '--glb', o.glb, '--run-id', o.run, '--label', o.label, '--shading', 'v2', '--realism', '--gpu', '--no-temporal', '--no-history'];
  execFileSync('npx', [...args, ...(o.look ? ['--look', o.look] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 });
  const dir = join(reviewDir(), 'likeness-tests', o.run);
  if (readJson<Results>(join(dir, 'results.json')).suite !== SUITE) throw new Error(`${o.run} was not made by this suite`);
  return dir;
}

export const stamp = (d = new Date()) => d.toISOString().slice(0, 16).replace(/[-:T]/g, '');
/** The head's GLB: a path, or a name in public/models or the share's export/models. */
export function findHead(name: string, review = reviewDir()): string {
  const at = name.endsWith('.glb') ? [resolve(name)] : [name, `head-owyn-${name}`].flatMap((n) => [join(root, 'public/models', `${n}.glb`), join(review, '../export/models', `${n}.glb`)]);
  const found = at.find(existsSync);
  if (!found) throw new Error(`no head ${name}: looked in ${at.join(', ')}`);
  return found;
}
