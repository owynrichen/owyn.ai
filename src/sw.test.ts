// The asset cache's service worker against fake Cache Storage and fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASSET_CACHE_PREFIX } from '../shared/assets';

const ORIGIN = 'https://owyn.ai';
const IMMUTABLE = 'public, max-age=31536000, immutable';

class FakeCache {
  map = new Map<string, Response>();
  async match(k: string | { url: string }) {
    return this.map.get(typeof k === 'string' ? k : k.url)?.clone();
  }
  async put(k: string, r: Response) {
    this.map.set(k, r);
  }
  async keys() {
    return [...this.map.keys()].map((url) => ({ url }));
  }
  async delete(k: { url: string }) {
    return this.map.delete(k.url);
  }
}

let stores: Map<string, FakeCache>;
let listeners: Record<string, (e: never) => void>;
let net: ReturnType<typeof vi.fn>;
let unregister: ReturnType<typeof vi.fn>;
let claim: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  stores = new Map();
  listeners = {};
  unregister = vi.fn(async () => true);
  claim = vi.fn(async () => {});
  net = vi.fn(async () => new Response('data', { headers: { 'cache-control': IMMUTABLE, 'content-type': 'model/gltf-binary', 'content-encoding': 'br' } }));
  vi.stubGlobal('fetch', net);
  vi.stubGlobal('caches', {
    open: async (n: string) => stores.get(n) ?? (stores.set(n, new FakeCache()), stores.get(n)!),
    keys: async () => [...stores.keys()],
    delete: async (n: string) => stores.delete(n),
  });
  vi.stubGlobal('self', {
    location: { origin: ORIGIN },
    registration: { unregister },
    clients: { claim },
    skipWaiting: async () => {},
    addEventListener: (type: string, fn: (e: never) => void) => (listeners[type] = fn),
  });
  vi.resetModules();
  await import('./sw');
});
afterEach(() => vi.unstubAllGlobals());

/** dispatches an event and waits for what it asked the worker to wait for */
async function dispatch(type: string, extra: object = {}) {
  const waits: Promise<unknown>[] = [];
  let response: Promise<Response> | undefined;
  listeners[type]!({ waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (r: Promise<Response>) => (response = r), ...extra } as never);
  const res = await response;
  await Promise.all(waits);
  return res;
}
const get = (path: string, init: { method?: string; mode?: string; range?: boolean } = {}) =>
  dispatch('fetch', { request: { url: path.startsWith('http') ? path : ORIGIN + path, method: init.method ?? 'GET', mode: init.mode ?? 'cors', headers: new Headers(init.range ? { range: 'bytes=0-1' } : {}) } });
const cached = () => [...(stores.get('owyn-assets-v1')?.map.keys() ?? [])].map((k) => k.slice(ORIGIN.length));

describe('asset service worker', () => {
  it('keeps a versioned asset and answers from the cache next time', async () => {
    expect(await (await get('/models/head.glb?v=a'))!.text()).toBe('data');
    const hit = (await get('/models/head.glb?v=a'))!;
    expect(await hit.text()).toBe('data');
    expect(hit.headers.get('content-type')).toBe('model/gltf-binary');
    expect(hit.headers.get('content-encoding')).toBeNull();
    expect(net).toHaveBeenCalledTimes(1);
    expect(stores.keys().next().value!.startsWith(ASSET_CACHE_PREFIX)).toBe(true);
  });

  it('never touches the API, the session, metrics, pages, other origins, unversioned files or ranges', async () => {
    for (const path of ['/', '/api/config', '/api/config?v=1', '/ws?v=1', '/metrics?v=1', '/models/head.glb', '/assets/index-abcdefgh.js', 'https://challenges.cloudflare.com/x?v=1']) {
      expect(await get(path), path).toBeUndefined();
    }
    expect(await get('/models/head.glb?v=a', { method: 'POST' })).toBeUndefined();
    expect(await get('/models/head.glb?v=a', { range: true })).toBeUndefined();
    expect(cached()).toEqual([]);
  });

  it('keeps nothing the server did not mark immutable', async () => {
    net.mockImplementation(async () => new Response('x', { headers: { 'cache-control': 'no-cache' } }));
    await get('/models/head.glb?v=old');
    net.mockImplementation(async () => new Response('x', { status: 404 }));
    await get('/models/gone.glb?v=a');
    expect(cached()).toEqual([]);
  });

  it('replaces an older version of the same file, including the hashed WASM', async () => {
    await get('/models/head.glb?v=a');
    await get('/assets/ort-simd-AAAAAAAA.wasm');
    await get('/models/head.glb?v=b');
    await get('/assets/ort-simd-BBBBBBBB.wasm');
    expect(cached()).toEqual(['/models/head.glb?v=b', '/assets/ort-simd-BBBBBBBB.wasm']);
  });

  it('drops the oldest entries past the size cap, and refuses anything larger than it', async () => {
    const sized = (mb: number) =>
      net.mockImplementation(async () => {
        const res = new Response('', { headers: { 'cache-control': IMMUTABLE } });
        const fake = { size: mb * 1024 * 1024 } as Blob;
        return Object.assign(res, { clone: () => ({ blob: async () => fake, headers: res.headers }) });
      });
    const Real = Response;
    vi.stubGlobal('Response', class extends Real {
      constructor(_body: unknown, init?: ResponseInit) {
        super(null, init);
      }
    });
    sized(90);
    await get('/a?v=1');
    await get('/b?v=1');
    await get('/c?v=1');
    expect(cached()).toEqual(['/b?v=1', '/c?v=1']);
    sized(201);
    await get('/d?v=1');
    expect(cached()).toEqual(['/b?v=1', '/c?v=1']);
    vi.stubGlobal('Response', Real);
  });

  it('still answers when the cache is unusable', async () => {
    vi.stubGlobal('caches', { open: async () => Promise.reject(new Error('quota')) });
    expect(await (await get('/models/head.glb?v=a'))!.text()).toBe('data');
  });

  it('prunes what the current build no longer uses', async () => {
    for (const path of ['/models/head.glb?v=a', '/models/body.glb?v=a', '/models/old.glb?v=a', '/assets/x-AAAAAAAA.wasm']) await get(path);
    await dispatch('message', { data: { type: 'assets', manifest: { '/models/head.glb': 'a', '/models/body.glb': 'b' } } });
    await dispatch('message', { data: null });
    expect(cached()).toEqual(['/models/head.glb?v=a', '/assets/x-AAAAAAAA.wasm']);
  });

  it('takes over at once and deletes caches of an older format', async () => {
    stores.set('owyn-assets-v0', new FakeCache());
    stores.set('other', new FakeCache());
    await dispatch('install');
    await dispatch('activate');
    expect([...stores.keys()]).toEqual(['other']);
    expect(claim).toHaveBeenCalled();
  });

  it('?nosw=1 removes the worker and its cache, and stops caching', async () => {
    await get('/models/head.glb?v=a');
    expect(await get('/?nosw=0', { mode: 'navigate' })).toBeUndefined();
    expect(unregister).not.toHaveBeenCalled();
    await get('/?nosw=1', { mode: 'navigate' });
    expect(unregister).toHaveBeenCalled();
    expect(stores.size).toBe(0);
    expect(await get('/models/head.glb?v=a')).toBeUndefined();
  });
});
