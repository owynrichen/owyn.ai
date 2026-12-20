// Shared art folder between the Blender machine and this repo (data/art/share.json).
// Usage:
//   node tools/art-share.mjs paths              print both sides' paths as JSON
//   node tools/art-share.mjs sync [kind] [--dry-run]   copy into the repo (kind: models)
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, dirname, join, relative } from 'node:path';
import { SHARE_MOUNT } from './artpc.mjs';

const root = new URL('..', import.meta.url).pathname;
const cfg = JSON.parse(readFileSync(join(root, 'data/art/share.json'), 'utf8'));
const blenderRoot = process.env.OWYN_ART_SHARE_BLENDER ?? cfg.roots.blender;
const devRoot = SHARE_MOUNT;

/** Folder paths for one side. Blender paths use forward slashes, which Windows accepts. */
function side(base) {
  const top = `${base.replace(/[\\/]+$/, '')}/${cfg.folder}`;
  return { root: top, ...Object.fromEntries(Object.entries(cfg.layout).map(([k, v]) => [k, `${top}/${v}`])) };
}

/** Same contents? (Timestamps can't be trusted: the NAS clock may differ from this machine's.) */
function same(a, b) {
  return statSync(a).size === statSync(b).size && readFileSync(a).equals(readFileSync(b));
}

/** Relative paths of every file under `dir`, skipping dotfiles and Blender's .blend1 backups. */
function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile() || e.name.startsWith('.')) continue;
    out.push(relative(dir, join(e.parentPath, e.name)));
  }
  return out;
}

const [cmd = 'paths', ...rest] = process.argv.slice(2);
const dry = rest.includes('--dry-run');
const kinds = rest.filter((a) => !a.startsWith('--'));

if (cmd === 'paths') {
  console.log(JSON.stringify({ blender: side(blenderRoot), dev: side(devRoot) }, null, 2));
} else if (cmd === 'sync') {
  const dev = side(devRoot);
  if (!existsSync(dev.root)) {
    console.error(`✗ share not found at ${dev.root}; mount it or set OWYN_ART_SHARE_DEV`);
    process.exit(1);
  }
  let copied = 0;
  for (const kind of kinds.length ? kinds : Object.keys(cfg.sync)) {
    const rule = cfg.sync[kind];
    if (!rule) {
      console.error(`✗ unknown kind "${kind}"`);
      process.exit(1);
    }
    const from = dev[kind];
    if (!existsSync(from)) continue;
    const to = join(root, rule.to);
    for (const name of walk(from)) {
      if (!rule.ext.includes(extname(name).toLowerCase())) continue;
      if (rule.skip?.some((s) => name.toLowerCase().endsWith(s))) continue;
      const src = join(from, name);
      const dst = join(to, name);
      if (existsSync(dst) && same(src, dst)) continue;
      console.log(`${dry ? '(dry run) ' : ''}${kind}: ${name} → ${rule.to}/`);
      if (!dry) {
        mkdirSync(dirname(dst), { recursive: true });
        copyFileSync(src, dst);
      }
      copied++;
    }
  }
  console.log(`✓ ${copied} file(s) ${dry ? 'would be ' : ''}copied`);
} else {
  console.error(`✗ unknown command "${cmd}" (use paths or sync)`);
  process.exit(1);
}
