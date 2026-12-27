// Registers the asset cache's service worker (src/sw.ts), or removes it and its cache with ?nosw=1.
import { ASSET_CACHE_PREFIX } from '../shared/assets';
import { MANIFEST } from './assets';

type Env = {
  sw?: Pick<ServiceWorkerContainer, 'register' | 'getRegistrations' | 'ready'>;
  store?: Pick<CacheStorage, 'keys' | 'delete'>;
  /** the dev server has no sw.js and no versions */
  dev?: boolean;
};

export async function startAssetCache(off: boolean, env: Env = { sw: globalThis.navigator?.serviceWorker, store: globalThis.caches, dev: import.meta.env.DEV }) {
  const { sw, store, dev } = env;
  if (!sw) return; // old browser, or plain http: the HTTP cache alone
  try {
    if (off) {
      await Promise.all((await sw.getRegistrations()).map((r) => r.unregister()));
      for (const name of (await store?.keys()) ?? []) if (name.startsWith(ASSET_CACHE_PREFIX)) await store!.delete(name);
      return;
    }
    if (dev) return;
    await sw.register('/sw.js', { updateViaCache: 'none' });
    (await sw.ready).active?.postMessage({ type: 'assets', manifest: MANIFEST });
  } catch (err) {
    console.info('asset cache unavailable:', err);
  }
}
