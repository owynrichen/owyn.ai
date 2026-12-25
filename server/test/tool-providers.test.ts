// The tools and their providers (search, time and weather, flights, fetch_page, recall) and createTools' env gating,
// with every HTTP call faked.
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BraveSearch, TavilySearch } from '../src/tools/search.ts';
import { geocode, timeTools } from '../src/tools/time-weather.ts';
import { AdsbLol, flightsTool, OpenSky, type Aircraft, type FlightProvider } from '../src/tools/flights.ts';
import { fetchPageTool } from '../src/tools/fetch-page.ts';
import { recallTool } from '../src/tools/recall.ts';
import type { ToolContext } from '../src/tools/registry.ts';

const net = vi.hoisted(() => ({ respond: (_url: string): Response => new Response(''), calls: [] as string[] }));
vi.mock('undici', async (original) => ({ ...(await original<typeof import('undici')>()), fetch: async (url: URL) => (net.calls.push(String(url)), net.respond(String(url))) }));

afterEach(() => vi.unstubAllGlobals());

const ctx = (results: ToolContext['turn']['results'] = []): ToolContext => ({ signal: new AbortController().signal, turn: { results } });
const fake = (respond: (url: string, init?: RequestInit) => Response) => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const f = (async (url: string, init?: RequestInit) => (calls.push({ url, init }), respond(url, init))) as unknown as typeof fetch;
  return { f, calls };
};
const down = fake(() => new Response('no', { status: 503 })).f;
const signal = new AbortController().signal;

describe('search providers', () => {
  it('Brave: maps web and news results', async () => {
    const { f, calls } = fake((url) =>
      url.includes('/news/')
        ? Response.json({ results: [{ title: 'N', url: 'https://www.news.test/a', page_age: '2d', meta_url: { hostname: 'www.news.test' } }] })
        : Response.json({ web: { results: [{ title: 'W', url: 'https://www.web.test/a', description: 'd', profile: { name: 'Web' } }, { title: 'no url' }, { title: 'bare', url: 'not a url' }] } }),
    );
    const b = new BraveSearch({ apiKey: 'k', country: 'US' }, f);
    expect(await b.search('q', 'web', 3, signal)).toEqual([
      { title: 'W', url: 'https://www.web.test/a', snippet: 'd', source: 'Web', age: undefined },
      { title: 'bare', url: 'not a url', snippet: '', source: '', age: undefined },
    ]);
    expect(await b.search('q', 'news', 3, signal)).toEqual([{ title: 'N', url: 'https://www.news.test/a', snippet: '', source: 'news.test', age: '2d' }]);
    expect(calls[0]!.url).toContain('safesearch=strict');
    expect(calls[1]!.url).toContain('freshness=pw');
    expect(calls[0]!.init!.headers).toMatchObject({ 'x-subscription-token': 'k' });
    await expect(new BraveSearch({ apiKey: 'k' }, down).search('q', 'web', 1, signal)).rejects.toThrow('brave HTTP 503');
  });

  it('Tavily: maps results', async () => {
    const { f, calls } = fake(() => Response.json({ results: [{ title: 'T', url: 'https://t.test/x', content: 'c', published_date: 'today' }, {}] }));
    const t = new TavilySearch({ apiKey: 'k' }, f);
    expect(await t.search('q', 'news', 2, signal)).toEqual([{ title: 'T', url: 'https://t.test/x', snippet: 'c', source: 't.test', age: 'today' }]);
    await t.search('q', 'web', 2, signal);
    expect(JSON.parse(String(calls[0]!.init!.body))).toMatchObject({ topic: 'news', days: 7, max_results: 2 });
    expect(JSON.parse(String(calls[1]!.init!.body))).toMatchObject({ topic: 'general' });
    await expect(new TavilySearch({ apiKey: 'k' }, down).search('q', 'web', 1, signal)).rejects.toThrow('tavily HTTP 503');
  });
});

const places = { results: [{ name: 'Portland', admin1: 'Maine', country: 'United States', latitude: 43.6, longitude: -70.2, timezone: 'America/New_York' }, { name: 'Portland', admin1: 'Oregon', country: 'United States', latitude: 45.5, longitude: -122.6, timezone: 'America/Los_Angeles' }] };
const forecast = {
  current: { time: '2026-12-24T12:00', temperature_2m: 10, apparent_temperature: 8, weather_code: 61, wind_speed_10m: 12.4, precipitation: 0 },
  daily: { temperature_2m_max: [12], temperature_2m_min: [5], precipitation_probability_max: [80], weather_code: [999] },
};

describe('time and weather', () => {
  it('picks the place matching the qualifier and tells its local time', async () => {
    const { f, calls } = fake(() => Response.json(places));
    const [time] = timeTools({ perDay: { local_time: 1, weather: 1 }, fetchImpl: f, now: () => new Date('2026-12-24T20:00:00Z') });
    expect((await time!.run({ place: 'Portland, Oregon' }, ctx())).data).toMatchObject({ place: 'Portland, Oregon, United States', local_time: expect.stringContaining('12:00'), time_zone: 'America/Los_Angeles' });
    await time!.run({ place: 'Portland, Oregon' }, ctx());
    expect(calls).toHaveLength(1);
  });

  it('reports current weather and today', async () => {
    const { f } = fake((url) => Response.json(url.includes('geocoding') ? places : forecast));
    const [, weather] = timeTools({ perDay: { local_time: 1, weather: 1 }, fetchImpl: f });
    expect((await weather!.run({ place: 'Portland weather' }, ctx())).data).toMatchObject({ now: 'light rain', temperature: '10°C (50°F)', wind_kmh: 12, today: 'unknown', chance_of_precipitation: '80%' });
  });

  it('says when a place is unknown, and throws on provider errors', async () => {
    const empty = fake(() => Response.json({})).f;
    for (const t of timeTools({ perDay: { local_time: 1, weather: 1 }, fetchImpl: empty })) {
      expect((await t.run({ place: `nowhere ${t.spec.name}` }, ctx())).data).toEqual({ error: 'place not found' });
    }
    await expect(geocode('broken town', signal, down)).rejects.toThrow('geocoding HTTP 503');
    const { f } = fake((url) => (url.includes('geocoding') ? Response.json({ results: [{ name: 'X', latitude: 1, longitude: 2, timezone: 'UTC' }] }) : new Response('', { status: 500 })));
    const [, weather] = timeTools({ perDay: { local_time: 1, weather: 1 }, fetchImpl: f });
    await expect(weather!.run({ place: 'x town' }, ctx())).rejects.toThrow('open-meteo HTTP 500');
  });
});

describe('flights', () => {
  it('adsb.lol: maps aircraft', async () => {
    const { f, calls } = fake(() => Response.json({ ac: [{ hex: 'a', flight: 'ASA1 ', alt_baro: 'ground', alt_geom: 50 }, { hex: 'b', alt_baro: 3000, gs: 100 }] }));
    const p = new AdsbLol(f);
    expect(await p.byRegistration('N1', signal)).toMatchObject([{ callsign: 'ASA1', onGround: true, altitudeFt: 50 }, { altitudeFt: 3000, speedKt: 100, onGround: false }]);
    await p.byCallsign('ASA1', signal);
    await p.near(47.5, -122.2, 12.6, signal);
    expect(calls.map((c) => c.url.replace('https://api.adsb.lol/v2/', ''))).toEqual(['reg/N1', 'callsign/ASA1', 'point/47.5000/-122.2000/13']);
    await expect(new AdsbLol(down).byCallsign('x', signal)).rejects.toThrow('adsb.lol HTTP 503');
    expect(await new AdsbLol(fake(() => Response.json({})).f).byCallsign('x', signal)).toEqual([]);
  });

  it('OpenSky: converts units, authenticates once and limits lookups to what it has', async () => {
    const { f, calls } = fake((url) => (url.includes('openid') ? Response.json({ access_token: 't', expires_in: 600 }) : Response.json({ time: 100, states: [['a7623e', 'N563VW ', '', 0, 90, -122, 47, 1000, false, 50, 90]] })));
    const p = new OpenSky({ clientId: 'i', clientSecret: 's' }, f);
    expect(await p.byRegistration('n563vw', signal)).toMatchObject([{ icao24: 'a7623e', registration: 'N563VW', altitudeFt: 3281, speedKt: 97, seenSecondsAgo: 10 }]);
    await p.near(47, -122, 13, signal);
    expect(calls.filter((c) => c.url.includes('openid'))).toHaveLength(1);
    expect(calls[1]!.init!.headers).toEqual({ authorization: 'Bearer t' });
    expect(calls[2]!.url).toContain('lamin=46.783');
    await expect(p.byRegistration('G-ABCD', signal)).rejects.toThrow('US N-numbers only');
    await expect(p.byCallsign()).rejects.toThrow('no cheap callsign lookup');
    const anon = new OpenSky({}, fake(() => Response.json({ time: 0, states: null })).f);
    expect(await anon.near(0, 0, 1, signal)).toEqual([]);
    await expect(new OpenSky({}, down).near(0, 0, 1, signal)).rejects.toThrow('opensky HTTP 503');
    await expect(new OpenSky({ clientId: 'i', clientSecret: 's' }, down).near(0, 0, 1, signal)).rejects.toThrow('opensky auth HTTP 503');
  });

  it('answers by registration, callsign or place, caching briefly', async () => {
    let asked = 0;
    const plane: Aircraft = { icao24: 'a', callsign: 'ASA1', registration: 'N563VW', type: 'C182', altitudeFt: 3049, speedKt: 120.4, track: 91, lat: 48, lon: -122, seenSecondsAgo: 1.6 };
    let found = [plane];
    const p: FlightProvider = { name: 'fake', byRegistration: async () => (asked++, found), byCallsign: async () => found, near: async () => [plane, { icao24: 'g', onGround: true }] };
    const t = flightsTool(p, { perDay: 1 });
    expect((await t.run({ registration: 'n563vw' }, ctx())).data).toMatchObject({ registration: 'N563VW', seen: [{ status: 'airborne', altitude_ft: 3000, ground_speed_kt: 120, direction: 'heading east', last_seen_seconds_ago: 2 }] });
    await t.run({ registration: 'N563VW' }, ctx());
    expect(asked).toBe(1);
    expect((await t.run({ callsign: 'asa1' }, ctx())).data).toMatchObject({ callsign: 'ASA1', seen: [{ aircraft_type: 'C182' }] });
    found = [];
    expect((await t.run({ callsign: 'none1' }, ctx())).data).toMatchObject({ note: 'not currently seen' });
    expect((await t.run({ registration: 'N1' }, ctx())).data).toMatchObject({ note: expect.stringContaining('probably not flying') });
    vi.stubGlobal('fetch', async () => Response.json({ results: [{ name: 'Renton', latitude: 47.5, longitude: -122.2, timezone: 'UTC' }] }));
    expect((await t.run({ near: 'Renton flights' }, ctx())).data).toMatchObject({ airborne_count: 1, examples: [{ position: expect.stringMatching(/^\d+ miles north/) }] });
    vi.stubGlobal('fetch', async () => Response.json({}));
    expect((await t.run({ near: 'Atlantis' }, ctx())).data).toEqual({ error: 'place not found' });
    expect((await t.run({}, ctx())).data).toEqual({ error: 'give a registration, a callsign or a place' });
  });
});

describe('fetch_page', () => {
  const tool = fetchPageTool({ maxBytes: 60, timeoutMs: 1000, maxChars: 500, perDay: 1 });
  const read = (url: string) => tool.run({ result: 1 }, ctx([{ name: 'Site', url, date: '1d' }]));
  const html = (body: string, type = 'text/html') => new Response(body, { headers: { 'content-type': type } });
  const site = (page: () => Response, robots = () => new Response('', { status: 404 })) => (url: string) => (url.endsWith('/robots.txt') ? robots() : page());

  it('opens only this turn’s results', async () => {
    expect((await tool.run({ result: 3 }, ctx())).data).toEqual({ error: 'no such result in this answer; search first' });
  });

  it('reads the page text, marking a capped one as partial', async () => {
    net.respond = site(() => html('<p>Open daily.</p>'));
    expect((await read('https://a.example.com/p')).data).toEqual({ source: 'Site', age: '1d', text: 'Open daily.' });
    net.respond = site(() => html(`<p>${'word '.repeat(40)}</p>`, 'text/plain'));
    expect((await read('https://a.example.com/long')).data).toMatchObject({ partial: true });
  });

  it('respects robots.txt and reports pages it cannot read', async () => {
    net.respond = site(() => html('secret'), () => html('User-agent: *\nDisallow: /private', 'text/plain'));
    expect((await read('https://b.example.com/private/x')).data).toMatchObject({ error: expect.stringContaining('does not allow') });
    net.respond = site(() => html('secret'), () => new Response('', { status: 403 }));
    expect((await read('https://c.example.com/x')).data).toMatchObject({ error: expect.stringContaining('does not allow') });
    net.respond = site(() => new Response('', { status: 500 }));
    expect((await read('https://d.example.com/x')).data).toEqual({ source: 'Site', error: 'HTTP 500' });
    net.respond = site(() => html('%PDF', 'application/pdf'));
    expect((await read('https://e.example.com/x')).data).toEqual({ source: 'Site', error: 'not a text page' });
  });

  it('follows redirects only within the site, a few times', async () => {
    const to = (location: string) => new Response(null, { status: 302, headers: { location } });
    net.respond = (url) => (url.endsWith('robots.txt') ? new Response('', { status: 404 }) : url.endsWith('/a') ? to('/b') : html('<p>There.</p>'));
    expect((await read('https://f.example.com/a')).data).toMatchObject({ text: 'There.' });
    net.respond = site(() => to('https://evil.example.net/'));
    await expect(read('https://g.example.com/a')).rejects.toThrow('another site');
    net.respond = site(() => to('/loop'));
    await expect(read('https://h.example.com/a')).rejects.toThrow('too many redirects');
    const refused = ['https://127.0.0.1/', 'https://169.254.169.254/latest/meta-data/', 'https://192.168.1.50/', 'https://[::1]/', 'http://i.example.com/', 'https://i.example.com:8443/', 'https://nas.local/', '//searxng.searxng.svc/'];
    for (const target of refused) {
      net.respond = site(() => to(target));
      net.calls.length = 0;
      await expect(read('https://i.example.com/a')).rejects.toThrow(/private address|https only|port 443 only|not a public hostname/);
      expect(net.calls.filter((u) => !u.endsWith('/robots.txt'))).toEqual(['https://i.example.com/a']);
    }
  });
});

describe('recall_owyn', () => {
  it('returns excerpts and meters the embedding tokens', async () => {
    let tokens = 0;
    let notes = 'the notes';
    const kb = { search: async () => ({ hits: [], tokens: 4 }), notes: () => notes } as never;
    const t = recallTool(kb, { perDay: 1, meter: (n) => (tokens += n) });
    expect((await t.run({ query: 'plane' }, ctx())).data).toEqual({ excerpts: 'the notes' });
    notes = '';
    expect((await t.run({ query: 'plane' }, ctx())).data).toEqual({ excerpts: 'nothing found in his public writing' });
    expect(tokens).toBe(8);
  });
});

describe('createTools', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, saved);
  });
  async function build(vars: Record<string, string>, knowledge?: unknown) {
    for (const k of Object.keys(process.env)) if (!['PATH', 'HOME', 'TMPDIR', 'NODE_ENV'].includes(k) && !k.startsWith('VITEST')) delete process.env[k];
    Object.assign(process.env, vars);
    vi.resetModules();
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
    const { createTools } = await import('../src/tools/index.ts');
    const { registry, notes } = createTools({ usedToday: () => 0, paidAllowed: () => true, meter: () => {} }, knowledge as never);
    return { names: registry?.names ?? [], notes: notes.join('; ') };
  }
  const fixture = () => {
    const file = join(mkdtempSync(join(tmpdir(), 'owyn-fix-')), 'search.json');
    writeFileSync(file, JSON.stringify({ results: [] }));
    return file;
  };

  it('is off without TOOLS=on', async () => {
    expect(await build({})).toEqual({ names: [], notes: 'off (TOOLS)' });
  });

  it('offers only what is configured and allowed', async () => {
    const free = await build({ TOOLS: 'on' });
    expect(free.names).toEqual(['local_time', 'weather', 'flights']);
    expect(free.notes).toContain('search off');
    expect((await build({ TOOLS: 'on', TOOLS_ALLOW: 'weather' })).names).toEqual(['weather']);
    const none = await build({ TOOLS: 'on', WEATHER_TOOLS: 'off', FLIGHTS_PROVIDER: 'off' });
    expect(none).toMatchObject({ names: [], notes: expect.stringContaining('no tools configured') });
  });

  it.each([
    [{ BRAVE_SEARCH_API_KEY: 'k' }, 'brave'],
    [{ SEARCH_PROVIDER: 'tavily', TAVILY_API_KEY: 'k' }, 'tavily'],
    [{ SEARCH_PROVIDER: 'searxng', SEARXNG_URL: 'http://searx.test' }, 'searxng'],
  ])('enables search and fetch_page with %o', async (vars, name) => {
    const got = await build({ TOOLS: 'on', FLIGHTS_PROVIDER: 'opensky', ...vars });
    expect(got.names).toEqual(['web_search', 'news', 'fetch_page', 'local_time', 'weather', 'flights']);
    expect(got.notes).toContain(`search ${name}`);
  });

  it('builds news sources from NEWS_PROVIDERS, with or without search', async () => {
    const feeds = '/nonexistent/feeds.json';
    const got = await build({ TOOLS: 'on', SEARCH_PROVIDER: 'fixture', SEARCH_FIXTURE_FILE: fixture(), NEWS_PROVIDERS: 'rss,gdelt,search,bogus', NEWS_FEEDS_FILE: feeds });
    expect(got.notes).toContain('news feeds off');
    expect(got.notes).toContain('news source bogus unavailable');
    expect(got.notes).toContain('gdelt');
    const only = await build({ TOOLS: 'on', NEWS_PROVIDERS: 'rss,gdelt' });
    expect(only.names).toEqual(['news', 'fetch_page', 'local_time', 'weather', 'flights']);
  });

  it('adds recall_owyn in tool mode', async () => {
    expect((await build({ TOOLS: 'on', KNOWLEDGE_MODE: 'tool' }, {})).names).toContain('recall_owyn');
    expect((await build({ TOOLS: 'on', KNOWLEDGE_MODE: 'auto' }, {})).names).not.toContain('recall_owyn');
  });
});
