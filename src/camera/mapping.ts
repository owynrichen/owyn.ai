// Camera image -> 3D gaze target. A pinhole model: the face box width gives the distance (a face is ~16 cm wide),
// the box centre gives the direction. The result is in metres relative to the screen centre, then moved into the
// head's space with the viewer's point (the avatar camera, which stands for the screen).
import type { Vec3 } from '../gaze';
import type { CameraConfig } from './config';

/** A detected face, normalised to the image (0..1, y down). */
export type FaceBox = { x: number; y: number; w: number; h: number; score: number };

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

/** Screen-space metres -> the head's space, where `viewer` is the point the head looks at for "straight at you". */
export function screenToHead(p: Vec3, viewer: Vec3, cfg: CameraConfig): Vec3 {
  return { x: viewer.x + p.x * cfg.scale, y: viewer.y + p.y * cfg.scale, z: viewer.z + p.z * cfg.scale };
}
