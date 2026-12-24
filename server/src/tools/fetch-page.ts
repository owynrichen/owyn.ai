// fetch_page: readable text of ONE result from this turn's web_search/news results, by number (the model never sees
// or supplies a URL, so it can't be talked into fetching anything else). SSRF-safe fetch (net.ts), robots.txt
// respected, size and time capped, text cleaned as untrusted data.
import type { Tool, ToolContext } from './registry.ts';
import { safeFetch } from './net.ts';
import { cleanUntrusted } from './untrusted.ts';

export const USER_AGENT = 'OwynAI-Fetch/1.0 (+https://owyn.ai; one page per visitor question)';
const ROBOTS_AGENT = 'owynai-fetch';

export type FetchPageOptions = {
  maxBytes: number;
  timeoutMs: number;
  maxChars: number;
  perDay: number;
  /** for tests and the fixture provider: page text for a URL without any network */
  offline?: (url: string) => string | undefined;
};

const robotsCache = new Map<string, { at: number; rules: Array<{ allow: boolean; path: string }> }>();

/** robots.txt rules for our agent (or *): longest matching path wins; unreachable robots.txt = allowed */
export function parseRobots(txt: string, agent = ROBOTS_AGENT): Array<{ allow: boolean; path: string }> {
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = [];
  let cur: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const val = m[2]!.trim();
    if (key === 'user-agent') {
      if (!lastWasAgent || !cur) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === 'disallow' && val) cur.rules.push({ allow: false, path: val });
    if (key === 'allow' && val) cur.rules.push({ allow: true, path: val });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.startsWith(a)));
  return (mine.length ? mine : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
}

export function robotsAllows(rules: Array<{ allow: boolean; path: string }>, path: string): boolean {
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) {
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    if (re.test(path) && (!best || r.path.length > best.len || (r.path.length === best.len && r.allow))) best = { allow: r.allow, len: r.path.length };
  }
  return best ? best.allow : true;
}

async function allowedByRobots(url: URL, signal: AbortSignal, timeoutMs: number): Promise<boolean> {
  const key = url.origin;
  let entry = robotsCache.get(key);
  if (!entry || Date.now() - entry.at > 3_600_000) {
    let rules: Array<{ allow: boolean; path: string }> = [];
    try {
      const r = await safeFetch(`${url.origin}/robots.txt`, { maxBytes: 64_000, timeoutMs: Math.min(timeoutMs, 1500), signal, userAgent: USER_AGENT, accept: /^text\//i });
      if (r.status === 200) rules = parseRobots(r.body);
      // 401/403 on robots.txt: treat the site as disallowing crawlers
      else if (r.status === 401 || r.status === 403) rules = [{ allow: false, path: '/' }];
    } catch {
      // unreachable robots.txt: allowed (RFC 9309 says 4xx = allowed; 5xx/unreachable = disallowed for crawlers,
      // but a single user-initiated page view is closer to a browser)
    }
    if (robotsCache.size > 500) robotsCache.clear();
    robotsCache.set(key, (entry = { at: Date.now(), rules }));
  }
  return robotsAllows(entry.rules, url.pathname + url.search);
}

/** Readable text from HTML without a DOM: drops scripts, styles, navigation and markup; prefers <article>/<main>. */
export function htmlToText(html: string): { title: string; text: string } {
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').trim();
  let body = html.replace(/<!--[\s\S]*?-->/g, ' ');
  for (const tag of ['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'head', 'nav', 'footer', 'header', 'aside', 'form', 'button', 'select'])
    body = body.replace(new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`, 'gi'), ' ');
  // hidden elements are a classic injection hiding place
  body = body.replace(/<(\w+)[^>]*(?:hidden|display\s*:\s*none|visibility\s*:\s*hidden|aria-hidden="true")[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const main = /<article\b[\s\S]*?<\/article>/i.exec(body)?.[0] ?? /<main\b[\s\S]*?<\/main>/i.exec(body)?.[0] ?? body;
  const text = decode(
    main
      .replace(/<(br|\/p|\/div|\/h\d|\/li|\/tr)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*/g, '\n')
    .trim();
  return { title, text };
}

function decode(s: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '-', ndash: '-', hellip: '...', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"' };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
    }
    return named[e.toLowerCase()] ?? m;
  });
}

export function fetchPageTool(o: FetchPageOptions): Tool {
  return {
    spec: {
      name: 'fetch_page',
      description:
        'Read the text of one page from the results of a web_search or news call made earlier in THIS answer, by its result number, when the snippets are not enough. Cannot open any other page.',
      parameters: { type: 'object', properties: { result: { type: 'integer', minimum: 1, maximum: 20, description: 'result number from web_search or news' } }, required: ['result'], additionalProperties: false },
    },
    perDay: o.perDay,
    async run(args, ctx: ToolContext) {
      const hit = ctx.turn.results[Number(args.result) - 1];
      if (!hit) return { data: { error: 'no such result in this answer; search first' } };
      let raw = o.offline?.(hit.url);
      let truncated = false;
      if (raw === undefined) {
        const url = new URL(hit.url);
        if (!(await allowedByRobots(url, ctx.signal, o.timeoutMs))) return { data: { source: hit.name, error: 'the site does not allow automated reading; use the snippet' } };
        const r = await safeFetch(hit.url, { maxBytes: o.maxBytes, timeoutMs: o.timeoutMs, signal: ctx.signal, userAgent: USER_AGENT });
        if (r.status !== 200 || !r.body) return { data: { source: hit.name, error: r.status !== 200 ? `HTTP ${r.status}` : 'not a text page' } };
        raw = /html/i.test(r.contentType) ? htmlToText(r.body).text : r.body;
        truncated = r.truncated;
      } else raw = /<\w+[^>]*>/.test(raw) ? htmlToText(raw).text : raw;
      const c = cleanUntrusted(raw, o.maxChars);
      return { data: { source: hit.name, ...(hit.date ? { age: hit.date } : {}), text: c.text, ...(truncated || c.text.endsWith('...') ? { partial: true } : {}) }, dropped: c.dropped };
    },
  };
}
