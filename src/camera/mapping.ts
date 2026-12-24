// Camera image -> 3D gaze target. A pinhole model: the face box width gives the distance (a face is ~16 cm wide),
// the box centre gives the direction. The result is in metres relative to the screen centre, then moved into the
// head's space with the viewer's point (the avatar camera, which stands for the screen).
import type { Vec3 } from '../gaze';
import type { CameraConfig } from './config';

/** A detected face, normalised to the image (0..1, y down). */
export type FaceBox = { x: number; y: number; w: number; h: number; score: number; yaw?: number };

const DEG = Math.PI / 180;

/** Metres in front of the screen (+x right, +y up, +z toward the viewer) for a face box in an image of `aspect` (w/h). */
export function faceToScreenSpace(box: FaceBox, aspect: number, cfg: CameraConfig): Vec3 {
  const tanH = Math.tan((cfg.hfovDeg * DEG) / 2);
  const tanV = tanH / aspect;
  // the box width spans w * 2 * tanH * z metres at distance z
  const z = cfg.faceWidthM / Math.max(0.02, box.w * 2 * tanH);
  const cx = box.x + box.w / 2;
  // eyes sit ~40% down a BlazeFace box
  const cy = box.y + box.h * 0.4;
  const nx = (cx - 0.5) * 2 * (cfg.flipX ? -1 : 1);
  const ny = (0.5 - cy) * 2;
  return { x: cfg.offset.x + nx * z * tanH, y: cfg.offset.y + ny * z * tanV, z: cfg.offset.z + z };
}

/**
 * Screen-space metres -> the head's space, where `viewer` is the point the head looks at for "straight at you".
 * `eyes` is where the avatar's eyes are drawn on the physical screen (metres from the screen centre, z 0): a person
 * straight out from the drawn eyes gets eye contact.
 */
export function screenToHead(p: Vec3, viewer: Vec3, cfg: CameraConfig, eyes: Vec3 = ZERO): Vec3 {
  return { x: viewer.x + (p.x - eyes.x) * cfg.scale, y: viewer.y + (p.y - eyes.y) * cfg.scale, z: viewer.z + (p.z - eyes.z) * cfg.scale };
}

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };

/** CSS pixels per metre on the physical screen (see CameraConfig.screenWidthCm / dpi; a guess without them). */
export function cssPxPerMetre(cfg: Pick<CameraConfig, 'screenWidthCm' | 'dpi'>, screenWidthCss: number, dpr: number): number {
  if (cfg.screenWidthCm) return screenWidthCss / (cfg.screenWidthCm / 100);
  const cssPerInch = cfg.dpi ? cfg.dpi / (dpr || 1) : 96;
  return cssPerInch / 0.0254;
}

export type WindowGeometry = {
  /** the eyes in the page, CSS px from the viewport's top left */
  clientX: number;
  clientY: number;
  /** window.screenX/screenY, outer and inner sizes, screen.width/height (all CSS px) */
  screenX: number;
  screenY: number;
  outerWidth: number;
  outerHeight: number;
  innerWidth: number;
  innerHeight: number;
  screenWidth: number;
  screenHeight: number;
};

/**
 * Where the drawn eyes are on the physical screen, metres from the screen centre (+x right, +y up). Assumes the
 * browser chrome (tabs, address bar) is all above the page and side borders are equal; browsers don't say.
 */
export function eyesOnScreen(g: WindowGeometry, pxPerM: number): Vec3 {
  const chromeTop = Math.max(0, g.outerHeight - g.innerHeight);
  const side = Math.max(0, (g.outerWidth - g.innerWidth) / 2);
  const sx = g.screenX + side + g.clientX;
  const sy = g.screenY + chromeTop + g.clientY;
  return { x: (sx - g.screenWidth / 2) / pxPerM, y: -(sy - g.screenHeight / 2) / pxPerM, z: 0 };
}
