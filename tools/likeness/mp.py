"""MediaPipe side of the likeness suite (offline, Apache-2.0 Face Landmarker). Called by run.ts.

  python mp.py photos <photos.json> <out_dir> <model.task> <size>   detect + crop each photo (skips no-face)
  python mp.py detect <images.json> <out.json> <model.task>          landmarks of renders (px)
  python mp.py pnp <in.json> <out.json>                              camera pose per photo from 3D model landmarks

Photo crops (PNG) and landmarks are photo-derived: they are written only under <out_dir> on the share.
"""
import json, math, os, sys
import numpy as np

# rigid-ish points for the pose fit (forehead, nose, eye corners, upper face outline): not lids, mouth or jaw
RIGID = [10, 151, 9, 8, 168, 6, 197, 195, 5, 4, 1, 2, 98, 327, 33, 133, 362, 263, 70, 300, 107, 336,
         234, 454, 127, 356, 93, 323, 109, 338, 67, 297]


def detector(task, blend=False):
    from mediapipe.tasks.python import vision, BaseOptions
    return vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=task), num_faces=1, output_face_blendshapes=blend))


def detect(det, im):
    import mediapipe as mp
    r = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(im))))
    if not r.face_landmarks:
        return None, None
    w, h = im.size
    lm = [[p.x * w, p.y * h] for p in r.face_landmarks[0]]
    bs = {b.category_name: round(b.score, 3) for b in r.face_blendshapes[0]} if r.face_blendshapes else None
    return lm, bs


def focal35(im):
    try:
        ex = im.getexif().get_ifd(0x8769)
        f = ex.get(0xA405)  # FocalLengthIn35mmFilm
        return float(f) if f else None
    except Exception:
        return None


def photos(cfg_path, out, task, size):
    from PIL import Image, ImageOps
    cfg = json.load(open(cfg_path))
    det = detector(task, blend=True)
    os.makedirs(out, exist_ok=True)
    res = {}
    for path in cfg["photos"]:
        name = os.path.splitext(os.path.basename(path))[0]
        raw = Image.open(path)
        f35 = focal35(raw) or cfg.get("default_focal35", 26.0)
        im = ImageOps.exif_transpose(raw).convert("RGB")
        W, H = im.size
        lm, bs = detect(det, im)
        if lm is None:
            res[name] = {"face": False}
            continue
        P = np.array(lm)
        (x0, y0), (x1, y1) = P.min(0), P.max(0)
        half = 0.8 * max(x1 - x0, y1 - y0)
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2 - 0.05 * (y1 - y0)
        k = size / (2 * half)
        box = (cx - half, cy - half, cx + half, cy + half)
        crop = im.transform((size, size), Image.EXTENT, box, Image.BICUBIC)
        crop.save(os.path.join(out, f"{name}.png"))
        lm2, _ = detect(det, crop)
        if lm2 is None:
            res[name] = {"face": False}
            continue
        fy = f35 * math.hypot(W, H) / 43.27 * k
        res[name] = {"face": True, "crop": f"{name}.png", "lm": lm2, "blend": bs, "f35": f35,
                     "view": {"w": size, "h": size, "fullW": W * k, "fullH": H * k, "offX": box[0] * k,
                              "offY": box[1] * k, "fy": fy}}
    json.dump(res, open(os.path.join(out, "photos.json"), "w"))


def detect_many(lst, out, task):
    from PIL import Image
    det = detector(task)
    res = {}
    for p in json.load(open(lst)):
        lm, _ = detect(det, Image.open(p).convert("RGB"))
        res[p] = lm
    json.dump(res, open(out, "w"))


def pnp(inp, out):
    import cv2
    d = json.load(open(inp))
    obj = d["model"]  # list of [x,y,z] or None per landmark index
    res = {}
    for name, ph in d["photos"].items():
        v = ph["view"]
        idx = [i for i in RIGID if obj[i] is not None]
        O = np.array([obj[i] for i in idx], dtype=np.float64)
        I = np.array([[ph["lm"][i][0] + v["offX"], ph["lm"][i][1] + v["offY"]] for i in idx], dtype=np.float64)
        K = np.array([[v["fy"], 0, v["fullW"] / 2], [0, v["fy"], v["fullH"] / 2], [0, 0, 1]])
        ok, rv, tv = cv2.solvePnP(O, I, K, None, flags=cv2.SOLVEPNP_EPNP)
        ok, rv, tv = cv2.solvePnP(O, I, K, None, rv, tv, useExtrinsicGuess=True, flags=cv2.SOLVEPNP_ITERATIVE)
        R, _ = cv2.Rodrigues(rv)
        proj, _ = cv2.projectPoints(O, rv, tv, K, None)
        err = float(np.sqrt(((proj.reshape(-1, 2) - I) ** 2).sum(1).mean()))
        yaw = math.degrees(math.atan2(-R[2, 0], math.hypot(R[2, 1], R[2, 2])))
        res[name] = {"R": R.tolist(), "t": tv.ravel().tolist(), "rms_px": err, "n": len(idx),
                     "yaw_deg": yaw, "dist_m": float(np.linalg.norm(tv))}
    json.dump(res, open(out, "w"))


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "photos":
        photos(sys.argv[2], sys.argv[3], sys.argv[4], int(sys.argv[5]))
    elif cmd == "detect":
        detect_many(*sys.argv[2:5])
    elif cmd == "pnp":
        pnp(*sys.argv[2:4])
