// Writes review/index.html on the art share: every pending Owyn review on one page, opened from disk in a browser;
// done reviews and other folders go to review/done.html.
//   npm run review:index                (OWYN_REVIEW_DIR overrides the share's review folder)
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, render, renderDone, type Bead } from './lib.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const dir: string = process.env.OWYN_REVIEW_DIR ?? JSON.parse(run('node', ['tools/art-share.mjs', 'paths'])).dev.review;
if (!existsSync(dir)) {
  console.error(`✗ ${dir} not found; mount the share (npm run art:check-pc) or set OWYN_REVIEW_DIR`);
  process.exit(1);
}
const { items, other } = collect(dir, JSON.parse(run('bd', ['list', '--all', '--limit', '0', '--json'])) as Bead[]);
const now = new Date();
writeFileSync(join(dir, 'index.html'), render({ items, other }, now, existsSync(join(dir, 'realism/index.html'))));
writeFileSync(join(dir, 'done.html'), renderDone({ items, other }, now));
console.log(`✓ ${join(dir, 'index.html')}: ${items.filter((i) => !i.done).length} pending, ${items.filter((i) => i.done).length} done`);
