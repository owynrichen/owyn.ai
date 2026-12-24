// SearXNG search provider (SEARCH_PROVIDER=searxng): the in-cluster metasearch instance's JSON API
// (deploy/k8s/searxng, docs/architecture/tools.md). Free and keyless, so the guards here protect the upstream engines
// from bans rather than a budget: at most one request per interval (callers queue briefly, else get "busy"), a daily
// cap, and a short LRU cache so repeated questions don't hit the engines again. Only the query is sent.
import type { SearchHit, SearchMode, SearchProvider } from './search.ts';

export type SearxngOptions = {
  baseUrl: string;
  /** minimum gap between upstream requests, ms */
  minIntervalMs?: number;
  /** give up instead of queueing longer than this, ms */
  maxQueueMs?: number;
  /** upstream requests per UTC day */
  perDay?: number;
  cacheTtlMs?: number;
  cacheSize?: number;
  /** safe search: 0 off, 1 moderate, 2 strict */
  safeSearch?: 0 | 1 | 2;
  language?: string;
};

type Row = { url?: string; title?: string; content?: string; publishedDate?: string | null; pubdate?: string | null };

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

/**
 * A speakable source name (SearXNG has no publisher field): the title's trailing " - NBC News" / " | Reuters" when
 * present, else the site's main label ("MSN" for msn.com, "Wikipedia" for en.wikipedia.org), never a bare hostname
 * (the model would read it out as a URL).
 */
export function sourceName(url: string, title: string) {
  const tail = /\s[-|–—]\s([^-|–—]{2,30})$/.exec(title.trim())?.[1]?.trim();
  if (tail && /[a-z]/i.test(tail) && !/\.(com|org|net)\b/i.test(tail)) return tail;
  const labels = host(url).split('.');
  const sld = labels.length >= 3 && /^(co|com|org|net|gov|ac)$/.test(labels.at(-2)!) ? labels.at(-3)! : (labels.at(-2) ?? labels[0] ?? '');
  return sld.length <= 4 ? sld.toUpperCase() : sld.charAt(0).toUpperCase() + sld.slice(1);
}

/** ISO date (YYYY-MM-DD) or undefined; SearXNG sends ISO timestamps or null */
const day = (s?: string | null) => {
  if (!s) return undefined;
  const t = Date.parse(s);
  return Number.isFinite(t) && t > 0 ? new Date(t).toISOString().slice(0, 10) : undefined;
};

export class SearxngSearch implements SearchProvider {
  readonly name = 'searxng';
  readonly paid = false;
  private o: Required<SearxngOptions>;
  private nextSlot = 0;
  private today = '';
  private used = 0;
  private cache = new Map<string, { at: number; hits: SearchHit[] }>();

  constructor(o: SearxngOptions, private fetchImpl: typeof fetch = fetch, private now: () => number = Date.now) {
    this.o = { minIntervalMs: 1000, maxQueueMs: 2000, perDay: 1000, cacheTtlMs: 10 * 60_000, cacheSize: 200, safeSearch: 1, language: 'en-US', ...o, baseUrl: o.baseUrl.replace(/\/+$/, '') };
  }

  async search(query: string, mode: SearchMode, count: number, signal: AbortSignal): Promise<SearchHit[]> {
    const key = `${mode}|${count}|${query.trim().toLowerCase().replace(/\s+/g, ' ')}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < this.o.cacheTtlMs) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit.hits;
    }

    const d = new Date(this.now()).toISOString().slice(0, 10);
    if (d !== this.today) [this.today, this.used] = [d, 0];
    if (this.used >= this.o.perDay) throw new Error('searxng daily cap reached');
    await this.slot(signal);
    this.used++;

    const params = new URLSearchParams({ q: query, format: 'json', categories: mode === 'news' ? 'news' : 'general', safesearch: String(this.o.safeSearch), language: this.o.language, pageno: '1' });
    if (mode === 'news') params.set('time_range', 'week');
    const res = await this.fetchImpl(`${this.o.baseUrl}/search?${params}`, { signal, headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`searxng HTTP ${res.status}`);
    const json = (await res.json()) as { results?: Row[] };
    const seen = new Set<string>();
    const hits = (json.results ?? [])
      .filter((r) => r.url && r.title && /^https?:\/\//i.test(r.url) && !seen.has(r.url) && seen.add(r.url))
      .slice(0, count)
      .map((r) => ({ title: r.title!, url: r.url!, snippet: r.content ?? '', source: sourceName(r.url!, r.title!), age: day(r.publishedDate ?? r.pubdate) }));

    this.cache.set(key, { at: this.now(), hits });
    while (this.cache.size > this.o.cacheSize) this.cache.delete(this.cache.keys().next().value!);
    return hits;
  }

  /** waits for the next free request slot (one per minIntervalMs); refuses when the queue is too long */
  private async slot(signal: AbortSignal) {
    const now = this.now();
    const at = Math.max(now, this.nextSlot);
    if (at - now > this.o.maxQueueMs) throw new Error('searxng busy');
    this.nextSlot = at + this.o.minIntervalMs;
    if (at > now) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, at - now);
        signal.addEventListener('abort', () => (clearTimeout(t), reject(signal.reason ?? new Error('aborted'))), { once: true });
      });
    }
  }
}
