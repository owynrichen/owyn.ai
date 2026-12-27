// Versioned public assets (docs/architecture/client.md, "Asset caching"). The build writes ASSET_MANIFEST_FILE into the
// client output; the client asks for `path?v=hash` and the server marks that immutable only when the hash matches.

/** URL path ("/models/head.glb") to content hash */
export type AssetManifest = Record<string, string>;

export const ASSET_MANIFEST_FILE = 'asset-manifest.json';

/** The service worker's caches all start with this. */
export const ASSET_CACHE_PREFIX = 'owyn-assets-';
