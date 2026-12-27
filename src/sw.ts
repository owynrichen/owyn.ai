// The asset cache's service worker, built to /sw.js (docs/architecture/client.md, "Asset caching"). It keeps versioned
// files (`?v=hash`, and the hashed WASM in /assets/) in Cache Storage and nothing else: no page, no API, no socket, and
// only answers the server marked immutable. Self-contained: it must build without imports.

/** same value as ASSET_CACHE_PREFIX (shared/assets.ts) */
const PREFIX = 'owyn-assets-';
const CACHE = `${PREFIX}v1`;
/** oldest entries are dropped beyond this */
const CAP = 200 * 1024 * 1024;
const SIZE = 'x-asset-size';

type Waitable = { waitUntil(p: Promise<unknown>): void };
type FetchEvent = Waitable & { request: Request; respondWith(r: Promise<Response>): void };
type Scope = {
  location: { origin: string };
  registration: { unregister(): Promise<boolean> };
  clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: string, listener: (e: never) => void): void;
};
const sw = self as unknown as Scope;

let off = false;
let queue: Promise<unknown> = Promise.resolve();
/** cache writes one at a time, so the size cap adds up; a full or broken cache is not an error for the page */
const serial = (fn: () => Promise<unknown>) => (queue = queue.then(fn).catch(() => {}));

const cacheable = (u: URL) =>
  u.origin === sw.location.origin &&
  !/^\/(api|ws|metrics)(\/|$)/.test(u.pathname) &&
  (u.pathname.startsWith('/assets/') ? u.pathname.endsWith('.wasm') : u.searchParams.has('v'));

/** what replaces what: the path, without Vite's hash for the WASM in /assets/ */
const stem = (url: string) => new URL(url).pathname.replace(/^(\/assets\/.+)-[\w-]{8}\.wasm$/, '$1.wasm');

async function store(url: string, res: Response) {
  const body = await res.blob();
  if (body.size > CAP) return;
  const cache = await caches.open(CACHE);
  const kept: Array<{ key: Request; size: number }> = [];
  for (const key of await cache.keys()) {
    if (stem(key.url) === stem(url)) await cache.delete(key);
    else kept.push({ key, size: Number((await cache.match(key))?.headers.get(SIZE) ?? 0) });
  }
  let total = kept.reduce((n, e) => n + e.size, body.size);
  for (const e of kept) {
    if (total <= CAP) break;
    await cache.delete(e.key);
    total -= e.size;
  }
  const headers = new Headers(res.headers);
  // the body is stored decoded
  headers.delete('content-encoding');
  headers.delete('content-length');
  headers.set(SIZE, String(body.size));
  await cache.put(url, new Response(body, { status: 200, headers }));
}

async function respond(e: FetchEvent): Promise<Response> {
  const url = e.request.url;
  const hit = await caches
    .open(CACHE)
    .then((c) => c.match(url, { ignoreVary: true }))
    .catch(() => undefined);
  if (hit) return hit;
  const res = await fetch(e.request);
  if (res.status === 200 && /immutable/.test(res.headers.get('cache-control') ?? '')) {
    const copy = res.clone();
    e.waitUntil(serial(() => store(url, copy)));
  }
  return res;
}

const clear = async () => {
  for (const name of await caches.keys()) if (name.startsWith(PREFIX)) await caches.delete(name);
};

/** drops versions the current build no longer uses */
async function prune(manifest: Record<string, string>) {
  const cache = await caches.open(CACHE);
  for (const key of await cache.keys()) {
    const u = new URL(key.url);
    if (!u.pathname.startsWith('/assets/') && manifest[u.pathname] !== u.searchParams.get('v')) await cache.delete(key);
  }
}

sw.addEventListener('install', (e: Waitable) => e.waitUntil(sw.skipWaiting()));

sw.addEventListener('activate', (e: Waitable) =>
  e.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
      await sw.clients.claim();
    })(),
  ),
);

sw.addEventListener('message', (e: Waitable & { data?: { type?: string; manifest?: Record<string, string> } }) => {
  const { type, manifest } = e.data ?? {};
  if (type === 'assets' && manifest) e.waitUntil(serial(() => prune(manifest)));
});

sw.addEventListener('fetch', (e: FetchEvent) => {
  const { request } = e;
  const u = new URL(request.url);
  // the kill switch: opening the page with ?nosw=1 removes this worker and its cache
  if (request.mode === 'navigate' && u.searchParams.has('nosw') && !/^(0|false|off|no)$/i.test(u.searchParams.get('nosw')!)) {
    off = true;
    e.waitUntil(Promise.all([sw.registration.unregister(), clear()]));
  }
  if (off || request.method !== 'GET' || request.headers.has('range') || !cacheable(u)) return;
  e.respondWith(respond(e));
});

// no exports in the output; this makes the file a module for the tests
export {};
