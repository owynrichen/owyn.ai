"""Mac side of the head-owyn-a2 texture re-projection (offline, MediaPipe Face Landmarker).

Usage: python fit_projection.py <front_crop.jpg> <clay_front_ortho.png> <out fit2.json> <face_landmarker.task>
head-owyn-a projected the front photo with one similarity (fit.json). Where the generic mesh differs from Owyn's
face, the photo's features land off the geometry: the mustache/lip boundary is painted above the mesh's lip line
(a hard line on the upper-lip skin) and lid lines miss the lids. This fits a smooth residual warp so each photo
landmark lands on the same landmark of the current mesh (detected on a clay ortho render of it):
    photo_px = sim^-1(q + g(q)),  q = template px of a vertex,  g = Gaussian RBF through (T_i, sim(P_i) - T_i)
Clay render: ortho camera at CAM looking +Y, ortho_scale ORTHO, square px.
"""
import json, sys
import numpy as np
from fit_landmarks import umeyama  # noqa: E402  (same folder)
import mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions
from PIL import Image

SIGMA_PX, REG = 30.0, 0.02


def detect(det, im):
    r = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(im))))
    if not r.face_landmarks:
        sys.exit("no face")
    w, h = im.size
    return np.array([[p.x * w, p.y * h] for p in r.face_landmarks[0][:468]])


def kern(a, b):
    return np.exp(-((a[:, None, :] - b[None, :, :]) ** 2).sum(-1) / (2 * SIGMA_PX ** 2))


def main(front, clay, out, task, ortho=0.32, cam=(0.0, -1.0, 0.15)):
    det = vision.FaceLandmarker.create_from_options(
        vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=task), num_faces=1))
    P = detect(det, Image.open(front).convert("RGB"))
    cim = Image.open(clay).convert("RGB")
    T = detect(det, cim)
    P3, T3 = np.c_[P, np.zeros(len(P))], np.c_[T, np.zeros(len(T))]
    s, R, t = umeyama(P3, T3)
    A = (s * (R @ P3.T)).T + t
    res = A[:, :2] - T
    W = np.linalg.solve(kern(T, T) + REG * np.eye(len(T)), res)
    fitted = kern(T, T) @ W
    json.dump({"res": cim.size[0], "ortho": ortho, "cam": list(cam), "crop_px": Image.open(front).size[0],
               "sim": {"s": float(s), "R": R[:2, :2].tolist(), "t": t[:2].tolist()}, "sigma_px": SIGMA_PX,
               "centers": T.round(3).tolist(), "weights": W.tolist()}, open(out, "w"))
    px_m = ortho / cim.size[0] * 1000
    print("residual before warp (mm): rms %.2f max %.2f; after: rms %.2f" % (
        np.sqrt((res ** 2).sum(1).mean()) * px_m, np.linalg.norm(res, axis=1).max() * px_m,
        np.sqrt(((res - fitted) ** 2).sum(1).mean()) * px_m))
    for name, idx in (("upper lip 0", 0), ("inner upper lip 13", 13), ("upper lid R 159", 159), ("upper lid L 386", 386)):
        print(f"  {name}: photo-vs-mesh offset {res[idx].round(1).tolist()} px = {np.round(res[idx] * px_m, 1).tolist()} mm (x, y-down)")


if __name__ == "__main__":
    main(*sys.argv[1:5])
