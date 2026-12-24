// Builds the tool registry from config: every tool is env-gated (TOOLS=on, TOOLS_ALLOW, its provider's key) and
// absent otherwise. main.ts owns the registry and hands each turn a TurnTools (registry.forTurn).
import { config } from '../config.ts';
import { fetchPageTool } from './fetch-page.ts';
import { AdsbLol, flightsTool, OpenSky } from './flights.ts';
import { ToolRegistry, type RegistryOptions, type Tool } from './registry.ts';
import { BraveSearch, FixtureSearch, newsTool, searchTools, TavilySearch, type SearchProvider } from './search.ts';
import { SearxngSearch } from './searxng.ts';
import { FeedReader, GdeltNews, loadFeeds, NewsProvider, RssNews, searchNews, type NewsSource } from './news.ts';
import { timeTools } from './time-weather.ts';
import { recallTool } from './recall.ts';
import type { KnowledgeBase } from '../knowledge/index.ts';

/** calls per UTC day per tool; TOOL_DAILY_CAPS overrides. Paid search: 100 + 50 calls = at most $0.75/day at Brave's price */
export const DEFAULT_DAILY_CAPS: Record<string, number> = { web_search: 100, news: 50, fetch_page: 200, local_time: 1000, weather: 500, flights: 300, recall_owyn: 1000 };

export function createTools(
  o: Omit<RegistryOptions, 'maxPerTurn' | 'maxPerSession' | 'timeoutMs' | 'maxResultChars'>,
  knowledge?: KnowledgeBase | null,
): { registry: ToolRegistry | null; notes: string[] } {
  const t = config.tools;
  const notes: string[] = [];
  if (!t.enabled) return { registry: null, notes: ['off (TOOLS)'] };
  const caps = { ...DEFAULT_DAILY_CAPS, ...t.perDay };
  const tools: Tool[] = [];

  let search: SearchProvider | null = null;
  const s = t.search;
  if (s.provider === 'brave' && s.braveKey) search = new BraveSearch({ apiKey: s.braveKey, country: s.country });
  else if (s.provider === 'tavily' && s.tavilyKey) search = new TavilySearch({ apiKey: s.tavilyKey });
  else if (s.provider === 'searxng' && s.searxngUrl) search = new SearxngSearch({ baseUrl: s.searxngUrl, minIntervalMs: s.searxngMinIntervalMs, perDay: s.searxngPerDay, cacheTtlMs: s.searxngCacheTtlMs });
  else if (s.provider === 'fixture' && s.fixtureFile) search = new FixtureSearch(s.fixtureFile);
  else notes.push(`search off (SEARCH_PROVIDER=${s.provider} needs its key or URL)`);
  const news = newsProvider(search, notes);
  const newsCount = t.news.count;
  if (search) {
    tools.push(...searchTools(search, { count: s.count, maxResultChars: t.maxResultChars, perDay: { web_search: caps.web_search!, news: caps.news! }, ...(news ? { news, newsCount } : {}) }));
    const offline = search instanceof FixtureSearch ? (url: string) => search.page(url) ?? '' : undefined;
    tools.push(fetchPageTool({ maxBytes: t.fetch.maxBytes, timeoutMs: t.fetch.timeoutMs, maxChars: t.maxResultChars, perDay: caps.fetch_page!, offline }));
  } else if (news) {
    tools.push(newsTool(news, { count: newsCount, maxResultChars: t.maxResultChars, perDay: caps.news! }));
    tools.push(fetchPageTool({ maxBytes: t.fetch.maxBytes, timeoutMs: t.fetch.timeoutMs, maxChars: t.maxResultChars, perDay: caps.fetch_page! }));
  }
  if (t.weather) tools.push(...timeTools({ perDay: { local_time: caps.local_time!, weather: caps.weather! } }));
  if (t.flights.provider === 'adsblol') tools.push(flightsTool(new AdsbLol(), { perDay: caps.flights! }));
  else if (t.flights.provider === 'opensky') tools.push(flightsTool(new OpenSky({ clientId: t.flights.openskyClientId, clientSecret: t.flights.openskyClientSecret }), { perDay: caps.flights! }));

  if (knowledge && (config.knowledge.mode === 'tool' || config.knowledge.mode === 'both')) {
    tools.push(recallTool(knowledge, { perDay: caps.recall_owyn!, meter: (tokens) => o.meter('llm_in', config.knowledge.embedModel, tokens) }));
  }

  const allowed = tools.filter((x) => !t.allow.length || t.allow.includes(x.spec.name));
  if (!allowed.length) return { registry: null, notes: [...notes, 'no tools configured'] };
  const registry = new ToolRegistry(allowed, { ...o, maxPerTurn: t.maxPerTurn, maxPerSession: t.maxPerSession, timeoutMs: t.timeoutMs, maxResultChars: t.maxResultChars });
  return { registry, notes: [...notes, search ? `search ${search.name}` : '', news ? `news ${news.name}` : ''].filter(Boolean) };
}

/** NEWS_PROVIDERS as one news source; null = the news tool uses the search provider alone */
function newsProvider(search: SearchProvider | null, notes: string[]): NewsProvider | null {
  const o = config.tools.news;
  const sources: NewsSource[] = [];
  let paid = false;
  for (const name of o.providers) {
    if (name === 'rss') {
      try {
        const reader = new FeedReader(loadFeeds(o.feedsFile), { ttlMs: o.cacheTtlMs });
        void reader.items();
        sources.push(new RssNews(reader));
      } catch {
        notes.push('news feeds off (NEWS_FEEDS_FILE unreadable)');
      }
    } else if (name === 'gdelt') sources.push(new GdeltNews({ language: o.gdeltLanguage, country: o.gdeltCountry, cacheTtlMs: o.cacheTtlMs }));
    else if ((name === 'search' || name === search?.name) && search) {
      sources.push(searchNews(search));
      paid = search.paid ?? !(search instanceof FixtureSearch);
    } else notes.push(`news source ${name} unavailable`);
  }
  return sources.length ? new NewsProvider(sources, paid) : null;
}
