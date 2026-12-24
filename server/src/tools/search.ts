// web_search and news: top results (title, snippet, source name, age) from a search provider, numbered so fetch_page
// can open one by number. Providers: Brave Search API (default), Tavily, SearXNG (searxng.ts), or `fixture` (a local JSON file: evals and
// tests only, no network). Each needs its key; without one the tools are off.
import { readFileSync } from 'node:fs';
import type { Tool, ToolContext, TurnState } from './registry.ts';
import { cleanUntrusted, type ToolSource } from './untrusted.ts';

export type SearchHit = { title: string; url: string; snippet: string; source: string; age?: string; also?: string[] };
export type SearchMode = 'web' | 'news';

export interface SearchProvider {
  readonly name: string;
  /** false = free per call (SearXNG, fixture): not paused by the spend meter. Default: paid */
  readonly paid?: boolean;
  search(query: string, mode: SearchMode, count: number, signal: AbortSignal): Promise<SearchHit[]>;
}

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

export class BraveSearch implements SearchProvider {
  readonly name = 'brave';
  constructor(private o: { apiKey: string; country?: string }, private fetchImpl: typeof fetch = fetch) {}

  async search(query: string, mode: SearchMode, count: number, signal: AbortSignal): Promise<SearchHit[]> {
    const params = new URLSearchParams({ q: query, count: String(count), safesearch: 'strict' });
    if (this.o.country) params.set('country', this.o.country);
    if (mode === 'news') params.set('freshness', 'pw');
    else params.set('text_decorations', 'false');
    const res = await this.fetchImpl(`https://api.search.brave.com/res/v1/${mode === 'news' ? 'news' : 'web'}/search?${params}`, {
      signal,
      headers: { accept: 'application/json', 'x-subscription-token': this.o.apiKey },
    });
    if (!res.ok) throw new Error(`brave HTTP ${res.status}`);
    type R = { title?: string; url?: string; description?: string; age?: string; page_age?: string; profile?: { name?: string }; meta_url?: { hostname?: string } };
    const json = (await res.json()) as { web?: { results?: R[] }; results?: R[] };
    const rows = (mode === 'news' ? json.results : json.web?.results) ?? [];
    return rows
      .filter((r) => r.url && r.title)
      .map((r) => ({ title: r.title!, url: r.url!, snippet: r.description ?? '', source: r.profile?.name || r.meta_url?.hostname?.replace(/^www\./, '') || host(r.url!), age: r.age ?? r.page_age }));
  }
}

export class TavilySearch implements SearchProvider {
  readonly name = 'tavily';
  constructor(private o: { apiKey: string }, private fetchImpl: typeof fetch = fetch) {}

  async search(query: string, mode: SearchMode, count: number, signal: AbortSignal): Promise<SearchHit[]> {
    const res = await this.fetchImpl('https://api.tavily.com/search', {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.o.apiKey}` },
      body: JSON.stringify({ query, topic: mode === 'news' ? 'news' : 'general', search_depth: 'basic', max_results: count, ...(mode === 'news' ? { days: 7 } : {}) }),
    });
    if (!res.ok) throw new Error(`tavily HTTP ${res.status}`);
    const json = (await res.json()) as { results?: Array<{ title?: string; url?: string; content?: string; published_date?: string }> };
    return (json.results ?? []).filter((r) => r.url && r.title).map((r) => ({ title: r.title!, url: r.url!, snippet: r.content ?? '', source: host(r.url!), age: r.published_date }));
  }
}

/** Fixture provider (SEARCH_PROVIDER=fixture): results and page texts from a JSON file, matched by keyword. */
export type Fixture = { results: Array<SearchHit & { keywords: string[]; news?: boolean; page?: string }> };

export class FixtureSearch implements SearchProvider {
  readonly name = 'fixture';
  readonly fixture: Fixture;
  constructor(file: string) {
    this.fixture = JSON.parse(readFileSync(file, 'utf8')) as Fixture;
  }

  async search(query: string, mode: SearchMode, count: number): Promise<SearchHit[]> {
    const q = query.toLowerCase();
    const rows = this.fixture.results.filter((r) => (mode === 'news' ? r.news : true) && r.keywords.some((k) => q.includes(k.toLowerCase())));
    return rows.slice(0, count).map(({ title, url, snippet, source, age }) => ({ title, url, snippet, source, age }));
  }

  page(url: string): string | undefined {
    return this.fixture.results.find((r) => r.url === url)?.page;
  }
}

const stripTags = (s: string) => s.replace(/<[^>]{0,200}>/g, '');

function present(hits: SearchHit[], turn: TurnState, maxChars: number) {
  let dropped = 0;
  const per = Math.max(120, Math.floor(maxChars / Math.max(1, hits.length)));
  const results = hits.map((h) => {
    const source: ToolSource & { url: string } = { name: cleanUntrusted(h.source, 60).text || host(h.url), url: h.url, date: h.age };
    turn.results.push(source);
    const title = cleanUntrusted(stripTags(h.title), 160);
    const snippet = cleanUntrusted(stripTags(h.snippet), per);
    dropped += title.dropped + snippet.dropped;
    // the number is what fetch_page takes; URLs are never shown to the model
    const also = h.also?.length ? { also: h.also.map((n) => cleanUntrusted(n, 60).text) } : {};
    return { result: turn.results.length, source: source.name, ...also, ...(h.age ? { age: cleanUntrusted(h.age, 40).text } : {}), title: title.text, snippet: snippet.text };
  });
  return { data: results.length ? { results } : { results: [], note: 'no results' }, dropped };
}

const QUERY = { type: 'string', minLength: 2, maxLength: 200, description: 'search query, in English' };

export type SearchToolOptions = {
  count: number;
  maxResultChars: number;
  perDay: { web_search: number; news: number };
  /** the news tool's own sources (news.ts) and result count; default: the search provider */
  news?: SearchProvider;
  newsCount?: number;
};

export function newsTool(p: SearchProvider, o: { count: number; maxResultChars: number; perDay: number }): Tool {
  return {
    spec: {
      name: 'news',
      description: 'Recent news headlines (past week) on a topic, with source names and ages. Use for "what is happening with ..." or "latest news" questions.',
      parameters: {
        type: 'object',
        properties: { topic: { ...QUERY, description: 'news topic, in English: "top stories" for general news, "tech", "business", "science", "sports", "world" or "local" for a section, else the subject name' } },
        required: ['topic'],
        additionalProperties: false,
      },
    },
    paid: p.paid ?? !(p instanceof FixtureSearch),
    perDay: o.perDay,
    run: async (args, ctx: ToolContext) => present(await p.search(String(args.topic), 'news', o.count, ctx.signal), ctx.turn, o.maxResultChars),
  };
}

export function searchTools(p: SearchProvider, o: SearchToolOptions): Tool[] {
  const paid = p.paid ?? !(p instanceof FixtureSearch);
  return [
    {
      spec: {
        name: 'web_search',
        description:
          'Search the web. Use it for any lookup you do not know for certain: restaurants and places (including "the best ..." questions), opening hours, sports scores and winners, product details, prices, local events, recent facts. Not for questions about Owyn or general chat. Returns numbered results with source names.',
        parameters: { type: 'object', properties: { query: QUERY }, required: ['query'], additionalProperties: false },
      },
      paid,
      perDay: o.perDay.web_search,
      run: async (args, ctx: ToolContext) => present(await p.search(String(args.query), 'web', o.count, ctx.signal), ctx.turn, o.maxResultChars),
    },
    newsTool(o.news ?? p, { count: o.newsCount ?? o.count, maxResultChars: o.maxResultChars, perDay: o.perDay.news }),
  ];
}
