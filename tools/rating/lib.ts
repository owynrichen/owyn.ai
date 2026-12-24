// Owyn's blind A/B rating (owyn-9ah.66; docs/art/realism-loop.md "Owyn's ratings"): pair selection, the page, and the
// maths on the answers. It works from file names and run metadata only: it must never open or decode a render, which
// can show Owyn's face.
import { CHECKS, evaluate, perceptualChecks, type Check } from '../likeness/checklist.ts';

export const TOPICS = [
  { id: 'like', ask: 'Which looks more like you?' },
  { id: 'real', ask: 'Which looks more like a photograph of a real person?' },
  { id: 'skin', ask: 'Which skin looks more real? (pores, colour, shine)' },
  { id: 'beard', ask: 'Which beard looks more like separate hairs with depth, not paint or felt?' },
  { id: 'edge', ask: 'Which edge between beard and skin looks more natural?' },
  { id: 'eyes', ask: 'Which eyes look more real?' },
] as const;
export type Topic = (typeof TOPICS)[number]['id'];
const isTopic = (s: string): s is Topic => TOPICS.some((t) => t.id === s);

export type Run = { id: string; head: string; glbSha256: string; shading: string; renderer: string };
/** `a` and `b` index `runs`; `flip` puts b on the left; `of` = the pair this one repeats. */
export type Pair = { a: number; b: number; view: string; flip: boolean; of?: number };
export type Session = { session: string; date: string; topics: Topic[]; runs: Run[]; pairs: Pair[] };

/** The views every run has, each with one file name (in the runs' work/ folders) that they all have, so both sides of a
 * pair are rendered the same way: the sharper realism render when all have it, else the suite's. */
export function viewsOf(runs: string[][]): Map<string, string> {
  const have = runs.map((files) => new Set(files));
  const out = new Map<string, string>();
  const add = (view: string, ...names: string[]) => {
    const f = names.find((n) => have.every((h) => h.has(n)));
    if (f) out.set(view, f);
  };
  add('front', 'real-front_rgb.png', 'model_0.png');
  add('yaw30', 'model_30.png');
  add('yaw-30', 'model_-30.png');
  add('open', 'open-jawOpen50_render.png');
  for (const f of [...(runs[0] ?? [])].sort()) {
    const id = f.match(/^([0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12})_render\.png$/i)?.[1];
    if (id) add(`photo:${id}`, `real-${id}_rgb.png`, f);
  }
  return out;
}

/** `--views` takes view names or the groups front, q34, open and photos. */
export function selectViews(common: string[], wanted: string[]): string[] {
  const group = (v: string) => (v.startsWith('photo:') ? 'photos' : v.startsWith('yaw') ? 'q34' : v);
  return common.filter((v) => wanted.includes(v) || wanted.includes(group(v)));
}

export function shuffle<T>(list: T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** `count` screens: every combination of runs gets an equal share of the views, about 15 % come back later with the sides
 * swapped (to measure Owyn's own consistency). */
export function makePairs(runs: number, views: string[], count: number, random: () => number): Pair[] {
  const combos: [number, number][] = [];
  for (let a = 0; a < runs; a++) for (let b = a + 1; b < runs; b++) combos.push([a, b]);
  const decks = shuffle(combos, random).map(([a, b]) => {
    const first = random() < 0.5;
    return shuffle(views, random).map((view, i): Pair => ({ a, b, view, flip: first !== (i % 2 === 1) }));
  });
  const all = views.flatMap((_, i) => decks.map((d) => d[i]!));
  const repeats = Math.min(Math.round(count * 0.15), all.length);
  const unique = shuffle(all.slice(0, Math.max(1, count - repeats)), random);
  const out = [...unique];
  for (const p of shuffle(unique, random).slice(0, repeats)) {
    const at = out.indexOf(p);
    const from = Math.min(out.length, at + 6);
    const to = from + Math.floor(random() * (out.length - from + 1));
    // inserting before an earlier repeat would shift the indices that `of` points at
    out.splice(to, 0, { ...p, flip: !p.flip, of: -1 - unique.indexOf(p) });
  }
  const index = (u: number) => out.indexOf(unique[u]!);
  return out.map((p) => (p.of === undefined ? p : { ...p, of: index(-1 - p.of) }));
}

/** The page's download: screen index -> topic -> -2 (left clearly) .. 2 (right clearly). Anything else is dropped. */
export type Export = { session: string; answers: Record<string, Record<string, number>> };

/** One answer: `v` > 0 prefers head b. Numbers and ids only. */
export type Answer = { p: number; a: string; b: string; view: string; q: Topic; v: number; left: 'a' | 'b'; of?: number };
export type Rating = { session: string; date: string; runs: Run[]; answers: Answer[] };

export const headKey = (r: Run) => `${r.head}@${r.glbSha256.slice(0, 8)}`;

export function toRating(s: Session, answers: Export['answers']): Rating {
  const out: Answer[] = [];
  s.pairs.forEach((p, i) => {
    for (const [q, raw] of Object.entries(answers[String(i)] ?? {})) {
      if (!isTopic(q) || !Number.isInteger(raw) || Math.abs(raw) > 2) continue;
      out.push({ p: i, a: s.runs[p.a]!.id, b: s.runs[p.b]!.id, view: p.view, q, v: (p.flip ? -raw : raw) || 0, left: p.flip ? 'b' : 'a', ...(p.of === undefined ? {} : { of: p.of }) });
    }
  });
  return { session: s.session, date: s.date, runs: s.runs, answers: out };
}

export type Score = { head: string; score: number; n: number; wins: number; losses: number; ties: number };

/** Bradley-Terry per topic. An answer is a fractional win (clearly 1, slightly 0.75, can't tell 0.5). Every head also has
 * a half win and half loss against a virtual average head, so an unbeaten one stays finite. The score is in log-odds,
 * centred on 0: 1.0 = preferred about 73 % of the time over an average head. */
export function scores(ratings: Rating[]): Partial<Record<Topic, Score[]>> {
  const out: Partial<Record<Topic, Score[]>> = {};
  for (const { id: topic } of TOPICS) {
    const rows = new Map<string, Omit<Score, 'score' | 'head'>>();
    const games: [string, string, number][] = [];
    for (const r of ratings) {
      const key = new Map(r.runs.map((x) => [x.id, headKey(x)]));
      for (const x of r.answers) {
        if (x.q !== topic) continue;
        const a = key.get(x.a)!, b = key.get(x.b)!;
        games.push([a, b, 0.5 - x.v / 4]);
        for (const [h, v] of [[a, -x.v], [b, x.v]] as const) {
          const row = rows.get(h) ?? { n: 0, wins: 0, losses: 0, ties: 0 };
          row.n++;
          row[v > 0 ? 'wins' : v < 0 ? 'losses' : 'ties']++;
          rows.set(h, row);
        }
      }
    }
    if (!games.length) continue;
    let p = new Map([...rows.keys()].map((h) => [h, 1]));
    for (let it = 0; it < 500; it++) {
      const next = new Map<string, number>();
      for (const h of rows.keys()) {
        let wins = 0.5, denom = 1 / (p.get(h)! + 1);
        for (const [a, b, y] of games) {
          if (a !== h && b !== h) continue;
          wins += a === h ? y : 1 - y;
          denom += 1 / (p.get(a)! + p.get(b)!);
        }
        next.set(h, wins / denom);
      }
      const g = Math.exp([...next.values()].reduce((s, v) => s + Math.log(v), 0) / next.size);
      p = new Map([...next].map(([h, v]) => [h, v / g]));
    }
    out[topic] = [...rows].map(([head, row]) => ({ head, score: Math.log(p.get(head)!), ...row })).sort((a, b) => b.score - a.score);
  }
  return out;
}

/** Owyn against himself on repeated screens: how often the same head (or "can't tell") comes back. */
export function consistency(ratings: Rating[]): { n: number; same: number } {
  let n = 0, same = 0;
  for (const r of ratings) {
    const at = new Map(r.answers.map((x) => [`${x.p} ${x.q}`, x.v]));
    for (const x of r.answers) {
      const first = x.of === undefined ? undefined : at.get(`${x.of} ${x.q}`);
      if (first === undefined) continue;
      n++;
      if (Math.sign(first) === Math.sign(x.v)) same++;
    }
  }
  return { n, same };
}

export type Metrics = { values: Record<string, number>; spread: Record<string, number[] | number> };

const RELEVANT: Record<Topic, RegExp> = {
  like: /^(shape\.|perc\.dists\.face)/,
  real: /./,
  skin: /^(skin\.|perc\.\w+\.(skin|cheek)|hist\.cheek)/,
  beard: /^(beard\.|perc\.\w+\.beard|hist\.(jaw|moustache))/,
  edge: /^beard\.(edge|contact)/,
  eyes: /^(eyes\.|perc\.lpips\.eyes)/,
};

/** Lower is better: distance from the target (0 for two-sided log ratios), or outside the range. */
function badness(c: Check, v: number): number {
  if (c.min !== undefined && c.max !== undefined) return c.min < 0 ? Math.abs(v) : Math.max(c.min - v, v - c.max, 0);
  return c.max !== undefined ? v : -v;
}

export type Agreement = { q: Topic; check: string; n: number; agree: number };

/** For each metric: how often it prefers the head Owyn preferred, over his decided answers where the two runs differ by
 * more than twice the metric's noise. `metrics` is by run id. */
export function agreement(ratings: Rating[], metrics: Map<string, Metrics>): Agreement[] {
  const spread = [...metrics.values()].find((m) => Object.keys(m.spread).length)?.spread ?? {};
  const checks = [...CHECKS, ...perceptualChecks(spread)];
  const rows = new Map([...metrics].map(([id, m]) => [id, evaluate([m.values], checks)]));
  const out = new Map<string, Agreement>();
  for (const r of ratings) {
    for (const x of r.answers) {
      const a = rows.get(x.a), b = rows.get(x.b);
      if (!x.v || !a || !b) continue;
      checks.forEach((c, i) => {
        if (!RELEVANT[x.q].test(c.id)) return;
        const va = a[i]!.value, vb = b[i]!.value;
        if (va === null || vb === null || Math.abs(va - vb) <= 2 * (c.noise ?? 0)) return;
        const d = badness(c, va) - badness(c, vb);
        if (!d) return;
        const row = out.get(`${x.q} ${c.id}`) ?? { q: x.q, check: c.id, n: 0, agree: 0 };
        row.n++;
        if (Math.sign(d) === Math.sign(x.v)) row.agree++;
        out.set(`${x.q} ${c.id}`, row);
      });
    }
  }
  return [...out.values()];
}

const STYLE = `
body{margin:0;padding:8px 12px;background:#161616;color:#ddd;font:15px/1.4 system-ui,sans-serif;height:100vh;box-sizing:border-box;display:flex;flex-direction:column;gap:8px}
header{display:flex;gap:12px;align-items:center} progress{flex:1}
#pair{flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:8px}
#pair div{overflow:hidden;background:#000;cursor:zoom-in} #pair img{width:100%;height:100%;object-fit:contain;display:block}
ol{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:1fr 1fr;gap:2px 16px}
li{padding:2px 6px;border-radius:4px;cursor:pointer;color:#999;display:flex;justify-content:space-between;gap:8px} li.on{background:#2a3550;color:#fff}
#scale{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}
button{font:inherit;background:#262626;color:#ddd;border:1px solid #444;border-radius:6px;padding:6px 10px;cursor:pointer} button.on{border-color:#8ab4f8;background:#2a3550}
.muted{color:#888;font-size:13px}`;

const SCRIPT = `
const D = JSON.parse(document.getElementById('data').textContent), key = 'owyn-rating-' + D.session;
const LABELS = ['Left, clearly', 'Left, slightly', "Same / can't tell", 'Right, slightly', 'Right, clearly'];
let answers = {};
try { answers = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
const total = D.pairs.length * D.topics.length;
const got = () => Object.values(answers).reduce((n, a) => n + Object.keys(a).length, 0);
let at = 0;
const done = (i) => D.topics.every((t) => answers[i]?.[t.id] !== undefined);
const firstOpen = () => { for (let i = 0; i < D.pairs.length; i++) for (let t = 0; t < D.topics.length; t++) if (answers[i]?.[D.topics[t].id] === undefined) return i * D.topics.length + t; return total - 1; };
const $ = (id) => document.getElementById(id);
const boxes = [...document.querySelectorAll('#pair div')];
function zoom(z, e, box) {
  const r = box.getBoundingClientRect();
  for (const b of boxes) {
    const img = b.firstElementChild;
    img.style.transform = z ? 'scale(3)' : '';
    if (z) img.style.transformOrigin = ((e.clientX - r.left) / r.width * 100) + '% ' + ((e.clientY - r.top) / r.height * 100) + '%';
  }
}
let zoomed = false;
for (const b of boxes) {
  b.addEventListener('click', (e) => zoom(zoomed = !zoomed, e, b));
  b.addEventListener('mousemove', (e) => { if (zoomed) zoom(true, e, b); });
}
function show() {
  const i = Math.floor(at / D.topics.length), t = D.topics[at % D.topics.length], pair = D.pairs[i];
  boxes.forEach((b, side) => { const img = b.firstElementChild; if (img.getAttribute('src') !== pair[side]) { img.src = pair[side]; img.style.transform = ''; zoomed = false; } });
  $('where').textContent = 'Pair ' + (i + 1) + ' of ' + D.pairs.length;
  $('bar').value = got();
  $('topics').replaceChildren(...D.topics.map((x, n) => {
    const li = document.createElement('li'), v = answers[i]?.[x.id];
    li.className = x === t ? 'on' : '';
    li.append(x.ask, Object.assign(document.createElement('span'), { textContent: v === undefined ? '' : LABELS[v + 2] }));
    li.onclick = () => { at = i * D.topics.length + n; show(); };
    return li;
  }));
  [...$('scale').children].forEach((b, n) => b.classList.toggle('on', answers[i]?.[t.id] === n - 2));
  $('status').textContent = got() === total ? 'All answered. Press "Download answers".' : got() + ' of ' + total + ' answered';
}
function answer(v) {
  const i = Math.floor(at / D.topics.length), t = D.topics[at % D.topics.length];
  (answers[i] ||= {})[t.id] = v;
  try { localStorage.setItem(key, JSON.stringify(answers)); } catch {}
  if (at < total - 1) at++;
  show();
}
function save() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ session: D.session, answers })], { type: 'application/json' }));
  a.download = 'rating-' + D.session + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
LABELS.forEach((label, n) => $('scale').append(Object.assign(document.createElement('button'), { textContent: (n + 1) + '  ' + label, onclick: (e) => { e.target.blur(); answer(n - 2); } })));
$('save').onclick = (e) => { e.target.blur(); save(); };
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const n = '12345'.indexOf(e.key);
  if (n >= 0) answer(n - 2);
  else if (e.key === 'ArrowLeft') answer(e.shiftKey ? -2 : -1);
  else if (e.key === 'ArrowRight') answer(e.shiftKey ? 2 : 1);
  else if (e.key === ' ' || e.key === 'ArrowDown') answer(0);
  else if (e.key === 'Backspace' || e.key === 'ArrowUp') { at = Math.max(0, at - 1); show(); }
  else return;
  e.preventDefault();
});
at = firstOpen();
show();`;

/** The sheet. `images[i]` = the left and right file of screen i; nothing in the page says which head is which. */
export function page(s: Session, images: [string, string][]): string {
  const data = { session: s.session, topics: TOPICS.filter((t) => s.topics.includes(t.id)), pairs: images };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<meta name="referrer" content="no-referrer"><title>owyn.ai rating ${s.session}</title><style>${STYLE}</style></head><body>
<header><strong id="where"></strong><progress id="bar" max="${images.length * data.topics.length}" value="0"></progress><span id="status"></span><button id="save">Download answers</button></header>
<div id="pair"><div><img alt="left"></div><div><img alt="right"></div></div>
<ol id="topics"></ol>
<div id="scale"></div>
<div class="muted">Keys: 1-5, or ← → (with Shift: clearly), space = can't tell, Backspace = back. Click a picture to zoom both. Answers are kept in this browser; download them when you finish or stop.</div>
<script type="application/json" id="data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
<script>${SCRIPT}</script>
</body></html>
`;
}
