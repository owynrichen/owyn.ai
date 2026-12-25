// Browser security headers for every response, and the https redirect. The CSP lists what the client really loads: its
// own scripts, workers and WebAssembly (onnxruntime, MediaPipe), inline styles, the Turnstile widget, and the kiosk
// agent on loopback (src/kiosk.ts). docs/architecture/security.md, "Browser headers".
import type { IncomingHttpHeaders } from 'node:http';

const TURNSTILE = 'https://challenges.cloudflare.com';

const CSP = [
  "default-src 'self'",
  `script-src 'self' 'wasm-unsafe-eval' ${TURNSTILE}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data: http://127.0.0.1:*",
  `frame-src ${TURNSTILE}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': CSP,
  // ignored by browsers over plain http, so local runs are unaffected
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), display-capture=()',
  'cross-origin-opener-policy': 'same-origin',
};

/**
 * Where to send a visitor who reached Cloudflare over plain http (Cf-Visitor says so; Traefik only ever sees http), or
 * null. Only to one of the site's own origins, never to a host the client made up.
 */
export function httpsRedirect(headers: IncomingHttpHeaders, url: string, origins: readonly string[]): string | null {
  if (!/"scheme"\s*:\s*"http"/.test(String(headers['cf-visitor'] ?? ''))) return null;
  const origin = `https://${headers.host ?? ''}`;
  return origins.includes(origin) && url.startsWith('/') ? origin + url : null;
}
