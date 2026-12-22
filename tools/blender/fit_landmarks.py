"""Mac side of the Track A landmark fit (runs offline; MediaPipe Face Landmarker, Apache-2.0).

Usage: python fit_landmarks.py <front.jpg> <template_front.png> <out_dir> <face_landmarker.task>
Writes <out_dir>/front_crop.jpg (EXIF-upright crop around the face) and <out_dir>/fit.json:
template landmarks (template camera pixels), per-landmark displacement in metres (Blender world axes)
and the similarity that maps photo-crop pixel space onto template pixel space (for texture projection).
Template render: ortho camera at (0,-1,1.6) looking +Y, ortho_scale ORTHO, square RES px.
"""
import json, os, sys
import numpy as np
import mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions
from PIL import Image, ImageOps

ORTHO, CAM_Z = 0.32, 1.6
DEPTH_GAIN, MAX_DISP = 0.5, 0.015
# MediaPipe face-oval + nose/eye/mouth landmarks are all used; contour points get full weight.

def detect(det, im):
    r = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.asarray(im)))
    if not r.face_landmarks:
        sys.exit("no face")
    w, h = im.size
    return np.array([[p.x * w, p.y * h, p.z * w] for p in r.face_landmarks[0]])

def umeyama(src, dst):
    ms, md = src.mean(0), dst.mean(0)
    a, b = src - ms, dst - md
    U, S, Vt = np.linalg.svd(b.T @ a / len(src))
    d = np.eye(3); d[2, 2] = np.sign(np.linalg.det(U @ Vt))
    R = U @ d @ Vt
    s = np.trace(np.diag(S) @ d) / a.var(0).sum()
    return s, R, md - s * R @ ms

def main(front, tpl, out, task):
    det = vision.FaceLandmarker.create_from_options(
        vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=task), num_faces=1))
    im = ImageOps.exif_transpose(Image.open(front)).convert("RGB")
    P = detect(det, im)
    x0, y0 = P[:, :2].min(0); x1, y1 = P[:, :2].max(0)
    cx, cy, half = (x0 + x1) / 2, (y0 + y1) / 2 - 0.1 * (y1 - y0), 0.9 * max(x1 - x0, y1 - y0)
    box = tuple(int(v) for v in (cx - half, cy - half, cx + half, cy + half))
    crop = im.crop(box).resize((2048, 2048), Image.LANCZOS)
    crop.save(os.path.join(out, "front_crop.jpg"), quality=92)
    P = detect(det, crop)
    timg = Image.open(tpl).convert("RGB")
    res = timg.size[0]
    T = detect(det, timg)
    s, R, t = umeyama(P, T)
    A = (s * (R @ P.T)).T + t                      # photo landmarks in template pixel space
    k = ORTHO / res                                 # metres per template pixel
    d = (A - T) * k
    disp = np.stack([d[:, 0], d[:, 2] * DEPTH_GAIN, -d[:, 1]], 1)
    n = np.linalg.norm(disp, axis=1, keepdims=True)
    disp = disp * np.minimum(1, MAX_DISP / np.maximum(n, 1e-9))
    world = np.stack([(T[:, 0] - res / 2) * k, np.zeros(len(T)), CAM_Z - (T[:, 1] - res / 2) * k], 1)
    json.dump({"res": res, "ortho": ORTHO, "cam_z": CAM_Z, "crop_px": 2048,
               "tpl_world_xz": world.round(5).tolist(), "tpl_px": T.round(3).tolist(),
               "disp": disp.round(5).tolist(), "sim": {"s": s, "R": R.tolist(), "t": t.tolist()},
               "rms_mm": float(np.sqrt((np.linalg.norm(d, axis=1) ** 2).mean()) * 1000)},
              open(os.path.join(out, "fit.json"), "w"))
    print("ok, rms landmark offset mm:", round(float(np.sqrt((np.linalg.norm(d, axis=1) ** 2).mean()) * 1000), 2),
          "max disp mm:", round(float(np.linalg.norm(disp, axis=1).max() * 1000), 2))

if __name__ == "__main__":
    main(*sys.argv[1:5])
