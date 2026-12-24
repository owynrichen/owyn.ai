// Where the rating tool reads and writes. OWYN_REVIEW_DIR overrides the share's review folder.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Metrics } from './lib.ts';

export const root = fileURLToPath(new URL('../..', import.meta.url));

export function reviewDir(): string {
  const dir: string = process.env.OWYN_REVIEW_DIR ?? JSON.parse(execFileSync('node', ['tools/art-share.mjs', 'paths'], { cwd: root, encoding: 'utf8' })).dev.review;
  if (!existsSync(dir)) throw new Error(`${dir} not found; mount the share (npm run art:check-pc) or set OWYN_REVIEW_DIR`);
  return dir;
}

export const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

/** A likeness run's metric values, or undefined if the run is gone. */
export function metricsOf(dir: string, run: string): Metrics | undefined {
  const at = join(dir, 'likeness-tests', run);
  if (!existsSync(join(at, 'results.json'))) return undefined;
  const realism = join(at, 'realism.json');
  return {
    values: readJson<{ aggregate: Metrics['values'] }>(join(at, 'results.json')).aggregate,
    spread: existsSync(realism) ? (readJson<{ spread?: Metrics['spread'] }>(realism).spread ?? {}) : {},
  };
}
