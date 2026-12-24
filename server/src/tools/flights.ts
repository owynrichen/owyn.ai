// flights: live aircraft from ADS-B. "Is N563VW flying?" (registration), a flight number/callsign, or aircraft near
// a place. Providers (FLIGHTS_PROVIDER): adsb.lol (default: free, no key, ODbL data; api.adsb.lol/v2) or the OpenSky
// Network REST API (anonymous: 400 credits a day; optional OAuth client for 4,000). Answers are cached briefly so
// repeated questions don't spend the provider's rate limit.
import type { Tool, ToolContext } from './registry.ts';
import { geocode } from './time-weather.ts';
import { cleanUntrusted } from './untrusted.ts';

export type Aircraft = { icao24: string; callsign?: string; registration?: string; type?: string; altitudeFt?: number; speedKt?: number; track?: number; lat?: number; lon?: number; onGround?: boolean; seenSecondsAgo?: number };

export interface FlightProvider {
  readonly name: string;
  byRegistration(reg: string, signal: AbortSignal): Promise<Aircraft[]>;
  byCallsign(callsign: string, signal: AbortSignal): Promise<Aircraft[]>;
  near(lat: number, lon: number, radiusNm: number, signal: AbortSignal): Promise<Aircraft[]>;
}

// ---- US N-number -> ICAO 24-bit address (the FAA's algorithmic block a00001-adf7c7) ----
const CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O
const SUFFIX = 1 + CHARSET.length * (1 + CHARSET.length); // 601
const B4 = 1 + CHARSET.length + 10; // 35
const B3 = 10 * B4 + SUFFIX; // 951
const B2 = 10 * B3 + SUFFIX; // 10111
const B1 = 10 * B2 + SUFFIX; // 101711

const suffixOffset = (s: string) => (s.length ? (CHARSET.length + 1) * CHARSET.indexOf(s[0]!) + 1 + (s.length === 2 ? CHARSET.indexOf(s[1]!) + 1 : 0) : 0);

/** "N563VW" -> "a7623e"; null if it isn't a valid US registration */
export function nNumberToIcao(reg: string): string | null {
  const n = reg.toUpperCase().replace(/-/g, '');
  if (!/^N[1-9][0-9]{0,4}[A-HJ-NP-Z]{0,2}$/.test(n) || n.length > 6) return null;
  const s = n.slice(1);
  let out = 0xa00001 + (Number(s[0]) - 1) * B1;
  const buckets = [B2, B3, B4];
  for (let i = 1; i < s.length; i++) {
    const ch = s[i]!;
    if (CHARSET.includes(ch)) {
      if (i === 4) return (out + 1 + CHARSET.indexOf(ch)).toString(16);
      const rest = s.slice(i);
      if (rest.length > 2 || /\d/.test(rest)) return null;
      return (out + suffixOffset(rest)).toString(16);
    }
    if (i === 4) return (out + 1 + CHARSET.length + Number(ch)).toString(16);
    out += SUFFIX + Number(ch) * buckets[i - 1]!;
  }
  return out.toString(16);
}

export class AdsbLol implements FlightProvider {
  readonly name = 'adsb.lol';
  constructor(private fetchImpl: typeof fetch = fetch) {}
  private async get(path: string, signal: AbortSignal): Promise<Aircraft[]> {
    const res = await this.fetchImpl(`https://api.adsb.lol/v2/${path}`, { signal, headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`adsb.lol HTTP ${res.status}`);
    type A = { hex: string; flight?: string; r?: string; t?: string; alt_baro?: number | 'ground'; alt_geom?: number; gs?: number; track?: number; lat?: number; lon?: number; seen?: number };
    const json = (await res.json()) as { ac?: A[] };
    return (json.ac ?? []).map((a) => ({
      icao24: a.hex,
      callsign: a.flight?.trim() || undefined,
      registration: a.r,
      type: a.t,
      altitudeFt: typeof a.alt_baro === 'number' ? a.alt_baro : a.alt_geom,
      onGround: a.alt_baro === 'ground',
      speedKt: a.gs,
      track: a.track,
      lat: a.lat,
      lon: a.lon,
      seenSecondsAgo: a.seen,
    }));
  }
  byRegistration(reg: string, signal: AbortSignal) {
    return this.get(`reg/${encodeURIComponent(reg)}`, signal);
  }
  byCallsign(cs: string, signal: AbortSignal) {
    return this.get(`callsign/${encodeURIComponent(cs)}`, signal);
  }
  near(lat: number, lon: number, radiusNm: number, signal: AbortSignal) {
    return this.get(`point/${lat.toFixed(4)}/${lon.toFixed(4)}/${Math.round(radiusNm)}`, signal);
  }
}

export class OpenSky implements FlightProvider {
  readonly name = 'OpenSky Network';
  private token: { value: string; exp: number } | null = null;
  constructor(private o: { clientId?: string; clientSecret?: string }, private fetchImpl: typeof fetch = fetch) {}

  private async auth(signal: AbortSignal): Promise<Record<string, string>> {
    if (!this.o.clientId || !this.o.clientSecret) return {};
    if (!this.token || Date.now() > this.token.exp) {
      const res = await this.fetchImpl('https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token', {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: this.o.clientId, client_secret: this.o.clientSecret }),
      });
      if (!res.ok) throw new Error(`opensky auth HTTP ${res.status}`);
      const j = (await res.json()) as { access_token: string; expires_in?: number };
      this.token = { value: j.access_token, exp: Date.now() + ((j.expires_in ?? 1800) - 60) * 1000 };
    }
    return { authorization: `Bearer ${this.token.value}` };
  }

  private async states(query: string, signal: AbortSignal): Promise<Aircraft[]> {
    const res = await this.fetchImpl(`https://opensky-network.org/api/states/all?${query}`, { signal, headers: await this.auth(signal) });
    if (!res.ok) throw new Error(`opensky HTTP ${res.status}`);
    const json = (await res.json()) as { time: number; states?: unknown[][] | null };
    return (json.states ?? []).map((s) => ({
      icao24: String(s[0]),
      callsign: String(s[1] ?? '').trim() || undefined,
      lon: s[5] as number,
      lat: s[6] as number,
      altitudeFt: typeof s[7] === 'number' ? Math.round((s[7] as number) * 3.281) : undefined,
      onGround: !!s[8],
      speedKt: typeof s[9] === 'number' ? Math.round((s[9] as number) * 1.944) : undefined,
      track: s[10] as number,
      seenSecondsAgo: typeof s[4] === 'number' ? Math.max(0, json.time - (s[4] as number)) : undefined,
    }));
  }
  async byRegistration(reg: string, signal: AbortSignal) {
    const hex = nNumberToIcao(reg);
    if (!hex) throw new Error('OpenSky lookups by registration work for US N-numbers only');
    return (await this.states(`icao24=${hex}`, signal)).map((a) => ({ ...a, registration: reg.toUpperCase() }));
  }
  async byCallsign(): Promise<Aircraft[]> {
    throw new Error('OpenSky has no cheap callsign lookup');
  }
  near(lat: number, lon: number, radiusNm: number, signal: AbortSignal) {
    const dLat = radiusNm / 60;
    const dLon = radiusNm / (60 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
    return this.states(`lamin=${(lat - dLat).toFixed(3)}&lomin=${(lon - dLon).toFixed(3)}&lamax=${(lat + dLat).toFixed(3)}&lomax=${(lon + dLon).toFixed(3)}`, signal);
  }
}

const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
function relative(fromLat: number, fromLon: number, lat: number, lon: number) {
  const R = 3440; // nautical miles
  const toRad = Math.PI / 180;
  const dLat = (lat - fromLat) * toRad;
  const dLon = (lon - fromLon) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(fromLat * toRad) * Math.cos(lat * toRad) * Math.sin(dLon / 2) ** 2;
  const nm = 2 * R * Math.asin(Math.sqrt(a));
  const y = Math.sin(dLon) * Math.cos(lat * toRad);
  const x = Math.cos(fromLat * toRad) * Math.sin(lat * toRad) - Math.sin(fromLat * toRad) * Math.cos(lat * toRad) * Math.cos(dLon);
  const bearing = (Math.atan2(y, x) / toRad + 360) % 360;
  return { miles: Math.round(nm * 1.151), direction: COMPASS[Math.round(bearing / 45) % 8]! };
}

const COMPASS_TRACK = (t?: number) => (t === undefined ? undefined : `heading ${COMPASS[Math.round(t / 45) % 8]}`);

export function flightsTool(p: FlightProvider, o: { perDay: number }): Tool {
  const cache = new Map<string, { at: number; v: Aircraft[] }>();
  const get = async (key: string, f: () => Promise<Aircraft[]>) => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 20_000) return hit.v;
    const v = await f();
    if (cache.size > 200) cache.clear();
    cache.set(key, { at: Date.now(), v });
    return v;
  };
  const describe = (a: Aircraft, from?: { lat: number; lon: number }) => ({
    ...(a.callsign ? { callsign: cleanUntrusted(a.callsign, 10).text } : {}),
    ...(a.registration ? { registration: cleanUntrusted(a.registration, 10).text } : {}),
    ...(a.type ? { aircraft_type: cleanUntrusted(a.type, 10).text } : {}),
    status: a.onGround ? 'on the ground' : 'airborne',
    ...(a.altitudeFt !== undefined && !a.onGround ? { altitude_ft: Math.round(a.altitudeFt / 100) * 100 } : {}),
    ...(a.speedKt !== undefined ? { ground_speed_kt: Math.round(a.speedKt) } : {}),
    ...(COMPASS_TRACK(a.track) ? { direction: COMPASS_TRACK(a.track) } : {}),
    ...(from && a.lat !== undefined && a.lon !== undefined ? { position: (({ miles, direction }) => `${miles} miles ${direction} of there`)(relative(from.lat, from.lon, a.lat, a.lon)) } : {}),
    ...(a.seenSecondsAgo !== undefined ? { last_seen_seconds_ago: Math.round(a.seenSecondsAgo) } : {}),
  });
  return {
    spec: {
      name: 'flights',
      description:
        'Live aircraft positions from ADS-B: whether a plane is flying right now (by registration like N563VW, or a flight callsign like UAL123), or aircraft flying near a place. Coverage is volunteer-run and can miss aircraft.',
      parameters: {
        type: 'object',
        properties: {
          registration: { type: 'string', pattern: '^[A-Za-z0-9-]{2,8}$', description: 'aircraft registration / tail number, e.g. N563VW' },
          callsign: { type: 'string', pattern: '^[A-Za-z0-9]{2,8}$', description: 'flight callsign, e.g. ASA123' },
          near: { type: 'string', minLength: 2, maxLength: 80, description: 'a place, for aircraft within about 15 miles' },
        },
        additionalProperties: false,
      },
    },
    perDay: o.perDay,
    async run(args, ctx: ToolContext) {
      const source = p.name;
      if (args.registration) {
        const reg = String(args.registration).toUpperCase();
        const ac = await get(`reg:${reg}`, () => p.byRegistration(reg, ctx.signal));
        return { data: { source, registration: reg, ...(ac.length ? { seen: ac.slice(0, 2).map((a) => describe(a)) } : { seen: [], note: 'not currently seen by the receiver network: probably not flying (or out of coverage)' }) } };
      }
      if (args.callsign) {
        const cs = String(args.callsign).toUpperCase();
        const ac = await get(`cs:${cs}`, () => p.byCallsign(cs, ctx.signal));
        return { data: { source, callsign: cs, ...(ac.length ? { seen: ac.slice(0, 2).map((a) => describe(a)) } : { seen: [], note: 'not currently seen' }) } };
      }
      if (args.near) {
        const place = await geocode(String(args.near), ctx.signal);
        if (!place) return { data: { error: 'place not found' } };
        const ac = (await get(`near:${place.latitude.toFixed(2)},${place.longitude.toFixed(2)}`, () => p.near(place.latitude, place.longitude, 13, ctx.signal))).filter((a) => !a.onGround);
        const from = { lat: place.latitude, lon: place.longitude };
        return { data: { source, near: cleanUntrusted(place.name, 80).text, airborne_count: ac.length, examples: ac.slice(0, 4).map((a) => describe(a, from)) } };
      }
      return { data: { error: 'give a registration, a callsign or a place' } };
    },
  };
}
