// local_time and weather via Open-Meteo (free, no key: geocoding-api.open-meteo.com and api.open-meteo.com). The
// local time itself is computed here from the place's IANA time zone.
import type { Tool, ToolContext } from './registry.ts';
import { cleanUntrusted } from './untrusted.ts';

export type Place = { name: string; country?: string; region?: string; latitude: number; longitude: number; timezone: string };

const PLACE = { type: 'string', minLength: 2, maxLength: 80, description: 'city or place name, e.g. "Seattle, Washington" or "Tokyo"' };

const cache = new Map<string, { at: number; v: unknown }>();
async function cached<T>(key: string, ttlMs: number, f: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v as T;
  const v = await f();
  if (cache.size > 1000) cache.clear();
  cache.set(key, { at: Date.now(), v });
  return v;
}

export async function geocode(query: string, signal: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<Place | null> {
  // "Seattle, Washington": search the city, prefer a result whose region/country matches the rest
  const [name, ...rest] = query.split(',').map((s) => s.trim());
  const qualifier = rest.join(' ').toLowerCase();
  return cached(`geo:${query.toLowerCase()}`, 86_400_000, async () => {
    const res = await fetchImpl(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name: name!, count: '5', language: 'en', format: 'json' })}`, { signal });
    if (!res.ok) throw new Error(`geocoding HTTP ${res.status}`);
    const json = (await res.json()) as { results?: Array<{ name: string; country?: string; country_code?: string; admin1?: string; latitude: number; longitude: number; timezone?: string }> };
    const rows = (json.results ?? []).filter((r) => r.timezone);
    const pick =
      (qualifier && rows.find((r) => [r.admin1, r.country, r.country_code].some((x) => x && (qualifier.includes(x.toLowerCase()) || x.toLowerCase().includes(qualifier))))) || rows[0];
    return pick ? { name: pick.name, country: pick.country, region: pick.admin1, latitude: pick.latitude, longitude: pick.longitude, timezone: pick.timezone! } : null;
  });
}

const label = (p: Place) => cleanUntrusted([p.name, p.region, p.country].filter(Boolean).join(', '), 120).text;

// WMO weather interpretation codes (Open-Meteo docs)
const WMO: Record<number, string> = {
  0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog',
  51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 56: 'freezing drizzle', 57: 'freezing drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains', 80: 'rain showers', 81: 'rain showers',
  82: 'violent rain showers', 85: 'snow showers', 86: 'heavy snow showers', 95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with hail',
};

export function timeTools(o: { perDay: { local_time: number; weather: number }; fetchImpl?: typeof fetch; now?: () => Date }): Tool[] {
  const f = o.fetchImpl ?? fetch;
  return [
    {
      spec: {
        name: 'local_time',
        description: 'The current local date and time in a place.',
        parameters: { type: 'object', properties: { place: PLACE }, required: ['place'], additionalProperties: false },
      },
      perDay: o.perDay.local_time,
      async run(args, ctx: ToolContext) {
        const p = await geocode(String(args.place), ctx.signal, f);
        if (!p) return { data: { error: 'place not found' } };
        const now = o.now?.() ?? new Date();
        const local = new Intl.DateTimeFormat('en-US', { timeZone: p.timezone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(now);
        return { data: { place: label(p), local_time: local, time_zone: p.timezone } };
      },
    },
    {
      spec: {
        name: 'weather',
        description: "Current weather and today's forecast for a place (source: Open-Meteo).",
        parameters: { type: 'object', properties: { place: PLACE }, required: ['place'], additionalProperties: false },
      },
      perDay: o.perDay.weather,
      async run(args, ctx: ToolContext) {
        const p = await geocode(String(args.place), ctx.signal, f);
        if (!p) return { data: { error: 'place not found' } };
        const w = await cached(`wx:${p.latitude.toFixed(2)},${p.longitude.toFixed(2)}`, 600_000, async () => {
          const params = new URLSearchParams({
            latitude: String(p.latitude),
            longitude: String(p.longitude),
            current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation',
            daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code',
            forecast_days: '1',
            timezone: 'auto',
          });
          const res = await f(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: ctx.signal });
          if (!res.ok) throw new Error(`open-meteo HTTP ${res.status}`);
          return res.json() as Promise<{
            current?: { time: string; temperature_2m: number; apparent_temperature: number; weather_code: number; wind_speed_10m: number; precipitation: number };
            daily?: { temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: number[]; weather_code: number[] };
          }>;
        });
        const c = w.current;
        const d = w.daily;
        const cf = (x: number) => `${Math.round(x)}°C (${Math.round((x * 9) / 5 + 32)}°F)`;
        return {
          data: {
            source: 'Open-Meteo',
            place: label(p),
            ...(c
              ? { observed_local: c.time, now: WMO[c.weather_code] ?? 'unknown', temperature: cf(c.temperature_2m), feels_like: cf(c.apparent_temperature), wind_kmh: Math.round(c.wind_speed_10m) }
              : {}),
            ...(d?.temperature_2m_max?.length
              ? { today: WMO[d.weather_code[0]!] ?? 'unknown', high: cf(d.temperature_2m_max[0]!), low: cf(d.temperature_2m_min[0]!), chance_of_precipitation: `${d.precipitation_probability_max[0] ?? 0}%` }
              : {}),
          },
        };
      },
    },
  ];
}
