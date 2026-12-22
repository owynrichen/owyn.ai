// Outbound HTTP for provider calls (Workers AI, ElevenLabs, any OpenAI-compatible endpoint): one keep-alive pool per
// origin for the global fetch, so a turn's calls reuse warm TLS connections instead of a ~20-30 ms handshake each
// (undici's default drops idle sockets after 4 s, i.e. between most turns). `prewarm` opens connections early, when a
// visitor starts talking, so even the first turn after a quiet spell finds them warm.
import { Agent, setGlobalDispatcher } from 'undici';

export type HttpOptions = { keepAliveMs: number; connections: number; prewarmOrigins: string[] };

let origins: string[] = [];
const warmedAt = new Map<string, number>();
let keepAlive = 0;

export function configureHttp(o: HttpOptions) {
  keepAlive = o.keepAliveMs;
  origins = o.prewarmOrigins;
  if (o.keepAliveMs > 0) {
    setGlobalDispatcher(new Agent({ keepAliveTimeout: o.keepAliveMs, keepAliveMaxTimeout: o.keepAliveMs, connections: o.connections || null }));
  }
}

/** Opens (or refreshes) a connection to each provider origin; cheap HEAD requests, errors ignored. */
export function prewarm() {
  const now = Date.now();
  for (const origin of origins) {
    // a connection used in the last half of the keep-alive window is still open
    if (now - (warmedAt.get(origin) ?? 0) < keepAlive / 2) continue;
    warmedAt.set(origin, now);
    void fetch(origin, { method: 'HEAD', signal: AbortSignal.timeout(3000) })
      .then((r) => r.body?.cancel())
      .catch(() => {});
  }
}
