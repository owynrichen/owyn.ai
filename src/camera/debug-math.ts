// Pure helpers for the camera debug window: project the gaze target back onto the camera image (the inverse of
// mapping.ts, so mapping errors show as a crosshair away from the face), build the kiosk's ?cam...= query string, and
// the browser-specific "how to re-enable the camera" text.
import type { Vec3 } from '../gaze';
import type { CameraConfig } from './config';
import { DEFAULT_CAMERA_CONFIG } from './config';

const DEG = Math.PI / 180;

/**
 * A head-space gaze target -> normalised camera-image coordinates (0..1, y down, the raw unmirrored image, like the
 * face boxes). `viewer` and `eyes` are the same values given to `screenToHead`. Null if the point is behind the
 * camera.
 */
export function projectToImage(target: Vec3, viewer: Vec3, aspect: number, cfg: CameraConfig, eyes: Vec3 = { x: 0, y: 0, z: 0 }): { u: number; v: number } | null {
  const s = cfg.scale || 1;
  const rx = (target.x - viewer.x) / s + eyes.x - cfg.offset.x;
  const ry = (target.y - viewer.y) / s + eyes.y - cfg.offset.y;
  const rz = (target.z - viewer.z) / s + eyes.z - cfg.offset.z;
  if (rz <= 1e-3) return null;
  const tanH = Math.tan((cfg.hfovDeg * DEG) / 2);
  const tanV = tanH / aspect;
  const nx = (rx / (rz * tanH)) * (cfg.flipX ? -1 : 1);
  const ny = ry / (rz * tanV);
  return { u: 0.5 + nx / 2, v: 0.5 - ny / 2 };
}

const fmt = (n: number, digits: number) => String(Number(n.toFixed(digits)));

/** The kiosk URL query for a camera config: `camera=1&camfov=..&camx=..&camy=..&camz=..` (+ `camflip=0`). */
export function cameraQuery(cfg: CameraConfig): string {
  const p = new URLSearchParams({
    camera: '1',
    camfov: fmt(cfg.hfovDeg, 1),
    camx: fmt(cfg.offset.x, 3),
    camy: fmt(cfg.offset.y, 3),
    camz: fmt(cfg.offset.z, 3),
  });
  if (!cfg.flipX) p.set('camflip', '0');
  if (cfg.scale !== DEFAULT_CAMERA_CONFIG.scale) p.set('camscale', fmt(cfg.scale, 3));
  if (cfg.faceWidthM !== DEFAULT_CAMERA_CONFIG.faceWidthM) p.set('camface', fmt(cfg.faceWidthM, 3));
  if (cfg.screenWidthCm) p.set('camscreencm', fmt(cfg.screenWidthCm, 1));
  else if (cfg.dpi) p.set('camdpi', fmt(cfg.dpi, 0));
  if (cfg.maxFps !== DEFAULT_CAMERA_CONFIG.maxFps) p.set('camfps', fmt(cfg.maxFps, 0));
  return p.toString();
}

/** How to allow the camera again for this site, for the visitor's browser. */
export function cameraHelp(ua: string, host = 'owyn.ai'): string {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua));
  if (ios) return `Camera blocked. On iPhone/iPad: tap "aA" in the address bar > Website Settings > Camera > Allow (or Settings > Apps > Safari > Camera), then reload.`;
  if (/Edg\//.test(ua) || /Chrome\//.test(ua)) return `Camera blocked. In Chrome: click the icon left of ${host} in the address bar > Camera > Allow, then reload.`;
  if (/Safari\//.test(ua)) return `Camera blocked. In Safari: Safari menu > Settings for ${host} > Camera > Allow, then reload.`;
  return `Camera blocked. Allow the camera for ${host} in your browser's site settings, then reload.`;
}
