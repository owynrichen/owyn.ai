// Outbound HTTP for tools that touch URLs found on the web (fetch_page, robots.txt): SSRF-safe by construction.
// - https only, port 443 only (the NetworkPolicy allows nothing else either), no credentials in the URL
// - IP literals and every DNS answer are checked against private, loopback, link-local, CGNAT, multicast and
//   reserved ranges (v4 and v6, incl. v4-mapped v6); the connection goes to the address that was checked (the lookup
//   is the socket's own), so DNS rebinding between check and connect is impossible
// - redirects are followed by hand (max 3), each hop re-checked, and only within `sameSite` of the first URL
// - body size and total time are capped; only text/html and text/plain are read
// Fixed-API tools (search, weather, flights) use plain fetch to their known hosts.
import { BlockList, isIP } from 'node:net';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { Agent, fetch as ufetch } from 'undici';

const v4 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  v4.addSubnet(net, bits, 'ipv4');

/** the 8 16-bit groups of an IPv6 address (with an embedded dotted v4 tail), or null */
function groups6(ip: string): number[] | null {
  let s = ip.toLowerCase().replace(/%.*$/, '');
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const o = dotted[1]!.split('.').map(Number);
    s = s.slice(0, -dotted[1]!.length) + `${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`;
  }
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined && tail ? tail.split(':') : [];
  const fill = s.includes('::') ? 8 - h.length - t.length : 0;
  const all = [...h, ...Array(fill).fill('0'), ...t].map((x) => parseInt(x, 16));
  return all.length === 8 && all.every((x) => x >= 0 && x <= 0xffff) ? all : null;
}

/** true for a routable public address; anything unparseable is not public */
export function isPublicIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !v4.check(ip, 'ipv4');
  if (v !== 6) return false;
  const g = groups6(ip);
  if (!g) return false;
  const zero = (n: number) => g.slice(0, n).every((x) => x === 0);
  // v4-mapped (::ffff:a.b.c.d): judge the embedded address; v4-compatible, unspecified, loopback (::/96): blocked
  if (zero(5) && g[5] === 0xffff) return isPublicIp(`${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`);
  if (zero(6)) return false;
  // only global unicast 2000::/3, minus NAT64 (64:ff9b::/96 is outside it anyway), Teredo 2001::/32,
  // benchmarking 2001:2::/48, ORCHID 2001:10::/28, documentation 2001:db8::/32 and 6to4 2002::/16
  if ((g[0]! & 0xe000) !== 0x2000) return false;
  if (g[0] === 0x2001 && (g[1]! < 0x200 || g[1] === 0xdb8)) return false;
  if (g[0] === 0x2002) return false;
  return true;
}

export class BlockedUrlError extends Error {}

type Lookup = (hostname: string, options: { all?: boolean; family?: number }, cb: (err: Error | null, address: string | LookupAddress[], family?: number) => void) => void;

/** a socket lookup that refuses names resolving to any non-public address */
export const safeLookup: Lookup = (hostname, options, cb) => {
  dnsLookup(hostname, { all: true, family: options.family ?? 0 }, (err, addrs) => {
    if (err) return cb(err, '');
    const bad = addrs.find((a) => !isPublicIp(a.address));
    if (bad || !addrs.length) return cb(new BlockedUrlError(`${hostname} resolves to a non-public address`), '');
    if (options.all) return cb(null, addrs);
    cb(null, addrs[0]!.address, addrs[0]!.family);
  });
};

const agent = new Agent({ connect: { lookup: safeLookup as never }, keepAliveTimeout: 10_000, connections: 4 });

const MAX_URL_CHARS = 2048;

/** Checks a URL's shape before any network use; throws BlockedUrlError. */
export function checkUrl(raw: string): URL {
  if (raw.length > MAX_URL_CHARS) throw new BlockedUrlError('URL too long');
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new BlockedUrlError('not a URL');
  }
  if (u.protocol !== 'https:') throw new BlockedUrlError('https only');
  if (u.port && u.port !== '443') throw new BlockedUrlError('port 443 only');
  if (u.username || u.password) throw new BlockedUrlError('credentials in URL');
  // a trailing dot is the same name to DNS
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(host) && !isPublicIp(host)) throw new BlockedUrlError('private address');
  if (!isIP(host) && (!host.includes('.') || /\.(local|localhost|localdomain|internal|lan|home|arpa|corp|svc|cluster)$/i.test(host))) {
    throw new BlockedUrlError('not a public hostname');
  }
  return u;
}

/** registrable-ish site: the last two labels (three for short second-level labels like co.uk) */
export function site(host: string): string {
  const labels = host.toLowerCase().split('.');
  const n = labels.length >= 3 && labels.at(-2)!.length <= 3 && labels.at(-1)!.length === 2 ? 3 : 2;
  return labels.slice(-n).join('.');
}

export type SafeFetchOptions = { maxBytes: number; timeoutMs: number; signal?: AbortSignal; accept?: RegExp; userAgent: string; maxRedirects?: number };
export type SafeResponse = { url: string; status: number; contentType: string; body: string; truncated: boolean };

export async function safeFetch(raw: string, o: SafeFetchOptions): Promise<SafeResponse> {
  const signal = o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs)]) : AbortSignal.timeout(o.timeoutMs);
  let url = checkUrl(raw);
  const origin = site(url.hostname);
  for (let hop = 0; ; hop++) {
    const res = await ufetch(url, {
      dispatcher: agent,
      redirect: 'manual',
      signal,
      headers: { 'user-agent': o.userAgent, accept: 'text/html,text/plain;q=0.9', 'accept-language': 'en' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel();
      if (hop >= (o.maxRedirects ?? 3)) throw new BlockedUrlError('too many redirects');
      const next = checkUrl(new URL(res.headers.get('location')!, url).toString());
      if (site(next.hostname) !== origin) throw new BlockedUrlError('redirect to another site');
      url = next;
      continue;
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (!(o.accept ?? /^text\/(html|plain)/i).test(contentType)) {
      await res.body?.cancel();
      return { url: url.toString(), status: res.status, contentType, body: '', truncated: false };
    }
    let bytes = 0;
    let truncated = false;
    const parts: Buffer[] = [];
    for await (const chunk of res.body ?? []) {
      const b = Buffer.from(chunk as Uint8Array);
      if (bytes + b.length > o.maxBytes) {
        parts.push(b.subarray(0, o.maxBytes - bytes));
        truncated = true;
        break;
      }
      parts.push(b);
      bytes += b.length;
    }
    if (truncated) await res.body?.cancel().catch(() => {});
    return { url: url.toString(), status: res.status, contentType, body: Buffer.concat(parts).toString('utf8'), truncated };
  }
}
