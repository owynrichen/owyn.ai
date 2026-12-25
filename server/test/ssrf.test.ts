// fetch_page's network guard (server/src/tools/net.ts) with the real HTTP client and a fake resolver: names that point at
// the home network, the cluster or cloud metadata are refused at connect time, on the first request and on redirects.
import { afterEach, describe, expect, it, vi } from 'vitest';

const dns = vi.hoisted(() => ({ answers: [] as string[][], asked: [] as string[] }));
vi.mock('node:dns', async (original) => ({
  ...(await original<typeof import('node:dns')>()),
  lookup: (host: string, _o: unknown, cb: (e: Error | null, a: Array<{ address: string; family: number }>) => void) => {
    dns.asked.push(host);
    const now = dns.answers.length > 1 ? dns.answers.shift()! : dns.answers[0]!;
    cb(null, now.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
  },
}));
const { BlockedUrlError, checkUrl, safeFetch, safeLookup } = await import('../src/tools/net.ts');

const get = (url: string) => safeFetch(url, { maxBytes: 100, timeoutMs: 2000, userAgent: 't' });
const resolve = (host: string) => new Promise((ok) => safeLookup(host, { all: true }, (err, a) => ok(err ?? a)));

afterEach(() => {
  dns.answers = [];
  dns.asked.length = 0;
});

describe('SSRF', () => {
  it.each([
    ['the NAS', '192.168.1.50'],
    ['a cluster service', '10.43.0.1'],
    ['a pod', '10.42.0.7'],
    ['the art PC over WARP', '100.64.0.9'],
    ['cloud metadata', '169.254.169.254'],
    ['loopback', '127.0.0.1'],
    ['any address', '0.0.0.0'],
    ['IPv6 loopback', '::1'],
    ['IPv6 unique local', 'fd00::1'],
    ['IPv6 link local', 'fe80::1'],
    ['a v4-mapped private address', '::ffff:192.168.1.50'],
    ['a NAT64 private address', '64:ff9b::c0a8:132'],
  ])('refuses a public name that resolves to %s', async (_what, address) => {
    dns.answers = [[address]];
    const err = await get('https://innocent.example.com/').catch((e) => e);
    expect(err.cause).toBeInstanceOf(BlockedUrlError);
    expect(dns.asked).toEqual(['innocent.example.com']);
  });

  it('refuses a name with one private address among public ones', async () => {
    dns.answers = [['1.1.1.1', '192.168.1.1']];
    expect(await resolve('mixed.example.com')).toBeInstanceOf(BlockedUrlError);
  });

  it('checks every lookup, so a name that changes after the first answer (DNS rebinding) is refused', async () => {
    dns.answers = [['1.1.1.1'], ['192.168.1.1']];
    expect(await resolve('rebind.example.com')).toEqual([{ address: '1.1.1.1', family: 4 }]);
    expect(await resolve('rebind.example.com')).toBeInstanceOf(BlockedUrlError);
  });

  it.each([
    'https://2130706433/', // 127.0.0.1 as a number
    'https://0x7f.1/',
    'https://0300.0250.1.1/', // 192.168.1.1 in octal
    'https://[::ffff:10.43.0.1]/',
    'https://localhost./',
    'https://searxng.searxng.svc:443/',
    'https://owyn-ai.owyn-ai.svc.cluster.local./',
    'https://metadata.google.internal/',
    'http://example.com/',
    'https://example.com:8443/',
    'https://example.com:6443/',
    'https://user@example.com/',
    'file:///etc/passwd',
    `https://example.com/${'a'.repeat(3000)}`,
  ])('refuses %s without asking DNS', async (url) => {
    expect(() => checkUrl(url)).toThrow(BlockedUrlError);
    await expect(get(url)).rejects.toBeInstanceOf(BlockedUrlError);
    expect(dns.asked).toEqual([]);
  });
});
