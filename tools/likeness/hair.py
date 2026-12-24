"""Hair/beard/brow numbers from Owyn's photos (offline: MediaPipe Face Landmarker + Selfie Multiclass segmenter,
both Apache-2.0). Writes numbers only; no image is written or shown.

  python hair.py measure <photos.json set dir> <out.json> <face_landmarker.task> <selfie_multiclass.tflite>
  python hair.py render <images.json> <out.json> <face_landmarker.task> <selfie_multiclass.tflite>

Face frame per image: origin = midpoint of the eye centres, x along the eye line, y up, unit = interocular
distance (outer eye corners 33-263, "IOD"). Values:
- hairline[x]: height above the brow line (mean of upper-brow landmarks) where the hair mask starts, scanning up
  from the brows at x in IOD (None if no hair found before the top of the head).
- crown: hair fraction in the band from the brows to the top of the person mask (frontal coverage of the scalp).
- beard regions: hair fraction in moustache / chin / jaw / cheek patches; beardTop: beard upper edge on the
  cheeks (x = +-0.55) relative to the mouth-corner line.
- colours: median CIELAB of confident hair pixels per region and the share of low-chroma, light pixels (grey).
"""
import json, os, sys
import numpy as np

BROWS = [70, 63, 105, 66, 107, 300, 293, 334, 296, 336]
BROW_L, BROW_R = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46], [300, 293, 334, 296, 336, 285, 295, 282, 283, 276]
XS = [-0.6, -0.3, 0.0, 0.3, 0.6]
BEARD_DL = 18.0


def lab(rgb):
    c = rgb / 255.0
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    M = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
    xyz = c @ M.T / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def frame(lm):
    """Face frame from 2D landmarks: returns (origin, ex, ey, iod)."""
    P = np.asarray(lm)
    l, r = P[[33, 133]].mean(0), P[[362, 263]].mean(0)
    iod = float(np.linalg.norm(P[263] - P[33]))
    ex = (P[263] - P[33]) / iod
    ey = np.array([ex[1], -ex[0]])  # image y points down; ey points up the face
    return (l + r) / 2, ex, ey, iod


def to_face(P, o, ex, ey, iod):
    d = np.asarray(P) - o
    return np.stack([d @ ex, d @ ey], -1) / iod


def to_img(F, o, ex, ey, iod):
    F = np.asarray(F, float)
    return o + (F[..., :1] * ex + F[..., 1:2] * ey) * iod


def sample(mask, pts):
    h, w = mask.shape
    x = np.clip(np.round(pts[..., 0]).astype(int), 0, w - 1)
    y = np.clip(np.round(pts[..., 1]).astype(int), 0, h - 1)
    inside = (pts[..., 0] >= 0) & (pts[..., 0] < w) & (pts[..., 1] >= 0) & (pts[..., 1] < h)
    return np.where(inside, mask[y, x], np.nan)


def first_run(vals, thr=0.5, run=3):
    """Index of the first sample starting `run` consecutive values > thr, or None."""
    ok = np.nan_to_num(vals, nan=0) > thr
    for i in range(len(ok) - run + 1):
        if ok[i:i + run].all():
            return i
    return None


def measure_image(rgb, lm, hair, person):
    """rgb HxWx3 uint8, lm 468x2 px, hair/person HxW probabilities. Returns the number dict."""
    o, ex, ey, iod = frame(lm)
    F = to_face(lm, o, ex, ey, iod)
    brow_y = float(F[BROWS, 1].mean())
    mouth_y = float(F[[61, 291], 1].mean())
    out = {"iod_px": round(iod, 1), "brow_y": round(brow_y, 3), "mouth_y": round(mouth_y, 3)}
    ys = np.arange(brow_y, brow_y + 3.0, 0.01)
    hl, top = {}, {}
    for x in XS:
        pts = to_img(np.stack([np.full_like(ys, x), ys], -1), o, ex, ey, iod)
        hv, pv = sample(hair, pts), sample(person, pts)
        i = first_run(hv)
        hl[str(x)] = None if i is None else round(float(ys[i] - brow_y), 3)
        pin = np.nan_to_num(pv, nan=0) > 0.5
        top[str(x)] = round(float(ys[np.where(pin)[0].max()] - brow_y), 3) if pin.any() else None
    out["hairline"], out["top"] = hl, top
    # frontal scalp coverage: hair fraction between the brows+0.3 and the person top, |x| < 0.5
    gx, gy = np.meshgrid(np.linspace(-0.5, 0.5, 21), np.arange(brow_y + 0.3, brow_y + 2.5, 0.02))
    pts = to_img(np.stack([gx, gy], -1), o, ex, ey, iod)
    hv, pv = sample(hair, pts), sample(person, pts)
    m = np.nan_to_num(pv, nan=0) > 0.5
    out["crown"] = round(float((np.nan_to_num(hv) > 0.5)[m].mean()), 3) if m.any() else None
    # beard patches (face units, relative to landmarks)
    def patch(c, mask, r=0.08):
        g = np.stack(np.meshgrid(np.linspace(-r, r, 7), np.linspace(-r, r, 7)), -1).reshape(-1, 2) + c
        return float(np.nanmean(np.nan_to_num(sample(mask, to_img(g, o, ex, ey, iod))) > 0.5))
    mid = lambda a, b: (F[a] + F[b]) / 2
    patches = {
        "moustache": [mid(2, 0) + [-0.12, 0], mid(2, 0) + [0.12, 0]],
        "chin": [F[152] * 0.6 + F[17] * 0.4],
        "jaw": [F[172] * 0.8 + F[17] * 0.2, F[397] * 0.8 + F[17] * 0.2, F[136] * 0.85 + F[17] * 0.15, F[365] * 0.85 + F[17] * 0.15],
        "cheekLow": [F[214] * 0.6 + F[172] * 0.4, F[434] * 0.6 + F[397] * 0.4],
        "cheekHigh": [F[205] * 0.7 + F[123] * 0.3, F[425] * 0.7 + F[352] * 0.3],
    }
    # the segmenter labels facial hair as face skin, so the beard is found by darkness against forehead skin:
    # pixels on the person at least BEARD_DL L* darker than the forehead's median
    L = lab(rgb.astype(float))
    H, W = hair.shape
    yy, xx = np.mgrid[0:H, 0:W]
    FF = to_face(np.stack([xx, yy], -1).reshape(-1, 2), o, ex, ey, iod).reshape(H, W, 2)
    fh = (np.abs(FF[..., 0]) < 0.3) & (FF[..., 1] > brow_y + 0.15) & (FF[..., 1] < brow_y + 0.45) & (hair < 0.5)
    skinL = float(np.median(L[fh][:, 0])) if fh.sum() > 30 else float(np.median(L[person > 0.5][:, 0]))
    dark = ((L[..., 0] < skinL - BEARD_DL) & (person > 0.5) & (hair < 0.5)).astype(np.float32)
    out["skinL"] = round(skinL, 1)
    out["beard"] = {k: round(float(np.mean([patch(c, dark) for c in v])), 3) for k, v in patches.items()}
    bt = []
    for x in (-0.55, 0.55):
        ys2 = np.arange(mouth_y + 0.9, mouth_y - 1.0, -0.01)
        pts = to_img(np.stack([np.full_like(ys2, x), ys2], -1), o, ex, ey, iod)
        i = first_run(sample(dark, pts), run=5)
        bt.append(None if i is None else round(float(ys2[i] - mouth_y), 3))
    out["beardTop"] = bt
    conf = hair > 0.8
    db = dark > 0.5
    regions = {
        "scalp": conf & (FF[..., 1] > brow_y + 0.3) & (np.abs(FF[..., 0]) < 0.7),
        "temples": conf & (FF[..., 1] > -0.1) & (FF[..., 1] < brow_y + 0.5) & (np.abs(FF[..., 0]) > 0.75),
        "beard": db & (FF[..., 1] < mouth_y - 0.25) & (FF[..., 1] > mouth_y - 1.0) & (np.abs(FF[..., 0]) < 0.8),
        "moustache": db & (FF[..., 1] > mouth_y + 0.03) & (FF[..., 1] < float(F[2, 1])) & (np.abs(FF[..., 0]) < 0.4),
    }
    cols = {}
    for k, msk in regions.items():
        px = L[msk]
        if len(px) < 30:
            cols[k] = None
            continue
        C = np.hypot(px[:, 1], px[:, 2])
        grey = (C < 9) & (px[:, 0] > 50)
        cols[k] = {"n": int(len(px)), "lab": [round(float(v), 1) for v in np.median(px, 0)],
                   "p25L": round(float(np.percentile(px[:, 0], 25)), 1), "p75L": round(float(np.percentile(px[:, 0], 75)), 1),
                   "grey": round(float(grey.mean()), 3)}
    for side, idx in (("browL", BROW_L), ("browR", BROW_R)):
        from matplotlib.path import Path
        poly = Path(np.asarray(lm)[idx])
        inside = poly.contains_points(np.stack([xx.ravel(), yy.ravel()], -1)).reshape(H, W)
        px = L[inside]
        if len(px) > 30:
            dark = px[px[:, 0] < np.percentile(px[:, 0], 35)]
            cols[side] = {"n": int(len(dark)), "lab": [round(float(v), 1) for v in np.median(dark, 0)]}
    out["colors"] = cols
    brows = np.zeros((H, W), bool)
    from matplotlib.path import Path as _P
    for idx in (BROW_L, BROW_R):
        brows |= _P(np.asarray(lm)[idx]).contains_points(np.stack([xx.ravel(), yy.ravel()], -1)).reshape(H, W)
    out["realism"] = realism(L[..., 0], {**regions, "brows": brows}, ex, iod, skinL, db)
    return out


def realism(Lc, regions, ex, iod, skinL, beard_mask):
    """Hair-realism statistics per region (owyn-9ah.27; docs/art/hair-tech.md 'Measuring hair realism'). Scale is
    normalised by IOD (the image is resampled so 1 IOD = 64 px) and angles are in the face frame, so photos and
    renders at different crops/rolls compare.
    - coh: mean structure-tensor coherence (0 isotropic .. 1 one orientation); ori: 8-bin orientation histogram
      (energy-weighted, face frame); bands: share of band-pass energy in 4 octaves (fine -> coarse); lbp: 10-bin
      uniform LBP histogram (micro-texture); cv: luminance coefficient of variation (salt-and-pepper, clumping);
      hiFrag: bright blobs (top 8 % L*) per highlight pixel area (a broken band scores high, one stripe low);
      hiRatio / hiFrac2x: highlight energy (owyn-9ah.42), p99 / median luminance and the share above 2 x median."""
    import cv2
    s = 64.0 / iod
    Ls = cv2.resize(Lc.astype(np.float32), None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    roll = float(np.arctan2(ex[1], ex[0]))
    gx = cv2.Sobel(Ls, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(Ls, cv2.CV_32F, 0, 1, ksize=3)
    J = [cv2.GaussianBlur(a, (0, 0), 1.5) for a in (gx * gx, gy * gy, gx * gy)]
    lam = np.sqrt((J[0] - J[1]) ** 2 + 4 * J[2] ** 2)
    coh = lam / (J[0] + J[1] + 1e-6)
    ang = (0.5 * np.arctan2(2 * J[2], J[0] - J[1]) + np.pi / 2 - roll) % np.pi   # strand direction, face frame
    pyr, cur = [], Ls
    for _ in range(4):
        lo = cv2.GaussianBlur(cur, (0, 0), 2.0)
        pyr.append((cur - lo) ** 2)
        cur = lo
    c = Ls[1:-1, 1:-1]
    nb = [Ls[:-2, :-2], Ls[:-2, 1:-1], Ls[:-2, 2:], Ls[1:-1, 2:], Ls[2:, 2:], Ls[2:, 1:-1], Ls[2:, :-2], Ls[1:-1, :-2]]
    bits = np.stack([(n >= c + 2.0) for n in nb], 0).astype(np.int32)
    trans = np.abs(np.diff(np.concatenate([bits, bits[:1]], 0), axis=0)).sum(0)
    lbp = np.pad(np.where(trans <= 2, bits.sum(0), 9), 1, constant_values=-1)
    out = {}
    for k, m in regions.items():
        ms = cv2.resize(m.astype(np.uint8), (Ls.shape[1], Ls.shape[0]), interpolation=cv2.INTER_NEAREST) > 0
        ms = cv2.erode(ms.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
        if ms.sum() < 60:
            out[k] = None
            continue
        e = (J[0] + J[1])[ms]
        oh = np.histogram(ang[ms], 8, (0, np.pi), weights=e)[0]
        be = np.array([p[ms].mean() for p in pyr])
        lh = np.histogram(lbp[ms], 10, (-0.5, 9.5))[0]
        v = Ls[ms]
        hi = (Ls > np.percentile(v, 92)) & ms
        Y = np.where(v > 8, ((v + 16) / 116) ** 3, v / 903.3)  # L* -> relative luminance
        med = max(float(np.median(Y)), 1e-6)
        nlab = cv2.connectedComponents(hi.astype(np.uint8))[0] - 1
        out[k] = {"coh": round(float(np.average(coh[ms], weights=e + 1e-6)), 4),
                  "ori": [round(float(x), 4) for x in oh / (oh.sum() + 1e-9)],
                  "bands": [round(float(x), 4) for x in be / (be.sum() + 1e-9)],
                  "lbp": [round(float(x), 4) for x in lh / (lh.sum() + 1e-9)],
                  "cv": round(float(v.std() / (v.mean() + 1e-6)), 4),
                  "hiFrag": round(float(nlab / (hi.sum() / 64.0 + 1e-6)), 4),
                  "hiRatio": round(float(np.percentile(Y, 99)) / med, 4),
                  "hiFrac2x": round(float((Y > 2 * med).mean()), 4)}
    # beard-boundary softness: 10-90 % rise width across the beard edge on skin, in IOD (skin->beard contrast over
    # the gradient magnitude at the boundary, median)
    bm = cv2.resize(beard_mask.astype(np.uint8), (Ls.shape[1], Ls.shape[0]), interpolation=cv2.INTER_NEAREST)
    edge = (cv2.dilate(bm, np.ones((3, 3), np.uint8)) - cv2.erode(bm, np.ones((3, 3), np.uint8))) > 0
    gm = cv2.GaussianBlur(np.hypot(gx, gy) / 8.0, (0, 0), 1.0)
    inner = Ls[bm > 0]
    if edge.sum() > 40 and len(inner) > 40:
        contrast = max(skinL - float(np.median(inner)), 1.0)
        out["beardEdgeWidth"] = round(float(np.median(0.8 * contrast / (gm[edge] + 1e-3))) / 64.0, 4)
    return out


def models(task, seg):
    from mediapipe.tasks.python import vision, BaseOptions
    det = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=task), num_faces=1))
    sg = vision.ImageSegmenter.create_from_options(vision.ImageSegmenterOptions(
        base_options=BaseOptions(model_asset_path=seg), output_confidence_masks=True, output_category_mask=False))
    return det, sg


def run_one(det, sg, im):
    """im: PIL RGB. Crops around the face (hair and beard included) before segmenting."""
    import mediapipe as mp
    from PIL import Image
    a = np.ascontiguousarray(np.asarray(im))
    r = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=a))
    if not r.face_landmarks:
        return None
    w, h = im.size
    P = np.array([[p.x * w, p.y * h] for p in r.face_landmarks[0][:468]])
    (x0, y0), (x1, y1) = P.min(0), P.max(0)
    half = 0.95 * max(x1 - x0, y1 - y0)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2 - 0.25 * (y1 - y0)
    S = 768
    k = S / (2 * half)
    crop = im.transform((S, S), Image.EXTENT, (cx - half, cy - half, cx + half, cy + half), Image.BICUBIC)
    c = np.ascontiguousarray(np.asarray(crop))
    res = sg.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=c))
    ms = [m.numpy_view().astype(np.float32) for m in res.confidence_masks]
    hair, person = ms[1], 1.0 - ms[0]
    lm = (P - [cx - half, cy - half]) * k
    return measure_image(c, lm, hair, person)


def aggregate(per):
    vals = [v for v in per.values() if v]
    agg = {}
    for x in XS:
        hs = [v["hairline"][str(x)] for v in vals if v["hairline"][str(x)] is not None]
        agg[f"hairline{x:+.1f}"] = round(float(np.median(hs)), 3) if hs else None
    for k in ("crown", "skinL"):
        hs = [v[k] for v in vals if v[k] is not None]
        agg[k] = round(float(np.median(hs)), 3) if hs else None
    for k in vals[0]["beard"]:
        agg[f"beard.{k}"] = round(float(np.median([v["beard"][k] for v in vals])), 3)
    bt = [b for v in vals for b in v["beardTop"] if b is not None]
    agg["beardTop"] = round(float(np.median(bt)), 3) if bt else None
    for k in ("scalp", "temples", "beard", "moustache", "browL", "browR"):
        cs = [v["colors"].get(k) for v in vals if v["colors"].get(k)]
        if cs:
            agg[f"lab.{k}"] = [round(float(np.median([c["lab"][i] for c in cs])), 1) for i in range(3)]
            if "grey" in cs[0]:
                agg[f"grey.{k}"] = round(float(np.median([c["grey"] for c in cs])), 3)
    return agg


def main():
    from PIL import Image, ImageOps
    cmd = sys.argv[1]
    det, sg = models(sys.argv[4], sys.argv[5])
    per = {}
    if cmd == "measure":
        cfg, d = sys.argv[2].split("::")
        for name in json.load(open(cfg))["photos"]:
            im = ImageOps.exif_transpose(Image.open(os.path.join(d, name))).convert("RGB")
            per[os.path.splitext(name)[0]] = run_one(det, sg, im)
    else:
        for path in json.load(open(sys.argv[2])):
            per[os.path.basename(path)] = run_one(det, sg, Image.open(path).convert("RGB"))
    out = {"per": per, "agg": aggregate(per)}
    json.dump(out, open(sys.argv[3], "w"), indent=1)
    print(json.dumps(out["agg"], indent=1))


if __name__ == "__main__":
    main()
