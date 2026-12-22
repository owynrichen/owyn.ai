// Public client config from the server (/api/config): non-secret switches like the Turnstile site key.
import type { ServiceState } from '../../shared/protocol';

export type ClientConfig = { turnstileSiteKey: string | null; serviceState?: ServiceState };

let cached: Promise<ClientConfig> | null = null;

export function clientConfig(): Promise<ClientConfig> {
  cached ??= fetch('/api/config', { cache: 'no-store' })
    .then((r) => (r.ok ? (r.json() as Promise<ClientConfig>) : { turnstileSiteKey: null }))
    .catch(() => ({ turnstileSiteKey: null }));
  return cached;
}
