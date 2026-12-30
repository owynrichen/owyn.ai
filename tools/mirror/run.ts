// Mirror mode against a recorded take, scored three ways (docs/art/mirror-capture.md): plays the take to the page as its camera,
// records his answer, and says for each expression and side what the tracker read, what was sent to his face and how far it moved.
//   npx tsx tools/mirror/run.ts <take.json> [--base http://127.0.0.1:3000] [--before <results.json>] [--out <dir>] [--work <dir>] [--rate 0.5]
// <take.json> sits beside the take on the share: its video, when each expression is held (script.ts, Take) and, for a take made in
// Live Link Face's ARKit mode, `csv`. Needs a server with the built client (npm run build; npm run server).
// Output: <name>.results.json, <name>.md and <name>.mp4 (the take and him side by side) in review/mirror-fidelity on the share.
// PRIVACY: a take is likeness. Everything stays on this machine and the share; working files go in a private folder and are deleted.
// --rate: how fast the measured take plays; at 0.5 a busy Mac reads it about 10 times a second of the take, as a visitor's laptop does.
// --work keeps them there, and scores what is already in it without playing the take again.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { PYTHON } from '../lipsync/response.ts';
import { readJson, reviewDir, root } from '../rating/share.ts';
import { parseArkit } from './arkit.ts';
import { score, table, worse, type Row, type Score } from './score.ts';
import { checkTake, SCRIPT, type Take } from './script.ts';

const args = process.argv.slice(2);
const opt = (k: string, d = '') => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const file = resolve(args[0]!);
const take = readJson<Take>(file);
const name = basename(file).replace(/(\.take)?\.json$/, '');
const out = resolve(opt('out') || join(reviewDir(), 'mirror-fidelity'));
for (const w of checkTake(take)) console.warn(w);

const video = resolve(dirname(file), take.video);
const arkit = take.csv ? parseArkit(readFileSync(resolve(dirname(file), take.csv), 'utf8'), 60, take.csvOffset) : null;
const label = (id: string) => SCRIPT.find((i) => i.id === id)!.label;
const quiet = { stdio: ['ignore', 'inherit', 'ignore'] as ['ignore', 'inherit', 'ignore'] };
const measure = (...a: string[]) => execFileSync(PYTHON, [join(root, 'tools/mirror/measure.py'), ...a], quiet);

const work = opt('work') || mkdtempSync(join(tmpdir(), 'owyn-mirror-')); // 0700
mkdirSync(work, { recursive: true, mode: 0o700 });
const once = (f: string, make: () => void) => { if (!existsSync(join(work, f))) make(); };
try {
  const ffmpeg = process.env.FFMPEG ?? join(homedir(), '.cache/owyn-ai/mamba/mfa/bin/ffmpeg');
  once('play.mp4', () => execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', video, '-an', '-r', '30', '-c:v', 'h264_videotoolbox', '-b:v', '8M', join(work, 'play.mp4')]));
  writeFileSync(join(work, 'labels.json'), JSON.stringify(take.segments.map((s) => [...s.hold, label(s.id) + (s.quick ? ' (quick)' : '')])));
  // clay for measuring, his skin for looking at
  for (const look of ['clay', 'skin'])
    once(`${look}/log.json`, () => execFileSync('npx', ['tsx', 'scripts/check-mirror-take.ts', join(work, 'play.mp4'), join(work, look), opt('base', 'http://127.0.0.1:3000'), '--labels', join(work, 'labels.json'), ...(look === 'clay' ? ['--clay', '--rate', opt('rate', '0.5')] : [])], { cwd: root, stdio: 'inherit' }));
  once('person.json', () => measure(video, join(work, 'person.json')));
  once('ours.json', () => measure(join(work, 'clay/pair.mp4'), join(work, 'ours.json'), '--half', '1'));
  const log = readJson<{ read: Row[]; sent: Row[] }>(join(work, 'clay/log.json'));
  const rows = score(take, { person: readJson<Row[]>(join(work, 'person.json')), ours: readJson<Row[]>(join(work, 'ours.json')), ...log, arkit });
  const text = table(rows, arkit ? 'ARKit' : 'stand-in');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${name}.results.json`), JSON.stringify({ take: name, reference: arkit ? 'ARKit' : 'MediaPipe on the full-size take', rows }, null, 1) + '\n');
  writeFileSync(join(out, `${name}.md`), `# Mirror mode, ${name}\n\n${text}\n`);
  copyFileSync(join(work, 'skin/pair.mp4'), join(out, `${name}.mp4`));
  console.log(text);
  if (opt('before')) {
    const lost = worse(readJson<{ rows: Score[] }>(opt('before')).rows, rows);
    lost.forEach((l) => console.error('worse:', l));
    if (lost.length) process.exitCode = 1;
  }
} finally {
  if (!opt('work')) rmSync(work, { recursive: true, force: true });
}
