"""Eyebrow shape, density, direction and colour (owyn-9ah.81; docs/art/likeness-tests.md § Brows). Offline (MediaPipe
Face Landmarker). Prints and writes numbers only, never an image.

  python brows.py <out.json> <face_landmarker.task> <iod_mm> <group>=<glob>[,<glob>...] ...

<iod_mm>: distance between the outer eye corners on the head (landmarks 33-263), the scale. Each brow is resampled into
its own frame: t = 0 at the inner end .. 1 at the outer end of MediaPipe's brow contour, s = -1 on its lower and +1 on
its upper line. Reported per brow and as medians over the images:
- cover[t][s]: how dark each cell is against the bare skin above and below the brow (0 = skin, 1 = the brow's own darkest)
- lo, hi, mm: where cover falls to half its peak below and above, and the height between them, per t
- dir: strand direction per t in degrees (0 = straight out toward the temple, 90 = up), coh = how much strands agree
- L, sat, ratio: lightness and saturation of the darkest third and luminance of the whole brow, all against the skin
- cv: luminance variation inside the brow (chunky cards score high)
"""
import glob, json, sys
import numpy as np
import cv2
from haircolor import SKIN, LUM, Lstar, lin

UP = {"R": [107, 66, 105, 63, 70], "L": [336, 296, 334, 293, 300]}
LO = {"R": [55, 65, 52, 53, 46], "L": [285, 295, 282, 283, 276]}
T = np.linspace(-0.1, 1.1, 25)
S = np.linspace(-2.2, 2.2, 45)
NT, NS = 192, 128


def spline(p, t):
    """Points along the contour by arc length, extended past its ends."""
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    d /= d[-1]
    from scipy.interpolate import PchipInterpolator
    f = PchipInterpolator(d, p, axis=0)
    q = f(np.clip(t, 0, 1))
    a, b = f.derivative()(0.02), f.derivative()(0.98)
    return q + np.minimum(t, 0)[:, None] * a + np.maximum(t - 1, 0)[:, None] * b


def brow(rgb, P, side, mmpx):
    t, s = np.linspace(T[0], T[-1], NT), np.linspace(S[0], S[-1], NS)
    u, l = spline(P[UP[side]], t), spline(P[LO[side]], t)
    m, h = (u + l) / 2, (u - l) / 2
    G = m[None] + s[:, None, None] * h[None]
    img = lin(rgb)
    w = cv2.remap(img, G[..., 0].astype(np.float32), G[..., 1].astype(np.float32), cv2.INTER_LINEAR)
    Y = w @ LUM
    # bare skin: a line from below the brow (above the lid's crease) to above it, per column, smoothed along t
    k = lambda a: cv2.GaussianBlur(a.astype(np.float32)[None], (0, 0), 14)[0]
    hi = k(np.percentile(Y[(s > 1.7)], 60, axis=0))
    lo = k(np.percentile(Y[(s < -1.35) & (s > -2.0)], 60, axis=0))
    f = np.clip((s + 1.6) / 3.4, 0, 1)[:, None]
    skin = lo * (1 - f) + hi * f
    drop = np.clip(1 - Y / np.maximum(skin, 1e-4), 0, 1)
    c = np.array([[drop[np.abs(s - b) < .06][:, np.abs(t - a) < .03].mean() for b in S] for a in T])
    peak = np.percentile(c[(T > .1) & (T < .9)].max(1), 50)
    rows = {"lo": [], "hi": [], "mm": []}
    for i, a in enumerate(T):
        r = np.convolve(np.pad(c[i], 1, mode="edge"), [.25, .5, .25], "valid")
        j = int(np.argmax(np.where(np.abs(S) < 1.4, r, 0)))
        half = .5 * peak
        if r[j] < half:
            for q in rows.values():
                q.append(np.nan)
            continue
        x = j
        while x > 0 and r[x - 1] > half:
            x -= 1
        y = j
        while y < len(S) - 1 and r[y + 1] > half:
            y += 1
        hh = np.linalg.norm(np.array([np.interp(a, t, h[:, 0]), np.interp(a, t, h[:, 1])])) * mmpx
        rows["lo"].append(S[x]); rows["hi"].append(S[y]); rows["mm"].append((S[y] - S[x]) * hh)
    # strand direction from the image itself (the frame above is stretched)
    L = Lstar(cv2.GaussianBlur(img, (0, 0), max(.12 / mmpx, .5)) @ LUM).astype(np.float32)
    gx, gy = cv2.Sobel(L, cv2.CV_32F, 1, 0), cv2.Sobel(L, cv2.CV_32F, 0, 1)
    J = [cv2.remap(cv2.GaussianBlur(a, (0, 0), .6 / mmpx), G[..., 0].astype(np.float32), G[..., 1].astype(np.float32), cv2.INTER_LINEAR) for a in (gx * gx, gy * gy, gx * gy)]
    ex = P[263] - P[33]
    roll = np.arctan2(ex[1], ex[0])
    dirs, cohs = [], []
    for a in np.linspace(.05, .95, 10):
        q = (np.abs(s)[:, None] < .55) & (np.abs(t - a)[None] < .05)
        a_, b_, c_ = (j[q].sum() for j in J)
        ang = .5 * np.arctan2(2 * c_, a_ - b_) + np.pi / 2 - roll          # along the strands, image frame (y down)
        d = np.degrees(-ang if side == "L" else np.pi + ang) % 180         # 0 = outward, 90 = up
        dirs.append(float(d)); cohs.append(float(np.hypot(a_ - b_, 2 * c_) / (a_ + b_ + 1e-6)))
    inside = (np.abs(s)[:, None] < .8) & (t > .08)[None] & (t < .85)[None]
    A = w / np.maximum(skin[..., None], 1e-4) * (SKIN @ LUM)
    px = A[inside]
    y = px @ LUM
    dark = px[y <= np.percentile(y, 33)].mean(0)
    # hue of the skin beside it, so a tinted light drops out
    sk = np.median(w[(np.abs(s) > 1.7)][:, (t > .1) & (t < .9)].reshape(-1, 3), 0)
    tint = SKIN / (sk / (sk @ LUM) * (SKIN @ LUM))
    dark = dark * tint
    # fine-scale variation at 0.35 mm
    li = Lstar(y)
    length = np.linalg.norm(np.diff(m[(t >= 0) & (t <= 1)], axis=0), axis=1).sum() * mmpx
    return dict(cover=c / max(peak, 1e-3), peak=float(peak), **{k: np.array(v) for k, v in rows.items()}, dir=np.array(dirs), coh=np.array(cohs),
                L=float(Lstar(dark @ LUM)), sat=float(1 - dark[2] / dark[0]), ratio=float(y.mean() / (SKIN @ LUM)), cv=float(li.std() / li.mean()), length=float(length),
                contour=np.linalg.norm(h, axis=1)[[np.argmin(abs(t - a)) for a in T]] * 2 * mmpx)


def main():
    from hair import models  # noqa: F401  (same environment)
    import mediapipe as mp
    from mediapipe.tasks.python import vision, BaseOptions
    from PIL import Image, ImageOps
    out, task, iod = sys.argv[1], sys.argv[2], float(sys.argv[3])
    det = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=task), num_faces=1))
    res = {"T": T.round(3).tolist(), "S": S.round(3).tolist()}
    for g in sys.argv[4:]:
        name, spec = g.split("=", 1)
        rows = []
        for p in [q for s in spec.split(",") for q in sorted(glob.glob(s))]:
            a = np.ascontiguousarray(np.asarray(ImageOps.exif_transpose(Image.open(p)).convert("RGB")))
            r = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=a))
            if not r.face_landmarks:
                continue
            h, w = a.shape[:2]
            F = np.array([[q.x * w, q.y * h, q.z * w] for q in r.face_landmarks[0]])
            mmpx = iod / np.linalg.norm(F[263] - F[33])
            turn = np.degrees(np.arctan2(F[263, 2] - F[33, 2], F[263, 0] - F[33, 0]))   # > 0: his left side is farther away
            for side in "LR":
                if (turn if side == "L" else -turn) > 18 or mmpx > .45:
                    continue
                rows.append({"side": side, "turn": turn, "mmpx": mmpx, **brow(a, F[:, :2], side, mmpx)})
        if not rows:
            print(name, "no usable images")
            continue
        med = lambda k, sel=rows: np.nanmedian([r[k] for r in sel], 0)
        q = {k: np.round(med(k), 3).tolist() for k in ("cover", "peak", "lo", "hi", "mm", "contour", "coh", "L", "sat", "ratio", "cv", "length", "mmpx")}
        d = np.radians(2 * np.array([r["dir"] for r in rows])); wt = np.array([r["coh"] for r in rows])
        q["dir"] = np.round(np.degrees(np.arctan2((np.sin(d) * wt).sum(0), (np.cos(d) * wt).sum(0)) / 2) % 180, 0).tolist()
        q["n"] = len(rows)
        res[name] = q
        print(f"\n== {name}: {len(rows)} brows, {q['mmpx']} mm/px; length {q['length']} mm; L {q['L']} sat {q['sat']} whole/skin {q['ratio']} peak {q['peak']} cv {q['cv']}")
        print("  spread L " + str(np.round(np.percentile([r["L"] for r in rows], [25, 75]), 1)) + "  peak " + str(np.round(np.percentile([r["peak"] for r in rows], [25, 75]), 2)))
        for k in ("mm", "contour", "lo", "hi"):
            print(f"  {k:8s}" + " ".join(f"{v:5.1f}" for v in q[k]))
        print("  t       " + " ".join(f"{v:5.2f}" for v in T))
        print("  dir     " + " ".join(f"{v:5.0f}" for v in q["dir"]) + "   coh " + " ".join(f"{v:.2f}" for v in q["coh"]))
        c = np.array(q["cover"])
        for j in range(len(S) - 1, -1, -3):
            print(f"  s {S[j]:5.1f} " + " ".join(f"{100 * v:4.0f}" for v in c[::2, j]))
    json.dump(res, open(out, "w"), allow_nan=True)


if __name__ == "__main__":
    main()
