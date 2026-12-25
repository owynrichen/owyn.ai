// The news tool's sources (NEWS_PROVIDERS, docs/architecture/tools.md, "News"): publishers' RSS/Atom feeds (rss), the
// GDELT DOC 2.0 API (gdelt) and the configured search provider's news category (searxng / search). All free and
// keyless. Everything returned is untrusted text: search.ts cleans it before the model sees it.
import { readFileSync } from 'node:fs';
import type { SearchHit, SearchProvider } from './search.ts';
import { sourceName } from './searxng.ts';

export const NEWS_USER_AGENT = 'OwynAI-News/1.0 (+https://owyn.ai; non-commercial personal site)';

export type Feed = { source: string; category: string; url: string };
export type NewsItem = { title: string; url: string; summary: string; source: string; time?: number; category: string; rank: number };

const HOUR = 3_600_000;

export function loadFeeds(file: string): Feed[] {
  const { feeds } = JSON.parse(readFileSync(file, 'utf8')) as { feeds: Feed[] };
  return feeds.filter((f) => f.source && f.url.startsWith('https://'));
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '-', ndash: '-', hellip: '...', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"' };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? m;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
  });

/** markup removed, in one pass: a `<` with no `>` after it stays */
function stripTags(s: string): string {
  let out = '';
  let at = 0;
  for (let lt = s.indexOf('<'); lt >= 0; lt = s.indexOf('<', at)) {
    const gt = s.indexOf('>', lt + 1);
    if (gt < 0) break;
    out += `${s.slice(at, lt)} `;
    at = gt + 1;
  }
  return out + s.slice(at);
}

/** element content as plain text: entities decoded, markup (also escaped markup) removed */
const plain = (raw: string) => decode(stripTags(decode(raw))).replace(/\s+/g, ' ').trim();

/** caps on what a feed can make us hold: characters per field, and of one tag's attributes */
const FIELD_CHARS = 20_000;
const ATTRIBUTE_CHARS = 4_000;
const TITLE_CHARS = 300;

/** by preference within each group */
const DATES = ['pubdate', 'published', 'dc:date', 'updated'];
const SUMMARIES = ['description', 'summary', 'content:encoded', 'content'];
const FIELDS = new Set(['title', 'link', ...DATES, ...SUMMARIES]);

/** every match consumes its name, so this stays linear */
const ATTRIBUTE = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;

function attributes(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of tag.slice(0, ATTRIBUTE_CHARS).matchAll(ATTRIBUTE)) out.set(m[1]!.toLowerCase(), m[2] ?? m[3] ?? '');
  return out;
}

/** the `>` that ends the tag opened before `from`, skipping quoted attribute values; -1 if it never ends */
function tagEnd(xml: string, from: number): number {
  let quote = '';
  let last = '';
  for (let i = from; i < xml.length; i++) {
    const c = xml[i]!;
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '>') return i;
    // a quote opens a value only after `=`, so a stray apostrophe can't swallow the document
    else if ((c === '"' || c === "'") && last === '=') quote = c;
    if (c > ' ') last = c;
  }
  return -1;
}

type Entry = { fields: Map<string, string>; href?: string };

/**
 * The <item>/<entry> elements of a feed. One forward pass over the text, no backtracking: a feed is untrusted input and
 * the server is one thread. No DTD is read and only the predefined and numeric entities are decoded.
 */
function* entries(xml: string): Generator<Entry> {
  const name = /(\/?)([A-Za-z_][\w.:-]*)/y;
  let entry: (Entry & { tag: string }) | undefined;
  /** the field being read, and how many elements of the same name are open inside it */
  let field = '';
  let depth = 0;
  let text = '';
  const add = (s: string) => {
    if (field && text.length < FIELD_CHARS) text += s.slice(0, FIELD_CHARS - text.length);
  };
  const keep = () => {
    if (field && !entry!.fields.has(field)) entry!.fields.set(field, text);
    field = '';
  };
  for (let at = 0; at < xml.length; ) {
    const lt = xml.indexOf('<', at);
    if (field) add(xml.slice(at, lt < 0 ? undefined : lt));
    if (lt < 0) break;
    const skip = xml.startsWith('<!--', lt) ? ['<!--', '-->'] : xml.startsWith('<![CDATA[', lt) ? ['<![CDATA[', ']]>'] : undefined;
    if (skip) {
      const end = xml.indexOf(skip[1]!, lt + skip[0]!.length);
      if (end < 0) break;
      if (skip[0] === '<![CDATA[') add(xml.slice(lt + skip[0].length, end));
      at = end + 3;
      continue;
    }
    name.lastIndex = lt + 1;
    const m = name.exec(xml);
    if (!m && !/[!?/]/.test(xml[lt + 1] ?? '')) {
      add('<');
      at = lt + 1;
      continue;
    }
    const gt = tagEnd(xml, lt + 1);
    if (gt < 0) break;
    at = gt + 1;
    if (!m) continue;
    const closing = !!m[1];
    const tag = m[2]!.toLowerCase();
    const empty = xml[gt - 1] === '/';
    if (!entry) {
      if (!closing && !empty && (tag === 'item' || tag === 'entry')) entry = { tag, fields: new Map() };
      continue;
    }
    if (closing && tag === entry.tag) {
      keep();
      yield entry;
      entry = undefined;
      continue;
    }
    if (!closing && tag === 'link' && entry.href === undefined) {
      const a = attributes(xml.slice(lt + 1 + m[0].length, gt));
      if (a.get('href') && (a.get('rel') ?? 'alternate') === 'alternate') entry.href = a.get('href');
    }
    if (field) {
      if (tag === field && !empty) depth += closing ? -1 : 1;
      if (!depth) keep();
      else add(' ');
    } else if (!closing && !empty && FIELDS.has(tag)) {
      field = tag;
      depth = 1;
      text = '';
    }
  }
}

/** RSS 2.0, RSS 1.0 (RDF) and Atom items; entries without a title or an https link are skipped */
export function parseFeed(xml: string, feed: Feed, max = 60): NewsItem[] {
  const out: NewsItem[] = [];
  for (const { fields, href } of entries(xml)) {
    const first = (names: string[]) => names.map((n) => fields.get(n)).find((v) => v !== undefined) ?? '';
    const title = plain(first(['title'])).slice(0, TITLE_CHARS);
    const url = plain(first(['link']) || (href ?? ''));
    if (!title || !url.startsWith('https://')) continue;
    const time = Date.parse(plain(first(DATES)));
    const summary = plain(first(SUMMARIES)).slice(0, 600);
    out.push({ title, url, summary, source: feed.source, category: feed.category, rank: out.length, ...(Number.isFinite(time) ? { time } : {}) });
    if (out.length >= max) break;
  }
  return out;
}

/** the body as text, abandoned as soon as it passes maxBytes */
async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const decoder = new TextDecoder();
  let size = 0;
  let body = '';
  const reader = res.body?.getReader();
  for (let r = await reader?.read(); r && !r.done; r = await reader!.read()) {
    size += r.value.byteLength;
    if (size > maxBytes) {
      void reader!.cancel().catch(() => {});
      throw new Error('feed too large');
    }
    body += decoder.decode(r.value, { stream: true });
  }
  return body + decoder.decode();
}

type FeedState = { at: number; items: NewsItem[]; etag?: string; modified?: string; pending?: Promise<void> };

/** Feeds cached in memory: refreshed every ttlMs with a conditional GET; a stale copy answers while it refreshes. */
export class FeedReader {
  private state = new Map<string, FeedState>();

  constructor(
    readonly feeds: Feed[],
    private o: { ttlMs?: number; staleMs?: number; timeoutMs?: number; maxBytes?: number } = {},
    private fetchImpl: typeof fetch = fetch,
    private now: () => number = Date.now,
  ) {}

  async items(signal?: AbortSignal): Promise<NewsItem[]> {
    const waiting: Promise<void>[] = [];
    for (const feed of this.feeds) {
      const s = this.state.get(feed.url);
      const age = s ? this.now() - s.at : Infinity;
      if (age < (this.o.ttlMs ?? 12 * 60_000)) continue;
      const refresh = this.refresh(feed);
      if (!s?.items.length || age > (this.o.staleMs ?? 3 * HOUR)) waiting.push(refresh);
    }
    if (waiting.length) await untilAbort(Promise.all(waiting), signal);
    return this.feeds.flatMap((f) => this.state.get(f.url)?.items ?? []);
  }

  private refresh(feed: Feed): Promise<void> {
    let s = this.state.get(feed.url);
    if (!s) this.state.set(feed.url, (s = { at: -Infinity, items: [] }));
    const state = s;
    return (state.pending ??= this.fetchFeed(feed, state).finally(() => (state.pending = undefined)));
  }

  // never throws: a failed feed keeps its old items (until they age out) and is retried after a minute
  private async fetchFeed(feed: Feed, s: FeedState) {
    try {
      const res = await this.fetchImpl(feed.url, {
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 2500),
        headers: {
          'user-agent': NEWS_USER_AGENT,
          accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9',
          ...(s.etag ? { 'if-none-match': s.etag } : {}),
          ...(s.modified ? { 'if-modified-since': s.modified } : {}),
        },
      });
      if (res.status !== 304) {
        if (!res.ok || (res.url && !res.url.startsWith('https://'))) throw new Error(`HTTP ${res.status}`);
        s.items = parseFeed(await readCapped(res, this.o.maxBytes ?? 2_000_000), feed);
        s.etag = res.headers.get('etag') ?? undefined;
        s.modified = res.headers.get('last-modified') ?? undefined;
      }
      s.at = this.now();
    } catch {
      s.at = this.now() - (this.o.ttlMs ?? 12 * 60_000) + 60_000;
    }
  }
}

function untilAbort(p: Promise<unknown>, signal?: AbortSignal): Promise<unknown> {
  if (!signal) return p;
  return Promise.race([p, new Promise<void>((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true })))]);
}

const STOP = new Set('a an the and or of in on at to for from by with about as is are was were be been it its this that these those what whats who how why when where which after before over new news latest today todays yesterday tonight week current recent top stories story headlines headline happening happened happen update updates any some more says say said'.split(' '));

export const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 3 ? w.replace(/s$/, '') : w));

/** the same story told twice: most of the shorter title's significant words are in the other */
export function similar(a: string, b: string): boolean {
  const x = new Set(words(a));
  const y = new Set(words(b));
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared >= 3 ? shared / Math.min(x.size, y.size) >= 0.5 : shared === Math.min(x.size, y.size) && x.size === y.size;
}

const CATEGORY: Record<string, string> = {
  tech: 'tech', technology: 'tech', ai: '', business: 'business', economy: 'business', economic: 'business', finance: 'business',
  science: 'science', scientific: 'science', sport: 'sports', world: 'world', international: 'world', global: 'world', local: 'local',
};
/** words that don't narrow a category: "tech industry news", "local Seattle news" */
const FILLER = new Set(['general', 'national', 'us', 'usa', 'american', 'breaking', 'big', 'major', 'industry', 'area', 'city', 'right', 'now', 'going']);
const LOCAL = new Set(['seattle', 'washington', 'local']);

/** how a topic is answered: a category's headlines (top = the general ones), or a keyword search */
export function parseTopic(topic: string): { category: string } | { terms: string[] } {
  const terms = words(topic).filter((w) => !FILLER.has(w));
  if (!terms.length) return { category: 'top' };
  if (terms.every((w) => LOCAL.has(w))) return { category: 'local' };
  const categories = new Set(terms.map((w) => CATEGORY[w]));
  const [only] = categories;
  return categories.size === 1 && only ? { category: only } : { terms };
}

const mentions = (item: NewsItem, terms: string[]) => {
  const have = new Set(words(`${item.title} ${item.summary}`));
  const hit = terms.filter((t) => have.has(t)).length;
  // one or two terms must all appear; longer topics may miss one
  return hit >= (terms.length <= 2 ? terms.length : terms.length - 1);
};

/** "3 hours ago (Dec 24)": how fresh, and the date (Pacific) for "what happened yesterday" */
export function age(time: number, now: number): string {
  const h = Math.max(0, now - time) / HOUR;
  const rel = h < 1 ? 'under an hour ago' : h < 24 ? `${Math.floor(h)} hour${h < 2 ? '' : 's'} ago` : `${Math.floor(h / 24)} day${h < 48 ? '' : 's'} ago`;
  return `${rel} (${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Los_Angeles' }).format(time)})`;
}

type Story = { item: NewsItem; also: string[]; score: number };

/** one story per cluster of similar titles, ranked by how many outlets carry it, how new it is and the feed's order */
export function rankStories(items: NewsItem[], now: number): Story[] {
  const clusters: NewsItem[][] = [];
  for (const i of items) {
    const c = clusters.find((c) => c.some((x) => x.url === i.url || similar(x.title, i.title)));
    if (c) c.push(i);
    else clusters.push([i]);
  }
  return clusters
    .map((c) => {
      const best = c.reduce((a, b) => (b.rank < a.rank ? b : a));
      const outlets = [...new Set(c.map((i) => i.source))];
      const hours = best.time ? Math.max(0, now - best.time) / HOUR : 24;
      return { item: best, also: outlets.filter((o) => o !== best.source), score: (outlets.length - 1) * 3 + 2 / (1 + hours / 8) + 2 / (1 + best.rank / 3) };
    })
    .sort((a, b) => b.score - a.score);
}

export class RssNews {
  readonly name = 'rss';
  constructor(readonly reader: FeedReader, private now: () => number = Date.now) {}

  async search(topic: string, count: number, signal: AbortSignal): Promise<SearchHit[]> {
    const t = parseTopic(topic);
    const now = this.now();
    const all = (await this.reader.items(signal)).filter((i) => !i.time || now - i.time < ('terms' in t ? 7 * 24 : 48) * HOUR);
    const pool =
      'terms' in t
        ? all.filter((i) => mentions(i, t.terms))
        : all.filter((i) => i.category === t.category || (t.category === 'top' && i.category === 'world'));
    // no outlet may fill the whole list
    const outlets = new Set(pool.map((i) => i.source)).size;
    const per = Math.max(2, Math.ceil(count / Math.max(1, outlets)));
    const used = new Map<string, number>();
    return rankStories(pool, now)
      .filter((s) => {
        const n = (used.get(s.item.source) ?? 0) + 1;
        used.set(s.item.source, n);
        return n <= per;
      })
      .slice(0, count)
      .map(({ item, also }) => ({ title: item.title, url: item.url, snippet: item.summary, source: item.source, ...(also.length ? { also } : {}), ...(item.time ? { age: age(item.time, now) } : {}) }));
  }
}

export type GdeltOptions = { language?: string; country?: string; waitMs?: number; minIntervalMs?: number; cacheTtlMs?: number; backoffMs?: number };

/**
 * GDELT DOC 2.0 article search (free, no key; https://www.gdeltproject.org/). It asks for one request per 5 s and is
 * often slow or answers 429, so a turn waits at most waitMs; a late answer still fills the cache.
 */
export class GdeltNews {
  readonly name = 'gdelt';
  private next = 0;
  private cache = new Map<string, { at: number; hits: SearchHit[] }>();

  constructor(private o: GdeltOptions = {}, private fetchImpl: typeof fetch = fetch, private now: () => number = Date.now) {}

  async search(topic: string, count: number, signal: AbortSignal): Promise<SearchHit[]> {
    const t = parseTopic(topic);
    // general and category headlines are the feeds' job
    if (!('terms' in t)) return [];
    const clean = topic.replace(/[^\p{L}\p{N}' -]/gu, ' ').split(/\s+/).filter((w) => w && !STOP.has(w.toLowerCase()));
    if (!clean.length || clean.join('').length < 3) return [];
    const q = clean.length > 1 && clean.length <= 3 ? `"${clean.join(' ')}"` : clean.filter((w) => w.length > 2).join(' ');
    const query = [q, `sourcelang:${this.o.language ?? 'english'}`, this.o.country ? `sourcecountry:${this.o.country}` : ''].filter(Boolean).join(' ');
    const key = query.toLowerCase();
    const cached = this.cache.get(key);
    if (cached && this.now() - cached.at < (this.o.cacheTtlMs ?? 15 * 60_000)) return cached.hits.slice(0, count);
    if (this.now() < this.next) return [];
    this.next = this.now() + (this.o.minIntervalMs ?? 5500);
    const request = this.request(query, key);
    const late = new Promise<SearchHit[]>((resolve) => {
      const timer = setTimeout(resolve, this.o.waitMs ?? 1500, []);
      signal.addEventListener('abort', () => (clearTimeout(timer), resolve([])), { once: true });
      void request.finally(() => clearTimeout(timer));
    });
    return (await Promise.race([request, late])).slice(0, count);
  }

  private async request(query: string, key: string): Promise<SearchHit[]> {
    try {
      const params = new URLSearchParams({ query, mode: 'artlist', format: 'json', maxrecords: '20', timespan: '3d', sort: 'hybridrel' });
      const res = await this.fetchImpl(`https://api.gdeltproject.org/api/v2/doc/doc?${params}`, { signal: AbortSignal.timeout(15_000), headers: { 'user-agent': NEWS_USER_AGENT } });
      if (res.status === 429) this.next = this.now() + (this.o.backoffMs ?? 60_000);
      if (!res.ok) return [];
      const json = JSON.parse(await res.text()) as { articles?: Array<{ url?: string; title?: string; seendate?: string }> };
      const hits: SearchHit[] = [];
      for (const a of json.articles ?? []) {
        if (!a.title || !a.url?.startsWith('https://')) continue;
        // GDELT tokenises titles: "Timbers sign striker , sources say"
        const title = a.title.slice(0, TITLE_CHARS).replace(/\s+/g, ' ').replace(/ ([,.:;!?%])/g, '$1').trim();
        if (hits.some((h) => similar(h.title, title))) continue;
        const d = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(a.seendate ?? '');
        const time = d ? Date.UTC(+d[1]!, +d[2]! - 1, +d[3]!, +d[4]!, +d[5]!, +d[6]!) : NaN;
        hits.push({ title, url: a.url, snippet: '', source: sourceName(a.url, title), ...(Number.isFinite(time) ? { age: age(time, this.now()) } : {}) });
      }
      if (this.cache.size > 200) this.cache.clear();
      this.cache.set(key, { at: this.now(), hits });
      return hits;
    } catch {
      return [];
    }
  }
}

export type NewsSource = { name: string; search(topic: string, count: number, signal: AbortSignal): Promise<SearchHit[]> };

export const searchNews = (p: SearchProvider): NewsSource => ({ name: p.name, search: (topic, count, signal) => p.search(topic, 'news', count, signal) });

/** republishers: kept only to fill up, after the outlets' own reporting */
const AGGREGATOR = /(^|\.)(msn\.com|yahoo\.com|aol\.com|smartnews\.com|newsbreak\.com)$/;
const aggregated = (h: SearchHit) => {
  try {
    return AGGREGATOR.test(new URL(h.url).hostname);
  } catch {
    return false;
  }
};

/**
 * NEWS_PROVIDERS in order of preference. Keyword topics ask every source at once and merge by that order; general and
 * category headlines come from the first source, and the others are asked only when it has fewer than three.
 */
export class NewsProvider implements SearchProvider {
  readonly name: string;

  constructor(private sources: NewsSource[], readonly paid: boolean, private o: { deadlineMs?: number } = {}) {
    this.name = sources.map((s) => s.name).join('+');
  }

  async search(topic: string, _mode: 'web' | 'news', count: number, signal: AbortSignal): Promise<SearchHit[]> {
    // leaves room inside the tool timeout: a slow source is dropped rather than failing the call
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(this.o.deadlineMs ?? 3200)]);
    let failed = 0;
    const ask = async (s: NewsSource) => {
      try {
        return (await untilAbort(s.search(topic, count, deadline), deadline)) as SearchHit[] | undefined ?? [];
      } catch {
        failed++;
        return [];
      }
    };
    let found: SearchHit[][];
    if ('terms' in parseTopic(topic)) found = await Promise.all(this.sources.map(ask));
    else {
      found = [await ask(this.sources[0]!)];
      if (found[0]!.length < 3) found.push(...(await Promise.all(this.sources.slice(1).map(ask))));
    }
    const merged: SearchHit[] = [];
    const flat = found.flat();
    for (const h of [...flat.filter((h) => !aggregated(h)), ...flat.filter(aggregated)]) {
      if (merged.length < count && !merged.some((m) => m.url === h.url || similar(m.title, h.title))) merged.push(h);
    }
    if (!merged.length && failed === this.sources.length) throw new Error('news sources failed');
    return merged;
  }
}
