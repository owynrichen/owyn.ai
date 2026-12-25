// The client address used for per-IP limits. Traefik sits behind the cloudflared host, so the socket address is
// Traefik's and the real client is in Cloudflare's Cf-Connecting-Ip. That header is believed only when the hop that
// reached Traefik (the last X-Forwarded-For entry Traefik appended, else the socket) is in TRUSTED_PROXY_CIDRS;
// otherwise a LAN client could pick its own address. With no CIDRs configured it is trusted from anyone and startup
// warns (same approach as wiz-war's clientIp).
import { BlockList, isIP } from 'node:net';
import type { IncomingHttpHeaders } from 'node:http';
import { groups6 } from '../ip.ts';

const lists = new Map<string, BlockList>();

export function inCidrs(addr: string, cidrs: string[]): boolean {
  const a = addr.replace(/^::ffff:/, '');
  const family = isIP(a);
  if (!family) return false;
  const key = cidrs.join(',');
  let list = lists.get(key);
  if (!list) {
    list = new BlockList();
    for (const c of cidrs) {
      const [base, bits] = c.split('/');
      const f = isIP(base ?? '');
      if (!f) continue;
      const type = f === 4 ? 'ipv4' : 'ipv6';
      if (bits === undefined) list.addAddress(base!, type);
      else if (Number.isInteger(Number(bits))) list.addSubnet(base!, Number(bits), type);
    }
    lists.set(key, list);
  }
  return list.check(a, family === 4 ? 'ipv4' : 'ipv6');
}

export type ClientAddress = { ip: string; trusted: boolean; hop: string };

export function clientIp(headers: IncomingHttpHeaders, remote: string | undefined, trustedCidrs: string[]): ClientAddress {
  const xff = String(headers['x-forwarded-for'] ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const hop = (xff[xff.length - 1] ?? remote ?? 'unknown').replace(/^::ffff:/, '');
  const cf = String(headers['cf-connecting-ip'] ?? '').trim();
  const trusted = trustedCidrs.length === 0 || inCidrs(hop, trustedCidrs);
  if (trusted && isIP(cf)) return { ip: cf, trusted: true, hop };
  return { ip: hop, trusted: false, hop };
}

/** What the per-visitor limits count by: the IPv4 address, or the IPv6 /64 (one home or phone holds a whole /64). */
export function limitKey(ip: string): string {
  const g = isIP(ip) === 6 ? groups6(ip) : null;
  return g ? `${g.slice(0, 4).map((x) => x.toString(16)).join(':')}::/64` : ip;
}
