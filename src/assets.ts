// Every load of a file from public/ goes through asset(), which adds its content hash (shared/assets.ts). In dev and
// tests there is no manifest and URLs are unchanged.
import type { AssetManifest } from '../shared/assets';

declare const __ASSET_MANIFEST__: AssetManifest;

export const MANIFEST: AssetManifest = typeof __ASSET_MANIFEST__ === 'undefined' ? {} : __ASSET_MANIFEST__;

export function asset(url: string, manifest: AssetManifest = MANIFEST): string {
  if (url.includes('?') || url.includes('#')) return url;
  const path = url.startsWith('/') ? url : URL.canParse(url) ? new URL(url).pathname : `/${url}`;
  const v = manifest[path];
  return v ? `${url}?v=${v}` : url;
}
