// Cloudflare Turnstile server-side check (https://developers.cloudflare.com/turnstile/get-started/server-side-validation/).
// A token is single use and valid for 300 s; the client gets a fresh one for every session.start.

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export type TurnstileResult = { ok: boolean; reason?: string };

export async function verifyTurnstile(
  secret: string,
  token: string | undefined,
  ip: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<TurnstileResult> {
  if (!token || typeof token !== 'string' || token.length > 2048) return { ok: false, reason: 'missing' };
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set('remoteip', ip);
    const res = await fetchImpl(SITEVERIFY, { method: 'POST', body, signal: AbortSignal.timeout(5000) });
    const json = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
    return json.success ? { ok: true } : { ok: false, reason: json['error-codes']?.[0] ?? 'rejected' };
  } catch {
    return { ok: false, reason: 'unreachable' };
  }
}
