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

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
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
 * The workers that see camera pictures (src/camera/detector.worker.ts, src/vision/cover.worker.ts) run MediaPipe's
 * loader as text, which needs 'unsafe-eval'. A worker follows the policy its own script is served with, so only they
 * get that, with nothing but this origin to load from or talk to.
 */
const DETECTOR_WORKER = /^\/assets\/(?:detector|cover)\.worker-[\w-]+\.js$/;
const DETECTOR_CSP = "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'";

/** the asset cache (src/sw.ts) only ever loads from this origin */
const SW_CSP = "default-src 'none'; connect-src 'self'";

export function securityHeaders(path: string): Readonly<Record<string, string>> {
  const csp = DETECTOR_WORKER.test(path) ? DETECTOR_CSP : path === '/sw.js' ? SW_CSP : null;
  return csp ? { ...SECURITY_HEADERS, 'content-security-policy': csp } : SECURITY_HEADERS;
}

/**
 * Where to send a visitor who reached Cloudflare over plain http (Cf-Visitor says so; Traefik only ever sees http), or
 * null. Only to one of the site's own origins, never to a host the client made up.
 */
export function httpsRedirect(headers: IncomingHttpHeaders, url: string, origins: readonly string[]): string | null {
  if (!/"scheme"\s*:\s*"http"/.test(String(headers['cf-visitor'] ?? ''))) return null;
  const origin = `https://${headers.host ?? ''}`;
  return origins.includes(origin) && url.startsWith('/') ? origin + url : null;
}
