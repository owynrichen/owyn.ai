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

const robotsCache = new Map<string, { at: number; rules: RobotsRule[] }>();

type RobotsRule = { allow: boolean; path: string };

/** the site writes these, so they are bounded: together they keep one match to a few milliseconds */
export const ROBOTS_LIMITS = { rules: 1000, patternChars: 500, wildcards: 10 };

/**
 * A rule within ROBOTS_LIMITS, erring towards not reading: a Disallow that is too long or has too many wildcards is cut
 * short (so it blocks more), such an Allow is ignored.
 */
function boundedRule(allow: boolean, value: string): RobotsRule | null {
  const path = value.replace(/\*{2,}/g, '*');
  let end = Math.min(path.length, ROBOTS_LIMITS.patternChars);
  for (let i = path.indexOf('*'), n = 0; i >= 0 && i < end; i = path.indexOf('*', i + 1)) if (++n > ROBOTS_LIMITS.wildcards) end = i;
  if (end === path.length) return { allow, path };
  return allow ? null : { allow, path: path.slice(0, end) };
}

/** robots.txt rules for our agent (or *): longest matching path wins; unreachable robots.txt = allowed */
export function parseRobots(txt: string, agent = ROBOTS_AGENT): RobotsRule[] {
  const groups: Array<{ agents: string[]; rules: RobotsRule[] }> = [];
  let cur: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const comment = raw.indexOf('#');
    const line = comment < 0 ? raw : raw.slice(0, comment);
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (!lastWasAgent || !cur) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    if (!/^[a-z-]+$/.test(key)) continue;
    lastWasAgent = false;
    if (!cur || !val || (key !== 'allow' && key !== 'disallow')) continue;
    const rule = boundedRule(key === 'allow', val);
    if (rule) cur.rules.push(rule);
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.startsWith(a)));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  // too many to honour: don't read the site at all
  return rules.length > ROBOTS_LIMITS.rules ? [{ allow: false, path: '/' }] : rules;
}

/** robots.txt path match: `*` is any run of characters, a final `$` anchors the end. Linear: the site writes the pattern */
function globMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*');
  const first = parts.shift()!;
  if (!path.startsWith(first)) return false;
  if (!parts.length) return !anchored || path.length === first.length;
  const last = anchored ? parts.pop()! : '';
  let at = first.length;
  for (const p of parts) {
    const i = path.indexOf(p, at);
    if (i < 0) return false;
    at = i + p.length;
  }
  return !anchored || (path.length - last.length >= at && path.endsWith(last));
}

export function robotsAllows(rules: RobotsRule[], path: string): boolean {
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) {
    if (best && (r.path.length < best.len || (r.path.length === best.len && !r.allow))) continue;
    if (globMatches(r.path, path)) best = { allow: r.allow, len: r.path.length };
  }
  return best ? best.allow : true;
}

async function allowedByRobots(url: URL, signal: AbortSignal, timeoutMs: number): Promise<boolean> {
  const key = url.origin;
  let entry = robotsCache.get(key);
  if (!entry || Date.now() - entry.at > 3_600_000) {
    let rules: RobotsRule[] = [];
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

/** dropped with everything inside; the RAW ones hold text, not markup, so only their own end tag closes them */
const DROP = new Set(['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'head', 'nav', 'footer', 'header', 'aside', 'form', 'button', 'select']);
const RAW = new Set(['script', 'style', 'title', 'textarea', 'iframe']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
/** hidden elements are a classic injection hiding place */
const HIDDEN = /(?<!:\s*)(?<![\w-])hidden(?![\w-])|aria-hidden\s*=\s*["']?true|display\s*:\s*none|visibility\s*:\s*hidden/i;

/**
 * Readable text from HTML without a DOM: drops scripts, styles, navigation, hidden elements and markup; prefers
 * <article>/<main>. One forward pass: a page is hostile input, and lazy regexes over it can take minutes.
 */
export function htmlToText(html: string): { title: string; text: string } {
  let title = '';
  const out: string[] = [];
  /** the dropped element being skipped, and how many of the same name are open inside it */
  let skip = '';
  let depth = 0;
  /** the first <article> and <main>: where their text starts and ends in `out` */
  const areas: Record<string, { from: number; to: number; open: number }> = {};
  const tag = /<(\/?)([a-z][\w:-]*)/iy;
  for (let at = 0; at < html.length; ) {
    const lt = html.indexOf('<', at);
    if (!skip) out.push(html.slice(at, lt < 0 ? undefined : lt));
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    tag.lastIndex = lt;
    const m = tag.exec(html);
    if (!m && !/[!?/]/.test(html[lt + 1] ?? '')) {
      if (!skip) out.push('<');
      at = lt + 1;
      continue;
    }
    const gt = html.indexOf('>', lt);
    if (gt < 0) break;
    at = gt + 1;
    if (!m) continue;
    const closing = !!m[1];
    const name = m[2]!.toLowerCase();
    if (!closing && RAW.has(name)) {
      const close = new RegExp(`</${name}`, 'gi');
      close.lastIndex = at;
      const end = close.exec(html)?.index ?? html.length;
      if (name === 'title' && !title) title = decode(html.slice(at, end)).trim();
      at = end;
      continue;
    }
    if (skip) {
      if (name === skip) depth += closing ? -1 : 1;
      if (!depth) skip = '';
      continue;
    }
    const attributes = html.slice(lt + m[0].length, gt);
    if (!closing && !VOID.has(name) && !attributes.endsWith('/') && (DROP.has(name) || HIDDEN.test(attributes))) {
      skip = name;
      depth = 1;
      out.push(' ');
      continue;
    }
    if (name === 'article' || name === 'main') {
      const a = areas[name];
      if (!closing) {
        if (!a) areas[name] = { from: out.length, to: -1, open: 1 };
        else a.open++;
      } else if (a && a.to < 0 && !--a.open) a.to = out.length;
    }
    out.push(name === 'br' || (closing && /^(p|div|h\d|li|tr)$/.test(name)) ? '\n' : ' ');
  }
  const area = [areas.article, areas.main].find((a) => a && a.to >= 0);
  const text = decode((area ? out.slice(area.from, area.to) : out).join(''))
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
