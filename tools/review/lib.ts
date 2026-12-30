// Builds the text of review/index.html (see index.ts). It works from file names, review.json manifests and beads only:
// it must never open, decode or embed the media, which can show Owyn's face.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

export type Bead = {
  id: string;
  title: string;
  status: string;
  labels?: string[];
  description?: string;
  close_reason?: string;
  created_at?: string;
  closed_at?: string;
};

/** review/<folder>/review.json, written by whoever asks for the review. */
export type Manifest = {
  title?: string;
  bead?: string;
  /** what to look at, as questions */
  questions?: string[];
  /** file names (relative to the folder) to show first, in this order */
  files?: string[];
  /** [before, after] file names; *-before / *-after names pair without this */
  pairs?: [string, string][];
  /** local URLs to try */
  urls?: string[];
  /** only for items without a bead: why it is finished */
  done?: string;
};

type Folder = { name: string; files: string[]; manifest?: Manifest; error?: string; mtime: number };
type Item = { bead?: Bead; folders: Folder[]; title: string; done?: string; time: number };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const href = (folder: string, file: string) => [...folder.split('/'), ...file.split('/')].map(encodeURIComponent).join('/');
const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
const VIDEO = /\.(mp4|webm)$/i;
const LOCAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1)([:/?]|$)/;
const natural = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

function readFolder(dir: string, name: string): Folder {
  const top = join(dir, name);
  const files = readdirSync(top, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => relative(top, join(e.parentPath, e.name)).split(sep).join('/'))
    .filter((f) => !f.split('/').some((p) => p.startsWith('.')) && f !== 'review.json')
    .sort(natural);
  const folder: Folder = { name, files, mtime: 0 };
  const path = join(top, 'review.json');
  if (existsSync(path)) {
    folder.mtime = statSync(path).mtimeMs;
    try {
      folder.manifest = JSON.parse(readFileSync(path, 'utf8')) as Manifest;
    } catch (e) {
      folder.error = `review.json is not valid JSON: ${(e as Error).message}`;
    }
  }
  return folder;
}

/** Folders a bead's description points at (`review/<path>`), for beads without a manifest. */
function mentioned(dir: string, bead: Bead): string[] {
  const found = [...(bead.description ?? '').matchAll(/\breview\/([\w./-]+)/g)].map((m) => m[1]!.replace(/[./]+$/, ''));
  return [...new Set(found)].filter((name) => {
    const path = resolve(dir, name);
    return name && path.startsWith(resolve(dir) + sep) && existsSync(path) && statSync(path).isDirectory();
  });
}

export function collect(dir: string, beads: Bead[]): { items: Item[]; other: Folder[] } {
  const top = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => readFolder(dir, e.name));
  const byId = new Map(beads.map((b) => [b.id, b]));
  const groups = new Map<string, Folder[]>();
  for (const b of beads) if (b.labels?.includes('review')) groups.set(b.id, []);
  for (const f of top) {
    if (!f.manifest && !f.error) continue;
    const key = f.manifest?.bead ?? `folder:${f.name}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const used = new Set<string>();
  const items = [...groups].map(([key, folders]): Item => {
    const bead = byId.get(key);
    if (bead && !folders.length) folders = mentioned(dir, bead).map((n) => readFolder(dir, n));
    for (const f of folders) used.add(f.name.split('/')[0]!);
    const manifest = folders.find((f) => f.manifest?.title)?.manifest;
    const done = bead ? (bead.status === 'closed' ? (bead.close_reason ?? 'closed') : undefined) : folders.find((f) => f.manifest?.done)?.manifest?.done;
    return {
      bead,
      folders,
      title: (folders.length === 1 && manifest?.title) || bead?.title || manifest?.title || key,
      done,
      time: Date.parse((done ? bead?.closed_at : bead?.created_at) ?? '') || Math.max(0, ...folders.map((f) => f.mtime)),
    };
  });
  items.sort((a, b) => b.time - a.time || natural(b.bead?.id ?? b.title, a.bead?.id ?? a.title));
  return { items, other: top.filter((f) => !used.has(f.name)) };
}

function figure(folder: string, file: string, label = file): string {
  const src = href(folder, file);
  const media = IMAGE.test(file)
    ? `<a class="zoom" href="${src}"><img loading="lazy" src="${src}" alt="${esc(file)}"></a>`
    : `<video controls preload="metadata" src="${src}"></video>`;
  return `<figure>${media}<figcaption>${esc(label)}</figcaption></figure>`;
}

function pairsOf(f: Folder, files: string[]): [string, string][] {
  const have = new Set(files);
  const taken = new Set<string>();
  const out: [string, string][] = [];
  const add = (a: string, b: string) => {
    if (!have.has(a) || !have.has(b) || taken.has(a) || taken.has(b)) return;
    taken.add(a).add(b);
    out.push([a, b]);
  };
  for (const [a, b] of f.manifest?.pairs ?? []) add(a, b);
  for (const a of files) add(a, a.replace(/(^|[-_/])before(?=[-_./])/i, '$1after'));
  return out;
}

function gallery(folder: Folder, files: string[]): string {
  const media = files.filter((f) => IMAGE.test(f) || VIDEO.test(f));
  const pairs = pairsOf(folder, media);
  const paired = new Set(pairs.flat());
  const rest = media.filter((f) => !paired.has(f));
  const others = files.filter((f) => !IMAGE.test(f) && !VIDEO.test(f));
  return [
    ...pairs.map(([a, b]) => `<div class="pair">${figure(folder.name, a, `before: ${a}`)}${figure(folder.name, b, `after: ${b}`)}</div>`),
    rest.length ? `<div class="grid">${rest.map((f) => figure(folder.name, f)).join('')}</div>` : '',
    others.length ? `<ul class="files">${others.map((f) => `<li><a href="${href(folder.name, f)}">${esc(f)}</a></li>`).join('')}</ul>` : '',
  ].join('\n');
}

/** Listed files and pairs first; everything in a subfolder stays collapsed unless listed. */
function folderHtml(f: Folder): string {
  const listed = [...(f.manifest?.files ?? []), ...(f.manifest?.pairs ?? []).flat()];
  const first = [...new Set(listed)].filter((x) => f.files.includes(x));
  const shown = [...first, ...f.files.filter((x) => !first.includes(x) && !x.includes('/'))];
  const subs = new Map<string, string[]>();
  for (const x of f.files) {
    if (shown.includes(x)) continue;
    const sub = x.slice(0, x.lastIndexOf('/'));
    subs.set(sub, [...(subs.get(sub) ?? []), x]);
  }
  return [
    `<h3><a href="${href(f.name, '')}">review/${esc(f.name)}/</a></h3>`,
    f.error ? `<p class="error">${esc(f.error)}</p>` : '',
    f.files.length ? gallery(f, shown) : '<p class="muted">No files here: see the questions and links.</p>',
    ...[...subs].map(([sub, files]) => `<details><summary>${esc(sub)}/ (${files.length} files)</summary>${gallery(f, files)}</details>`),
  ].join('\n');
}

function itemHtml(item: Item): string {
  const questions = item.folders.flatMap((f) => f.manifest?.questions ?? []);
  const urls = [...new Set(item.folders.flatMap((f) => f.manifest?.urls ?? []))].filter((u) => LOCAL_URL.test(u));
  const description = item.bead?.description?.trim();
  return `<article id="${esc(item.bead?.id ?? item.folders[0]!.name)}">
<h2>${esc(item.title)}</h2>
<p class="muted">${item.bead ? `<code>${esc(item.bead.id)}</code> · ${esc(item.bead.status)}` : 'no bead'}</p>
${item.done ? `<p class="reason">${esc(item.done)}</p>` : ''}
${questions.length ? `<ol class="questions">${questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ol>` : ''}
${urls.length ? `<p>Try: ${urls.map((u) => `<a href="${esc(u)}" target="_blank" rel="noreferrer">${esc(u)}</a>`).join(' · ')}</p>` : ''}
${description ? `<details${questions.length ? '' : ' open'}><summary>Bead description</summary><p class="description">${esc(description)}</p></details>` : ''}
${item.folders.map(folderHtml).join('\n') || '<p class="muted">No review folder yet.</p>'}
</article>`;
}

const STYLE = `
body{margin:0 auto;max-width:1500px;padding:16px;background:#161616;color:#ddd;font:15px/1.5 system-ui,sans-serif}
a{color:#8ab4f8} code{color:#bbb} .muted{color:#888} .error{color:#f88}
article{border:1px solid #333;border-radius:8px;padding:0 16px 12px;margin:16px 0;background:#1d1d1d}
.questions li{margin:4px 0} .description{white-space:pre-wrap;color:#aaa} .reason{color:#9c9}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:8px}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0}
iframe{width:100%;height:420px;border:1px solid #333;border-radius:8px}
figure{margin:0;min-width:0} img,video{display:block;width:100%;background:#000} .grid img,.grid video{height:300px;object-fit:contain}
figcaption{color:#888;font-size:12px;overflow-wrap:anywhere} summary{cursor:pointer;margin:8px 0}
#box{position:fixed;inset:0;background:#000e;overflow:auto;display:flex} #box[hidden]{display:none}
#box img{width:auto;max-width:100%;max-height:100%;margin:auto;background:none;cursor:zoom-out} #box.full img{max-width:none;max-height:none}
#box p{position:fixed;left:8px;bottom:0;margin:4px;color:#aaa}`;

// click: enlarge; click again: full size; ← → step through the item's images; Esc closes
const SCRIPT = `
const box = document.getElementById('box'), big = box.querySelector('img'), cap = box.querySelector('p');
let list = [], at = 0;
const show = (i) => { at = (i + list.length) % list.length; big.src = list[at].href; cap.textContent = decodeURIComponent(list[at].getAttribute('href')); box.classList.remove('full'); };
const close = () => { box.hidden = true; };
addEventListener('click', (e) => {
  const a = e.target.closest('a.zoom');
  if (a) { e.preventDefault(); list = [...a.closest('article, section').querySelectorAll('a.zoom')]; box.hidden = false; show(list.indexOf(a)); }
  else if (e.target === big && !box.classList.contains('full')) box.classList.add('full');
  else if (e.target === big || e.target === box) close();
});
addEventListener('keydown', (e) => {
  if (box.hidden) return;
  if (e.key === 'Escape') close();
  if (e.key === 'ArrowRight') show(at + 1);
  if (e.key === 'ArrowLeft') show(at - 1);
});`;

const page = (title: string, body: string, generated: Date) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>${title}</title><style>${STYLE}</style></head><body>
${body}
<p class="muted">Generated ${generated.toISOString().slice(0, 16).replace('T', ' ')} UTC by <code>npm run review:index</code></p>
<div id="box" hidden><img alt=""><p></p></div>
<script>${SCRIPT}</script>
</body></html>
`;

/**
 * index.html: only what waits for Owyn. Done items and folders with no review go to done.html, so the main page
 * doesn't load their media. `realism`: show the realism job's own page (tools/realism/report.ts).
 */
export function render({ items }: ReturnType<typeof collect>, generated = new Date(), realism = false): string {
  const pending = items.filter((i) => !i.done);
  const done = items.length - pending.length;
  return page('owyn.ai review', `<h1>Waiting for review (${pending.length})</h1>
<ul>${pending.map((i) => `<li><a href="#${esc(i.bead?.id ?? i.folders[0]!.name)}">${esc(i.title)}</a></li>`).join('')}</ul>
${pending.map(itemHtml).join('\n')}
${realism ? '<details open><summary>Realism suite (updated by the nightly job)</summary><iframe src="realism/index.html" title="Realism suite"></iframe></details>' : ''}
<p><a href="done.html">Done (${done}) and other folders</a></p>`, generated);
}

/** done.html: closed reviews, newest first, each collapsed so nothing loads until opened; then folders with no review. */
export function renderDone({ items, other }: ReturnType<typeof collect>, generated = new Date()): string {
  const done = items.filter((i) => i.done);
  return page('owyn.ai review: done', `<h1>Done (${done.length})</h1>
<p><a href="index.html">Back to what's waiting</a></p>
${done.map((i) => `<details><summary>${esc(i.title)} <span class="muted">${i.bead ? esc(i.bead.id) : ''}: ${esc(i.done!)}</span></summary>${itemHtml(i)}</details>`).join('\n')}
<h2>Other folders, no review asked (${other.length})</h2>
${other.map((f) => `<details><summary>${esc(f.name)}</summary><section>${folderHtml(f)}</section></details>`).join('\n')}`, generated);
}
