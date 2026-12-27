import { afterEach, describe, expect, it, vi } from 'vitest';
import { startAssetCache } from './asset-cache';

afterEach(() => vi.restoreAllMocks());

const env = () => {
  const postMessage = vi.fn();
  const unregister = vi.fn(async () => true);
  const deleted: string[] = [];
  return {
    postMessage,
    unregister,
    deleted,
    sw: { register: vi.fn(async () => ({})), getRegistrations: async () => [{ unregister }], ready: Promise.resolve({ active: { postMessage } }) } as never,
    store: { keys: async () => ['owyn-assets-v1', 'someone-else'], delete: async (n: string) => (deleted.push(n), true) },
  };
};

describe('asset cache registration', () => {
  it('registers /sw.js and hands it the manifest', async () => {
    const e = env();
    await startAssetCache(false, e);
    expect((e.sw as { register: unknown }).register).toHaveBeenCalledWith('/sw.js', { updateViaCache: 'none' });
    expect(e.postMessage).toHaveBeenCalledWith({ type: 'assets', manifest: {} });
  });
  it('?nosw=1 unregisters and empties its own caches only', async () => {
    const e = env();
    await startAssetCache(true, e);
    expect(e.unregister).toHaveBeenCalled();
    expect(e.deleted).toEqual(['owyn-assets-v1']);
    expect((e.sw as { register: unknown }).register).not.toHaveBeenCalled();
  });
  it('does nothing in dev or without service workers, and survives a refused one', async () => {
    const e = env();
    await startAssetCache(false, { ...e, dev: true });
    await startAssetCache(false, {});
    await startAssetCache(false);
    expect(e.postMessage).not.toHaveBeenCalled();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    await startAssetCache(false, { sw: { register: async () => Promise.reject(new Error('denied')) } as never });
    expect(console.info).toHaveBeenCalled();
  });
});
