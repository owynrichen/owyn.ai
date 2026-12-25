// Turns the notes Owyn downloaded from the overlay player into a bead (new notes only).
//   npm run overlay:import [-- <overlay-notes-*.json> ...]     default: every such file in ~/Downloads
// Beads are published with the repo: the player says so next to the note box. What was imported is remembered in
// review/video-overlay/notes.json on the share.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { reviewDir, root } from '../rating/share.ts';
import { beadOf, parseNotes, type Note } from './notes.ts';

const args = process.argv.slice(2);
const downloads = join(homedir(), 'Downloads');
const files = args.length ? args : (existsSync(downloads) ? readdirSync(downloads) : []).filter((f) => /^overlay-notes-.*\.json$/.test(f)).map((f) => join(downloads, f));
const kept = join(reviewDir(), 'video-overlay', 'notes.json');
const done: Array<Note & { bead: string }> = existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')) : [];
const known = new Set(done.map((n) => n.id));
const fresh = new Map<string, Note>();
for (const f of files) for (const n of parseNotes(JSON.parse(readFileSync(f, 'utf8')))) if (!known.has(n.id)) fresh.set(n.id, n);
if (!fresh.size) {
  console.log(`No new notes in ${files.length} file(s). In the player: write notes, then "Download notes".`);
  process.exit(0);
}
const notes = [...fresh.values()];
const { title, description } = beadOf(notes);
const bead = execFileSync('bd', ['create', title, '--type', 'task', '--priority', '1', '--parent', 'owyn-vwb', '--labels', 'lipsync', '--no-inherit-labels', '--description', description, '--silent'], { cwd: root, encoding: 'utf8' }).trim();
writeFileSync(kept, JSON.stringify([...done, ...notes.map((n) => ({ ...n, bead }))], null, 1) + '\n');
console.log(`✓ ${bead}: ${notes.length} note(s)`);
