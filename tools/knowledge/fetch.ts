// Refreshes Owyn's public knowledge corpus (data/knowledge/*.md) and its embedding index (data/knowledge/index.json).
// Public sources only, each cited by URL with the fetch date in front-matter; robots.txt is checked before every
// fetch. owynrichen.com pages are read from the site's public source repo (it can be ahead of the live site). No private or Instagram content. docs/architecture/knowledge.md describes the design.
//   npx tsx tools/knowledge/fetch.ts            # fetch the sources, then rebuild the index
//   npx tsx tools/knowledge/fetch.ts --fetch    # sources only (no Cloudflare credentials needed)
//   npx tsx tools/knowledge/fetch.ts --index    # rebuild the index from the existing .md files
// The index step embeds every chunk with Workers AI (KNOWLEDGE_EMBED_MODEL, default @cf/baai/bge-m3) and needs
// CF_ACCOUNT_ID and CF_API_TOKEN in the environment (e.g. decrypted from the SOPS secret in memory, never on disk).
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chunkDocument, parseDoc } from '../../server/src/knowledge/corpus.ts';
import { WorkersAiEmbedder } from '../../server/src/knowledge/embed.ts';

const DIR = 'data/knowledge';
const UA = 'owyn.ai-knowledge/1.0 (+https://owyn.ai)';
const today = new Date().toISOString().slice(0, 10);

type Source = {
  id: string;
  url: string;
  /** a Markdown file in the owynrichen.com repo: fetched from there (only if published) instead of `url` */
  repoPath?: string;
  title: string;
  kind: 'own-writing' | 'talk' | 'music' | 'code';
  /** keep only the text between these markers (third-party pages: the part about Owyn or his group) */
  start?: string;
  end?: string;
  /** transcribed by hand (the site blocks scripts): the file is kept as is */
  manual?: boolean;
  /** lines to leave out (e.g. family members mentioned in passing: the persona keeps family private) */
  drop?: RegExp;
  /** a line written ahead of the extracted text: what the source is and how it relates to Owyn */
  note?: string;
};

const SITE_REPO = 'owynrichen/owynrichen.com';
const sitePage = (id: string, repoPath: string, title: string, extra: Partial<Source> = {}): Source => ({
  id,
  url: `https://github.com/${SITE_REPO}/blob/main/${repoPath}`,
  repoPath,
  title,
  kind: 'own-writing',
  ...extra,
});
const SOURCES: Source[] = [
  sitePage('resume', 'content/pages/resume.md', 'Resume (owynrichen.com)'),
  sitePage('leadership-musings', 'content/leadership.md', 'Leadership Musings (Jan 2025)'),
  sitePage('planes-around-the-world', 'content/planes_around_the_earth.md', 'Planes Around the World'),
  sitePage('deepfaking-voice', 'content/deepfaking_my_voice.md', 'Deepfaking My Voice', { drop: /\bmom\b|\bmother\b/i }),
  sitePage('musings-is-an-excuse', 'content/post.md', "Owyn's Musings is an Excuse"),
  {
    id: 'google-io-2008-listing',
    url: 'http://gearsblog.blogspot.com/2008/05/new-gears-and-ajax-sessions-posted-for.html',
    title: 'Google I/O 2008 session listing (Gears API Blog)',
    kind: 'talk',
    start: 'Gears and MySpace',
    end: 'adding search to their mail system.',
    note: "Google's Gears team blog listing Owyn's Google I/O 2008 session (May 28-29, 2008).",
  },
  {
    id: 'google-io-2008-launch',
    url: 'http://gearsblog.blogspot.com/2008/05/myspace-message-center-is-now-searching.html',
    title: 'MySpace Message Center is now searching with Gears (Gears API Blog)',
    kind: 'talk',
    start: 'MySpace announced',
    end: 'else they come up with!',
    note: "Google's Gears team blog post from the day of Owyn's Google I/O 2008 talk, describing what MySpace built.",
  },
  {
    // written by hand from the video's captions (YouTube blocks scripted fetches)
    id: 'reinvent-2016-nike-plus-metrics',
    url: 'https://www.youtube.com/watch?v=-LiQCpPj8RM',
    title: 'AWS re:Invent 2016 talk, ARC311: the Nike+ platform and billions of metrics a day',
    kind: 'talk',
    manual: true,
  },
  {
    id: 'discogs-posanegavybe',
    url: 'https://www.discogs.com/release/3298781',
    title: 'Proz and Conz: Posanegavybe (Discogs release page)',
    kind: 'music',
    start: 'Label',
    end: 'Barcode and Other Identifiers',
    note: "Discogs listing for Proz and Conz's first album. Owyn produced for the group as a teenager; this page does not list credits.",
  },
  {
    // Bandcamp serves scripts a bot check instead of the page, so this one is transcribed by hand from the public
    // pages (not overwritten here); refresh it by hand when the discography changes.
    id: 'bandcamp-xennedys',
    url: 'https://thexennedys.bandcamp.com/music',
    title: 'The Xennedys (formerly Proz and Conz): discography on Bandcamp',
    kind: 'music',
    manual: true,
  },
  {
    id: 'portland-observer-2018',
    url: 'https://oregonnews.uoregon.edu/lccn/sn83025151/2018-12-26/ed-1/seq-15/ocr/',
    title: 'Portland Observer, Dec 26 2018, p. 15 (excerpt about Proz and Conz)',
    kind: 'music',
    start: 'in 1999 joined',
    end: 'rap legend Jay-Z.',
    note: 'An article about a former Proz and Conz member (the rapper 3rd Twin); only the paragraph about the group is kept. It does not mention Owyn.',
  },
];

/** robots.txt "User-agent: *" Disallow prefixes for an origin (missing or non-text robots.txt = allowed) */
const robotsCache = new Map<string, string[]>();
async function allowed(url: string): Promise<boolean> {
  const u = new URL(url);
  if (!robotsCache.has(u.origin)) {
    let rules: string[] = [];
    try {
      const r = await fetch(`${u.origin}/robots.txt`, { headers: { 'user-agent': UA } });
      const body = r.ok ? await r.text() : '';
      if (!/^\s*</.test(body)) {
        let star = false;
        for (const line of body.split('\n')) {
          const [k, ...rest] = line.split(':');
          const v = rest.join(':').trim();
          if (/^user-agent$/i.test(k!.trim())) star = v === '*';
          else if (star && /^disallow$/i.test(k!.trim()) && v) rules.push(v);
        }
      }
    } catch {
      rules = [];
    }
    robotsCache.set(u.origin, rules);
  }
  const path = u.pathname + u.search;
  return !robotsCache.get(u.origin)!.some((rule) => {
    const re = new RegExp('^' + rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    return re.test(path);
  });
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…' };
const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(parseInt(e.slice(1).replace(/^x/i, ''), /^#x/i.test(e) ? 16 : 10)) : (ENTITIES[e.toLowerCase()] ?? m)));

/** HTML to plain Markdown-ish text: headings, paragraphs and list items kept, everything else stripped */
export function htmlToText(html: string): string {
  let h = html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ');
  // the page's main region (site headers, navigation and footers outside it are dropped)
  h = h.match(/<main\b[\s\S]*<\/main>/i)?.[0] ?? h.match(/<article\b[\s\S]*<\/article>/i)?.[0] ?? h.match(/<body\b[\s\S]*<\/body>/i)?.[0] ?? h;
  h = h.replace(/<(nav|footer|form)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<h([1-6])\b[^>]*>/gi, (_m, n: string) => `\n\n${'#'.repeat(Number(n))} `)
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(p|div|section|tr|br|pre|blockquote|table|ul|ol|td|th|dd|dt)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decode(h)
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** A Pelican Markdown page: header and embedded HTML removed, code blocks kept. Throws unless it is published. */
function pelicanToText(md: string): string {
  const [header = '', ...rest] = md.replace(/\r/g, '').split('\n\n');
  if (!/^Status:\s*published\s*$/im.test(header)) throw new Error('not published');
  return rest
    .join('\n\n')
    // diagram sources and the table-of-contents marker are not writing
    .replace(/~~~[\s\S]*?~~~|^\[TOC\]$/gm, '')
    .split(/(```[\s\S]*?```)/)
    .map((part, i) =>
      i % 2
        ? part
        : decode(
            part
              .replace(/<!--[\s\S]*?-->/g, '')
              .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
              .replace(/<\/?[a-z][^>]*>/gi, '')
              .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
              .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'),
          ).replace(/^[ \t]+$/gm, ''),
    )
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function excerpt(text: string, s: Source): string {
  let t = text;
  if (s.start) {
    const i = t.indexOf(s.start);
    if (i < 0) throw new Error(`${s.id}: start marker not found`);
    t = t.slice(i);
  }
  if (s.end) {
    const j = t.indexOf(s.end);
    if (j < 0) throw new Error(`${s.id}: end marker not found`);
    t = t.slice(0, j + s.end.length);
  }
  // Bandcamp/Discogs chrome
  return t
    .split('\n')
    .filter((l) => !/^(-\s*)?(buy track|info|download|Share \/ Embed|Send as Gift|Purchasable with gift card|Buy Digital Album.*|Streaming \+ Download|Includes high-quality download.*|Download available in.*|Digital (Album|Track))$/i.test(l))
    .join('\n')
    .replace(/^(?:#+ )?([^\n]{1,30}:|\d{1,2})\n+([^\n]+)/gm, (_m, a: string, b: string) => (/^\d+$/.test(a) ? `${a}. ${b}` : `${a} ${b}`))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const frontMatter = (o: Record<string, string>) => `---\n${Object.entries(o).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n\n`;

async function fetchSources() {
  await mkdir(DIR, { recursive: true });
  for (const s of SOURCES) {
    if (s.manual) continue;
    const url = s.repoPath ? `https://raw.githubusercontent.com/${SITE_REPO}/main/${s.repoPath}` : s.url;
    if (!(await allowed(url))) {
      console.warn(`skip ${s.id}: disallowed by robots.txt`);
      continue;
    }
    let r: Response;
    let raw: string;
    try {
      r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'follow' });
      raw = await r.text();
    } catch (err) {
      console.warn(`skip ${s.id}: fetch failed (${err instanceof Error ? err.message : err})`);
      continue;
    }
    if (!r.ok) {
      console.warn(`skip ${s.id}: HTTP ${r.status}`);
      continue;
    }
    let body: string;
    try {
      const text = s.repoPath
        ? pelicanToText(raw)
        : /<pre\b/i.test(raw) && s.url.includes('/ocr/')
          ? decode(raw.match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/i)?.[1] ?? '').replace(/-\n/g, '').replace(/\n/g, ' ')
          : htmlToText(raw);
      body = s.repoPath ? text : excerpt(text, s);
      if (s.drop) body = body.split('\n').filter((l) => !s.drop!.test(l)).join('\n');
    } catch (err) {
      // the page changed: keep the previous copy and say so
      console.warn(`skip ${s.id}: ${err instanceof Error ? err.message : err}`);
      continue;
    }
    const md = frontMatter({ title: s.title, source: s.url, fetched: today, kind: s.kind }) + (s.note ? `> ${s.note}\n\n` : '') + body + '\n';
    await writeFile(join(DIR, `${s.id}.md`), md);
    console.log(`${s.id}: ${body.length} chars`);
  }
  try {
    await fetchGithub();
  } catch (err) {
    console.warn(`skip github: fetch failed (${err instanceof Error ? err.message : err})`);
  }
}

/** his public, non-fork GitHub repositories: name, description and the README's opening (public text only) */
async function fetchGithub() {
  const url = 'https://api.github.com/users/owynrichen/repos?per_page=100&sort=updated';
  const repos = (await (await fetch(url, { headers: { 'user-agent': UA, accept: 'application/vnd.github+json' } })).json()) as Array<{ name: string; fork: boolean; description: string | null; html_url: string; pushed_at: string; language: string | null }>;
  const out: string[] = [];
  for (const r of repos.filter((x) => !x.fork && !['test'].includes(x.name))) {
    let readme = '';
    try {
      const res = await fetch(`https://raw.githubusercontent.com/owynrichen/${r.name}/HEAD/README.md`, { headers: { 'user-agent': UA } });
      if (res.ok) {
        readme = (await res.text())
          .replace(/```[\s\S]*?```/g, '')
          .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
          .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
          .replace(/<(https?:[^>]+)>/g, '$1')
          .replace(/<[^>]+>/g, '')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        // the opening only (what the project is): up to the first setup/build section, without tables, bare links and
        // agent instructions
        readme = readme
          .split(/\n#+\s*(?:setup|install|installation|local dev|building|getting started|usage|agent usage|development)\b|\n(?:setup|agent usage)\n/i)[0]!
          .split('\n')
          .filter((l) => !/^\s*(\||https?:\/\/|=+\s*$|-{3,}\s*$|or for a )/i.test(l))
          .join('\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim()
          .slice(0, 700);
      }
    } catch (err) {
      console.warn(`skip ${r.name} README: fetch failed (${err instanceof Error ? err.message : err})`);
    }
    out.push(`## ${r.name}\n\nRepository: ${r.html_url} (last push ${r.pushed_at.slice(0, 10)}${r.language ? `, ${r.language}` : ''})${r.description ? `\nDescription: ${r.description}` : ''}${readme ? `\n\n${readme}` : ''}`);
  }
  const md = frontMatter({ title: "Owyn's public GitHub repositories", source: 'https://github.com/owynrichen', fetched: today, kind: 'code' }) + "> Owyn's own (non-fork) public repositories on GitHub, with each README's opening.\n\n" + out.join('\n\n') + '\n';
  await writeFile(join(DIR, 'github.md'), md);
  console.log(`github: ${out.length} repos`);
}

async function buildIndex() {
  const accountId = process.env.CF_ACCOUNT_ID ?? '';
  const apiKey = process.env.CF_API_TOKEN ?? '';
  if (!accountId || !apiKey) throw new Error('CF_ACCOUNT_ID and CF_API_TOKEN are needed to build the index');
  const model = process.env.KNOWLEDGE_EMBED_MODEL ?? '@cf/baai/bge-m3';
  const embedder = new WorkersAiEmbedder({ accountId, apiKey, model });
  const files = (await readdir(DIR)).filter((f) => f.endsWith('.md')).sort();
  const chunks = [];
  for (const f of files) chunks.push(...chunkDocument(parseDoc(f.replace(/\.md$/, ''), await readFile(join(DIR, f), 'utf8'))));
  const vectors: number[][] = [];
  let tokens = 0;
  for (let i = 0; i < chunks.length; i += 20) {
    const r = await embedder.embed(chunks.slice(i, i + 20).map((c) => c.embedText), AbortSignal.timeout(30_000));
    vectors.push(...r.vectors);
    tokens += r.tokens;
  }
  const index = {
    model,
    built: new Date().toISOString(),
    dims: vectors[0]!.length,
    chunks: chunks.map((c, i) => ({ id: c.id, doc: c.doc, title: c.title, source: c.source, fetched: c.fetched, text: c.text, v: Buffer.from(new Float32Array(vectors[i]!).buffer).toString('base64') })),
  };
  await writeFile(join(DIR, 'index.json'), JSON.stringify(index) + '\n');
  console.log(`index: ${files.length} documents, ${chunks.length} chunks, ${index.dims} dims, ~${tokens} tokens embedded`);
}

const args = process.argv.slice(2);
if (!args.includes('--index')) await fetchSources();
if (!args.includes('--fetch')) await buildIndex();
