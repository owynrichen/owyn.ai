// Public client config from the server (/api/config): non-secret switches like the Turnstile site key and the voice
// latency knobs.
import type { ServiceState, VoiceTuning } from '../../shared/protocol';

export type ClientConfig = { turnstileSiteKey: string | null; serviceState?: ServiceState; voice?: VoiceTuning; /** "what do you see?" is on */ vision?: boolean; /** problem reports: for everyone, or only with the operator's code */ reports?: 'on' | 'operator' };

let cached: Promise<ClientConfig> | null = null;

export function clientConfig(): Promise<ClientConfig> {
  cached ??= fetch('/api/config', { cache: 'no-store' })
    .then((r) => (r.ok ? (r.json() as Promise<ClientConfig>) : { turnstileSiteKey: null }))
    .catch(() => ({ turnstileSiteKey: null }));
  return cached;
}
