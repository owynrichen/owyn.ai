// Where the art PC (ComfyUI, Blender MCP) and the NAS share are, for every art and audio tool
// (docs/art/pipeline.md). Each value comes from, in order: an env var, the untracked
// tools/artpc.local.json, then the default (the Cloudflare WARP addresses, which work at home and away).
//
//   OWYN_COMFY_URL      ComfyUI base URL            default http://100.96.0.3:8188
//   OWYN_BLENDER_HOST   Blender MCP host[:port]     default 100.96.0.3:9876
//   OWYN_SHARE_URL      SMB URL to mount the share  default smb://owynrichen@192.168.1.245/Shared_Drive
//   OWYN_ART_SHARE_DEV  where the share is mounted  default data/art/share.json roots.dev (/Volumes/Shared_Drive)
//
// tools/artpc.local.json may set any of { "comfyUrl", "blenderHost", "shareUrl", "shareMount" }.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const ROOT = new URL('..', import.meta.url).pathname;
const local = (() => {
  const p = join(ROOT, 'tools/artpc.local.json');
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
})();
const share = JSON.parse(readFileSync(join(ROOT, 'data/art/share.json'), 'utf8'));
const pick = (env, key, def) => process.env[env] || local[key] || def;

export const COMFY_URL = pick('OWYN_COMFY_URL', 'comfyUrl', 'http://100.96.0.3:8188').replace(/\/$/, '');
const blender = pick('OWYN_BLENDER_HOST', 'blenderHost', '100.96.0.3:9876').split(':');
export const BLENDER_HOST = blender[0];
export const BLENDER_PORT = Number(blender[1] ?? process.env.OWYN_BLENDER_PORT ?? 9876);
export const SHARE_URL = pick('OWYN_SHARE_URL', 'shareUrl', 'smb://owynrichen@192.168.1.245/Shared_Drive');
export const SHARE_MOUNT = pick('OWYN_ART_SHARE_DEV', 'shareMount', share.roots.dev).replace(/\/$/, '');
/** The art folder on the share, as this machine sees it. */
export const SHARE_ART = join(SHARE_MOUNT, share.folder);
