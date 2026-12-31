"""Realism metrics (owyn-9ah.61; docs/art/realism-loop.md, docs/art/likeness-tests.md "Realism"). Everything runs on
this machine; it reads photos and textured renders and writes numbers only.

  python realism.py <realism-in.json> <out.json> <photo-reference-cache.json>

Input: realism-run.ts (fixed views; per photo, renders at the photo's solved pose at twice the suite's crop).
Scale: mm at the head (camera distance / focal length), so photos and renders at any crop compare. Photos are resampled
from the originals with an area filter; bands finer than the photo resolves are left out.

Keys (`real.*`, lower is better unless noted; signed values end in `.d`, `.log2` or `.dL/.da/.db`, 0 = like the photos):
  tex.<region>.<L|a>.<band>.log2   band-pass RMS of L* or a* inside the region, render over photo
  tone.<region>.{dL,da,db}         region minus cheek, render minus photo (independent of exposure and white balance)
  hist.<region>                    1-D Wasserstein distance of the Lab histograms (mean over channels), after matching
                                   exposure and white balance on the cheeks
  spec.<region>.log2               p99 / median luminance, render over photo
  perc.{lpips,dists}.<area>        landmark-warped onto the photo, exposure and white balance matched
  beard.*, albedo.*, eyes.*        see measure_beard, measure_albedo, measure_eyes
  patch.*                          see measure_patches
  detail.*                         see measure_detail
"""
import json, os, sys, warnings
import numpy as np
import cv2

warnings.filterwarnings("ignore")
BANDS = {"fine": (0.35, 0.7), "pore": (0.7, 1.4), "mid": (1.4, 2.8), "blotch": (2.8, 5.6)}   # sigma pairs, mm
IOD = (33, 263)
OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149,
        150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
LIPS_OUT = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146]
LIPS_IN = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95]
EYE = {"R": [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7],
       "L": [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249]}
IRIS = {"R": [468, 469, 470, 471, 472], "L": [473, 474, 475, 476, 477]}
# discs: (landmark weights, radius in IOD); the side is dropped when it is turned away
DISCS = {
    "forehead": [({151: 1}, .13), ({108: 1}, .09), ({337: 1}, .09)],
    "cheek": [({50: 1}, .11), ({280: 1}, .11)],
    "nose": [({195: 1}, .06), ({5: 1}, .06)],
    "underEye": [({118: 1}, .05), ({119: 1}, .045), ({347: 1}, .05), ({348: 1}, .045)],
    "moustache": [({164: 1}, .055), ({92: 1}, .05), ({322: 1}, .05)],
    "chin": [({199: 1}, .1)],
    "jaw": [({214: .5, 172: .5}, .09), ({434: .5, 397: .5}, .09)],
}
MIDLINE = (151, 195, 5, 164, 199)
CACHE_V = 4   # bump when the photo-against-photo scores change
SKIN, BEARD = ("forehead", "cheek", "nose", "underEye"), ("moustache", "chin", "jaw")


def to_lin(c):
    c = np.asarray(c, np.float32) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - 0.055).astype(np.float32)


def lab(lin):
    M = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]], np.float32)
    xyz = lin @ M.T / np.array([0.95047, 1.0, 1.08883], np.float32)
    f = np.where(xyz > 0.008856, np.cbrt(np.maximum(xyz, 0)), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1).astype(np.float32)


def read(path):
    return cv2.cvtColor(cv2.imread(path, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)


def photo_crop(path, view, size):
    """The suite's crop of the original at `size` px, area-filtered. Returns the image and native px per output px."""
    from PIL import Image
    from photo import open_rgb
    im = open_rgb(path)
    k = view["fullW"] / im.size[0]
    x0, y0 = view["offX"] / k, view["offY"] / k
    s = view["w"] / k
    pad = int(max(0, -x0, -y0, x0 + s - im.size[0], y0 + s - im.size[1])) + 2
    a = cv2.copyMakeBorder(np.asarray(im), pad, pad, pad, pad, cv2.BORDER_REPLICATE)
    out = Image.fromarray(a).resize((size, size), Image.LANCZOS, box=(x0 + pad, y0 + pad, x0 + pad + s, y0 + pad + s))
    return np.asarray(out), s / size


def pt(lm, w):
    return sum(np.array(lm[i], float) * k for i, k in w.items())


def far_side(lm):
    """The side of the face turned away by more than 25 deg: -1, 1 or None. It is the one whose eye corner is nearer the nose bridge
    in the image."""
    nose, ax = np.array(lm[168], float), np.subtract(lm[IOD[1]], lm[IOD[0]]).astype(float)
    ax /= np.linalg.norm(ax)
    dR, dL = (abs(np.dot(np.subtract(lm[i], nose), ax)) for i in (33, 263))
    return None if min(dR, dL) > .62 * max(dR, dL) else (-1 if dR < dL else 1)


def masks(lm, shape, yaw=0.0, far=...):
    """Region masks (bool) from 2D landmarks, without the `far` side. A render takes it from its photo, so both show the same cheek."""
    h, w = shape
    iod = np.linalg.norm(np.subtract(lm[IOD[1]], lm[IOD[0]])) / max(np.cos(np.radians(min(abs(yaw), 60))), .5)
    out = {}
    if far is ...:
        far = far_side(lm)
    for r, ds in DISCS.items():
        m = np.zeros((h, w), np.uint8)
        for wts, rad in ds:
            c = pt(lm, wts)
            # by the landmark's own side (left of him from 248 on), not by where it lands in the picture: near the nose that flips
            if far is not None and min(wts) not in MIDLINE and (min(wts) >= 248) == (far == 1):
                continue
            cv2.circle(m, tuple(int(round(v)) for v in c), int(round(rad * iod)), 1, -1)
        out[r] = m > 0
    poly = lambda ids: cv2.fillPoly(np.zeros((h, w), np.uint8), [np.round([lm[i] for i in ids if lm[i][0] > -1e4]).astype(np.int32)], 1) > 0   # one missing corner must not open the outline
    out["lips"] = poly(LIPS_OUT) & ~poly(LIPS_IN)
    out["oval"] = poly(OVAL)
    return out


def bands(ch, m, mmpx, native=None):
    """RMS of the band-passed channel inside m (normalised convolution: nothing leaks in from outside). native: native
    image pixels per image pixel; a band needs its fine sigma >= 0.8 native px."""
    ys, xs = np.where(m)
    if len(ys) < 200:
        return {}
    pad = int(6 * BANDS["blotch"][1] / mmpx) + 2
    y0, y1, x0, x1 = max(ys.min() - pad, 0), ys.max() + pad, max(xs.min() - pad, 0), xs.max() + pad
    c, mm = ch[y0:y1, x0:x1].astype(np.float32), m[y0:y1, x0:x1].astype(np.float32)
    mu = c[mm > 0].mean()

    def blur(s):
        k = (0, 0)
        return cv2.GaussianBlur((c - mu) * mm, k, s) / np.maximum(cv2.GaussianBlur(mm, k, s), 1e-3)
    out = {}
    for b, (s0, s1) in BANDS.items():
        if s0 / mmpx < 0.6 or (native and native > 1 and s0 / mmpx * native < 0.8) or (native and native < 1 and s0 / mmpx * native < 0.8):
            continue
        d = blur(s0 / mmpx) - blur(s1 / mmpx)
        out[b] = float(np.sqrt((d[mm > 0] ** 2).mean()))
    return out


def region_stats(img, lm, mmpx, yaw, native=None, far=...):
    lin = to_lin(img)
    L = lab(lin)
    M = masks(lm, img.shape[:2], yaw, far)
    Y = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    out = {}
    for r in (*SKIN, *BEARD, "lips", "oval"):
        m = M[r]
        if m.sum() < 200:
            continue
        s = {"lab": L[m].mean(0).tolist(), "sd": L[m].std(0).tolist()}
        if r in BEARD:
            s["coh"] = coherence(L[..., 0], m, mmpx)
        if r not in ("oval", "lips"):
            s["L"] = bands(L[..., 0], m, mmpx, native)
            s["a"] = bands(L[..., 1], m, mmpx, native)
            s["spec"] = float(np.percentile(Y[m], 99) / max(np.median(Y[m]), 1e-5))
        out[r] = s
    return out, L, lin, M


def edge_profile(L, lm, mmpx, yaw):
    """L* along a strip from the bare cheek to the jaw beard, on the near side: skin-to-beard step (L*), the 10-90 %
    width of the monotone part (mm) and the steepest slope (L* per mm)."""
    best = None
    for a, b in ((50, 172), (280, 397)):
        if yaw is not None and abs(yaw) > 12 and np.linalg.norm(np.subtract(lm[a], lm[168])) < np.linalg.norm(np.subtract(lm[330 - a], lm[168])):
            continue
        A, B = np.array(lm[a], float), np.array(lm[b], float)
        n = np.linalg.norm(B - A)
        u = (B - A) / n
        v = np.array([-u[1], u[0]])
        wdt = 0.13 * np.linalg.norm(np.subtract(lm[263], lm[33]))
        s, t = np.arange(0, n, .5), np.arange(-wdt, wdt, 1.0)
        P = A + s[:, None, None] * u + t[None, :, None] * v
        prof = cv2.remap(L[..., 0], P[..., 0].astype(np.float32), P[..., 1].astype(np.float32), cv2.INTER_LINEAR).mean(1)
        sm = cv2.GaussianBlur(prof.reshape(-1, 1).astype(np.float32), (0, 0), 1.0 / (0.5 * mmpx)).ravel()
        top, bot = sm[: max(3, len(sm) // 6)].mean(), np.percentile(sm[len(sm) // 2:], 15)
        step = float(top - bot)
        if step < 3:
            r = {"step": step, "width": None, "slope": None}
        else:
            i90 = int(np.argmax(sm < top - .1 * step))
            i10 = int(np.argmax(sm < top - .9 * step))
            g = np.abs(np.gradient(sm)) / (0.5 * mmpx)
            r = {"step": step, "width": float(abs(i10 - i90) * .5 * mmpx), "slope": float(g.max())}
        best = [r] if best is None else best + [r]
    if not best:
        return None
    f = lambda k: (lambda v: float(np.mean(v)) if v else None)([x[k] for x in best if x[k] is not None])
    return {k: f(k) for k in ("step", "width", "slope")}


def hair_mask(a, b, thr=24):
    return np.abs(a.astype(int) - b.astype(int)).sum(-1) > thr


def measure_eyes(img, lm):
    """Sclera and iris lightness/chroma and the catchlight (p99.5 L* in the opening), mean over the eyes that are open."""
    L = lab(to_lin(img))
    out = []
    for s in "RL":
        if len(lm) < 478:
            return None
        poly = cv2.fillPoly(np.zeros(img.shape[:2], np.uint8), [np.round([lm[i] for i in EYE[s]]).astype(np.int32)], 1)
        wdt = np.linalg.norm(np.subtract(lm[EYE[s][0]], lm[EYE[s][8]]))
        poly = cv2.erode(poly, np.ones((3, 3), np.uint8), iterations=max(1, int(wdt * .015)))
        c = np.array(lm[IRIS[s][0]], float)
        r = np.mean([np.linalg.norm(np.subtract(lm[i], c)) for i in IRIS[s][1:]])
        yy, xx = np.mgrid[0:img.shape[0], 0:img.shape[1]]
        d = np.hypot(xx - c[0], yy - c[1])
        op = poly > 0
        iris, scl = op & (d < .85 * r) & (d > .4 * r), op & (d > 1.15 * r)
        if iris.sum() < 60 or scl.sum() < 60:
            continue
        out.append([*np.median(L[scl], 0), *np.median(L[iris], 0), np.percentile(L[..., 0][op], 99.5)])
    if not out:
        return None
    v = np.mean(out, 0)
    return {"scleraL": float(v[0]), "scleraC": float(np.hypot(v[1], v[2])), "irisL": float(v[3]), "irisC": float(np.hypot(v[4], v[5])), "catch": float(v[6])}


# ---- perceptual ----------------------------------------------------------------------------------------------
_nets = {}


def nets():
    if not _nets:
        import torch, lpips
        from DISTS_pytorch import DISTS
        torch.set_grad_enabled(False)
        _nets.update(torch=torch, lpips=lpips.LPIPS(net="alex", spatial=True, verbose=False).eval(), dists=DISTS().eval())
    return _nets


def warp_to(src, slm, dlm, shape):
    """Piecewise-affine warp of src (float RGB) by landmark triangles onto dlm: geometry and expression drop out, what is
    left is appearance."""
    from scipy.spatial import Delaunay
    S, D = np.asarray(slm[:468], np.float32), np.asarray(dlm[:468], np.float32)
    tri = Delaunay(D)
    h, w = shape
    yy, xx = np.mgrid[0:h, 0:w]
    q = np.stack([xx.ravel(), yy.ravel()], -1).astype(np.float32)
    t = tri.find_simplex(q)
    ok = t >= 0
    X = tri.transform[t[ok]]
    b = np.einsum("nij,nj->ni", X[:, :2], q[ok] - X[:, 2])
    bc = np.c_[b, 1 - b.sum(1)]
    P = np.einsum("ni,nij->nj", bc, S[tri.simplices[t[ok]]])
    mx, my = np.full(h * w, -1, np.float32), np.full(h * w, -1, np.float32)
    mx[ok], my[ok] = P[:, 0], P[:, 1]
    return cv2.remap(src, mx.reshape(h, w), my.reshape(h, w), cv2.INTER_LINEAR)


def perceptual(ref, rlm, tst, tlm, yaw, size=512):
    """LPIPS (AlexNet, spatial map averaged per area) and DISTS (crops) of tst warped onto ref. Inputs sRGB uint8."""
    n = nets()
    torch = n["torch"]
    R, T = to_lin(ref), to_lin(tst)
    P = np.asarray([rlm[i] for i in OVAL], float)
    (x0, y0), (x1, y1) = P.min(0), P.max(0)
    s = max(x1 - x0, y1 - y0) * 1.04
    ox, oy = (x0 + x1) / 2 - s / 2, (y0 + y1) / 2 - s / 2
    k = size / s
    A = np.array([[k, 0, -ox * k], [0, k, -oy * k]], np.float32)
    red = lambda im, kk: cv2.GaussianBlur(im, (0, 0), .45 / kk) if kk < .9 else im
    a = cv2.warpAffine(red(R, k), A, (size, size))
    lm2 = (np.asarray(rlm[:468], float) - [ox, oy]) * k
    kt = k * np.linalg.norm(np.subtract(rlm[263], rlm[33])) / np.linalg.norm(np.subtract(tlm[263], tlm[33]))
    b = warp_to(red(T, kt), tlm, lm2, (size, size))
    M = masks(lm2, (size, size), yaw, far_side(tlm))
    ov = M["oval"]
    b = b * (a[M["cheek"]].mean(0) / np.maximum(b[M["cheek"]].mean(0), 1e-4))
    a, b = to_srgb(a), to_srgb(b)
    a, b = np.where(ov[..., None], a, .5), np.where(ov[..., None], b, .5)
    ten = lambda im: torch.from_numpy(im.astype(np.float32)).permute(2, 0, 1)[None]
    mp = n["lpips"](ten(a) * 2 - 1, ten(b) * 2 - 1)[0, 0].numpy()
    iod = np.linalg.norm(lm2[263] - lm2[33])
    disc = lambda c, r: (np.hypot(*(np.mgrid[0:size, 0:size][::-1] - np.asarray(c)[:, None, None])) < r * iod) & ov
    eyes = disc(lm2[[33, 133]].mean(0), .3) | disc(lm2[[362, 263]].mean(0), .3)
    beard = ov & (np.mgrid[0:size, 0:size][0] > lm2[2][1]) & ~M["lips"]
    skin = M["forehead"] | M["cheek"] | M["nose"] | M["underEye"]
    mouth = disc(lm2[[13, 14]].mean(0), .35)
    out = {f"lpips.{q}": float(mp[m].mean()) for q, m in dict(face=ov, skin=skin, beard=beard, eyes=eyes, mouth=mouth).items() if m.any()}

    def crop(c, r):
        r = int(r * iod)
        cx, cy = int(np.clip(c[0], r, size - r)), int(np.clip(c[1], r, size - r))
        g = lambda im: torch.nn.functional.interpolate(ten(im[cy - r:cy + r, cx - r:cx + r]), (256, 256), mode="bilinear", antialias=True)
        return float(n["dists"](g(a), g(b)))
    out["dists.face"] = float(n["dists"](ten(a), ten(b)))
    out["dists.eyes"] = crop(lm2[168], .6)
    out["dists.beard"] = crop(lm2[[17, 152]].mean(0), .55)
    vis = [i for i in (50, 280) if M["cheek"][int(np.clip(lm2[i][1], 0, size - 1)), int(np.clip(lm2[i][0], 0, size - 1))]]
    if vis:
        out["dists.cheek"] = float(np.mean([crop(lm2[i], .2) for i in vis]))
    return out


def histo(La, Lb, ma, mb, wa, wb):
    """Mean over L*, a*, b* of the 1-D Wasserstein distance between region histograms (cheek-matched)."""
    q = np.linspace(.01, .99, 99)
    return float(np.mean([np.abs(np.quantile(La[ma][:, c], q) - np.quantile(Lb[mb][:, c], q)).mean() for c in range(3)]))


# ---- beard and albedo ------------------------------------------------------------------------------------------
def measure_beard(fixed, rig):
    """Beard geometry and shading from clay views (safe pixels). thick*: how far the beard moves the silhouette out (mm),
    rough: its standard deviation along the contour after a 6 mm high-pass (mm; a film follows the skin, a coat breaks the
    contour). relief*: band RMS of L* inside the beard; lum: beard L* minus clay skin L* beside it."""
    out = {}

    def get(n):
        v = fixed.get(n)
        f = v and (v["files"] if rig == "neutral" else v["site"])
        return (v, read(f["clayhair"]), read(f["claybald"])) if f else None
    for n, name in (("profR", "profile"), ("below", "below")):
        g = get(n)
        if not g:
            continue
        v, a, b = g
        bg = b[2, 2].astype(int) if rig == "neutral" else a[2, 2].astype(int)
        head, full = (np.abs(b.astype(int) - bg).sum(-1) > 12), (np.abs(a.astype(int) - bg).sum(-1) > 12)
        head = cv2.morphologyEx(head.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
        full = np.maximum(cv2.morphologyEx(full.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8)), head)
        dist = cv2.distanceTransform(1 - head, cv2.DIST_L2, 5) * v["mmPx"]
        cs, _ = cv2.findContours(full, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        c = max(cs, key=len)[:, 0]
        ch, lip = v["lm"][152], v["lm"][17]
        if not ch or not lip:
            continue
        # chin contour: within 28 mm of the chin point and below the lower lip (profile) / anywhere (below)
        d = np.hypot(c[:, 0] - ch[0], c[:, 1] - ch[1]) * v["mmPx"]
        sel = (d < 28) & ((c[:, 1] > lip[1] + 6 / v["mmPx"]) if name == "profile" else True)
        t = dist[c[sel, 1], c[sel, 0]]
        if len(t) < 30:
            continue
        k = int(6 / v["mmPx"])
        lo = np.convolve(np.pad(t, k, mode="edge"), np.ones(2 * k + 1) / (2 * k + 1), "valid")
        out[f"{name}.thickMm"] = float(np.median(t))
        out[f"{name}.thickP90Mm"] = float(np.percentile(t, 90))
        out[f"{name}.roughMm"] = float((t - lo).std())
    for n in ("cu-beardedgeR", "cu-beardedgeL"):
        g = get(n)
        if not g:
            continue
        v, a, b = g
        m = hair_mask(a, b)
        L = lab(to_lin(a))[..., 0]
        Lb = lab(to_lin(b))[..., 0]
        core = cv2.erode(cv2.morphologyEx(m.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8)), np.ones((15, 15), np.uint8)) > 0
        jaw = (np.mgrid[0:a.shape[0], 0:a.shape[1]][0] > a.shape[0] * .5) & core
        if jaw.sum() < 2000:
            continue
        for band, val in bands(L, jaw, v["mmPx"]).items():
            out.setdefault(f"relief.{band}", []).append(val)
        out.setdefault("coverage", []).append(float(m[jaw].mean()))
        co = coherence(L, jaw, v["mmPx"])
        if co is not None:
            out.setdefault("strandCoh", []).append(co)
        for k, val in edge_quality(m, v).items():
            out.setdefault(k, []).append(val)
        out.setdefault("lumVsClay", []).append(float(L[jaw].mean() - Lb[jaw].mean()))
        skin = (~cv2.dilate(m.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)) & (cv2.dilate(m.astype(np.uint8), np.ones((3, 3), np.uint8), iterations=int(3 / v["mmPx"])) > 0)
        if skin.sum() > 500:   # skin within 3 mm of a hair: does the coat darken it (contact shadow)?
            out.setdefault("contactShadowDL", []).append(float((Lb[skin] - L[skin]).mean()))
    g = get("cu-mouth")   # the chin from the front, where the shells carry the beard alone
    if g and g[0]["lm"][17]:
        v, a, b = g
        chin = hair_mask(a, b)
        chin = cv2.morphologyEx(chin.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8)) > 0
        chin &= np.mgrid[0:a.shape[0], 0:a.shape[1]][0] > v["lm"][17][1] + 4 / v["mmPx"]
        L = lab(to_lin(a))[..., 0]
        co = coherence(L, chin, v["mmPx"])
        if co is not None:
            out["front.strandCoh"] = [co]
            for band, val in bands(L, chin, v["mmPx"]).items():
                out[f"front.relief.{band}"] = [val]
    # beard under the jaw against the beard on the cheek side, relative to clay there: 1 = lit like the skin below it
    g = get("below")
    if g:
        v, a, b = g
        m = hair_mask(a, b)
        La, Lb = lab(to_lin(a))[..., 0], lab(to_lin(b))[..., 0]
        m &= Lb > 5
        if m.sum() > 2000:
            r = np.corrcoef(cv2.GaussianBlur(La * m, (0, 0), 3 / v["mmPx"])[m], cv2.GaussianBlur(Lb * m, (0, 0), 3 / v["mmPx"])[m])[0, 1]
            out["followsSkinShading"] = float(r)
    return {k: float(np.mean(x)) for k, x in out.items()}


def coherence(L, m, mmpx):
    """Strand structure at the 0.3-0.7 mm scale inside m: structure-tensor coherence over 2 mm, weighted by gradient energy.
    1 = parallel strands, isotropic speckle or felt ~ 0.2-0.3."""
    if m.sum() < 2000:
        return None
    s = max(.25 / mmpx, .6)
    M = m.astype(np.float32)
    # the region's edge is no structure: fill outside with the local mean before differentiating
    I = cv2.GaussianBlur(np.where(m, L, L[m].mean()).astype(np.float32), (0, 0), s)
    gx, gy = cv2.Sobel(I, cv2.CV_32F, 1, 0), cv2.Sobel(I, cv2.CV_32F, 0, 1)
    w = cv2.erode(M, np.ones((3, 3), np.uint8), iterations=int(3 * s) + 1)
    J = [cv2.GaussianBlur(a * w, (0, 0), 1.0 / mmpx) for a in (gx * gx, gy * gy, gx * gy)]
    q = w > 0
    if q.sum() < 500:
        return None
    e = J[0] + J[1]
    return float((np.sqrt((J[0] - J[1]) ** 2 + 4 * J[2] ** 2)[q]).sum() / max(e[q].sum(), 1e-6))


def edge_quality(m, v):
    """The beard's cheek edge in a close-up: transition width (mm between 10 and 90 % local coverage), specks per cm2 in
    the transition (separate hair blobs under 0.15 mm2: dither, not strands) and jaggedness (RMS deviation of the half-coverage
    contour from its 10 mm average, mm: mesh-triangle teeth). Teeth are read on the cheek only, 5 mm and more past the
    mouth corner: beside it the contour jumps from the moustache's top down to the cheek's edge."""
    mm = v["mmPx"]
    c = cv2.GaussianBlur(m.astype(np.float32), (0, 0), 1.0 / mm)
    h, w = m.shape
    xs, w10, w90, y50 = [], [], [], []
    for x in range(int(.1 * w), int(.9 * w), 3):
        col = c[:, x]
        ins = np.where(col > .9)[0]
        ins = ins[ins > .15 * h]
        if not len(ins):
            continue
        y9 = ins[0]
        up = np.where(col[:y9] < .1)[0]
        if not len(up) or y9 - up[-1] > 25 / mm:
            continue
        half = up[-1] + int(np.argmax(col[up[-1]:y9 + 1] > .5))
        xs.append(x); w10.append(up[-1]); w90.append(y9); y50.append(half)
    if len(xs) < 40:
        return {}
    band = np.zeros_like(m)
    for x, a, b in zip(xs, w10, w90):
        band[max(a, 0):b, x:x + 3] = True
    n, lab_, st, _ = cv2.connectedComponentsWithStats((m & band).astype(np.uint8), connectivity=8)
    specks = (st[1:, cv2.CC_STAT_AREA] * mm * mm < .15).sum()
    y = np.array(y50, float) * mm
    k = max(3, int(10 / (3 * mm)) | 1)
    corners = [p for p in (v["lm"][i] for i in (61, 291)) if p and 0 <= p[0] < w] if "lm" in v else []
    if corners:
        cx = max(corners, key=lambda p: abs(p[0] - w / 2))[0]
        x = np.array(xs)
        y = y[x > cx + 5 / mm] if cx < w / 2 else y[x < cx - 5 / mm]
    lo = np.convolve(np.pad(y, k // 2, mode="edge"), np.ones(k) / k, "valid")
    return {"edgeWidthMm": float(np.median(np.subtract(w90, w10)) * mm), "edgeSpecks": float(specks / (band.sum() * mm * mm / 100)),
            "edgeJagMm": float(np.sqrt(np.mean((y - lo) ** 2)))}


def measure_parallax(P):
    """Apparent height of the beard over the skin under a 6 deg head turn: each 5 mm patch of beard is found again in the
    turned view, and its shift beyond the skin's own motion is divided by the shift 1 mm of height gives. A painted or
    skin-tight beard gives ~0; `lock` is the share of patches that could be matched."""
    hs, n = [], 0
    for v in P.values():
        A, B, bald = read(v["a"]["clayhair"]), read(v["b"]["clayhair"]), read(v["a"]["claybald"])
        m = hair_mask(A, bald)
        a, b = (cv2.GaussianBlur(lab(to_lin(i))[..., 0], (0, 0), 1.0) for i in (A, B))
        r, s = int(2.5 / v["mmPx"]), int(2.0 / v["mmPx"])
        for pa, pb, ua, ub in v["points"]:
            x, y = int(round(pa[0])), int(round(pa[1]))
            u, w = int(round(pb[0])), int(round(pb[1]))
            if min(x, y, u, w) < r + s + 1 or max(x, y, u, w) > a.shape[0] - r - s - 2 or m[y - r:y + r, x - r:x + r].mean() < .85:
                continue
            unit = (np.subtract(ub, ua) - np.subtract(pb, pa))   # px in the turned view per mm of height
            if np.linalg.norm(unit) * 1 < .5:
                continue
            n += 1
            R = cv2.matchTemplate(b[w - r - s:w + r + s + 1, u - r - s:u + r + s + 1], a[y - r:y + r + 1, x - r:x + r + 1], cv2.TM_CCOEFF_NORMED)
            _, pk, _, loc = cv2.minMaxLoc(R)
            if pk < .5:
                continue
            d = np.array([loc[0] - s + (u - pb[0]) - (x - pa[0]), loc[1] - s + (w - pb[1]) - (y - pa[1])])
            hs.append(float(d @ unit / (unit @ unit)))
    if n < 10:
        return {}
    return {"parallax.heightMm": float(np.median(hs)) if hs else 0.0, "parallax.heightP90Mm": float(np.percentile(hs, 90)) if hs else 0.0, "parallax.lock": len(hs) / n, "parallax.n": n}


def measure_albedo(v):
    """The head's unlit base colour in the front view: baked shading (regression of log luminance on the normals over bare
    skin: r2 and the 5-95 % spread of the fitted shading as a ratio), left-right asymmetry, blotchiness, seams, beard
    baked in the skin."""
    a, n = read(v["files"]["albedo"]), read(v["files"]["normal"])
    lm = [p if p else [-1e4, -1e4] for p in v["lm"]]
    lin = to_lin(a)
    L = lab(lin)
    M = masks(lm, a.shape[:2])
    mmpx = v["mmPx"]
    out = {}
    N = n.astype(np.float32) / 127.5 - 1
    yy, xx = np.mgrid[0:a.shape[0], 0:a.shape[1]]
    face = M["oval"] & (yy < lm[2][1]) & (N[..., 2] > .35)
    iod = np.linalg.norm(np.subtract(lm[263], lm[33]))
    for e in ((33, 133), (362, 263)):
        c = np.mean([lm[i] for i in e], 0)
        face &= np.hypot(xx - c[0], (yy - c[1]) * 1.2) > .3 * iod
    brow = np.zeros(a.shape[:2], np.uint8)
    for ids in ([70, 63, 105, 66, 107, 55, 65, 52, 53, 46], [300, 293, 334, 296, 336, 285, 295, 282, 283, 276]):
        cv2.fillPoly(brow, [cv2.convexHull(np.round([lm[i] for i in ids if lm[i][0] > -1e4]).astype(np.int32))], 1)
    face &= cv2.dilate(brow, np.ones((3, 3), np.uint8), iterations=int(2 / mmpx)) == 0
    Y = np.log(np.maximum(lin[face] @ [0.2126, 0.7152, 0.0722], 1e-4))
    x, y, z = N[face].T
    B = np.c_[np.ones_like(x), x, y, z, x * y, y * z, x * z, x * x - y * y, 3 * z * z - 1]
    co, *_ = np.linalg.lstsq(B, Y, rcond=None)
    fit = B @ co
    out["bakedShadeR2"] = float(1 - ((Y - fit) ** 2).sum() / ((Y - Y.mean()) ** 2).sum())
    out["bakedShadeRatio"] = float(np.exp(np.percentile(fit, 95) - np.percentile(fit, 5)))
    cx = np.mean([lm[33][0], lm[263][0]])
    lo = cv2.GaussianBlur(L, (0, 0), 4 / mmpx)
    mir = cv2.remap(lo, (2 * cx - xx).astype(np.float32), yy.astype(np.float32), cv2.INTER_LINEAR)
    fm = face & (cv2.remap(face.astype(np.uint8), (2 * cx - xx).astype(np.float32), yy.astype(np.float32), cv2.INTER_NEAREST) > 0)
    out["asymDE"] = float(np.linalg.norm((lo - mir)[fm], axis=-1).mean())
    sm = cv2.GaussianBlur(L, (0, 0), .8 / mmpx)
    g = np.sqrt(sum(np.square(np.gradient(sm[..., c])[0]) + np.square(np.gradient(sm[..., c])[1]) for c in range(3))) / mmpx
    # 5 mm off the brows: their hair is painted into the skin under the strands, and a landmark 1 mm lower (the brow ridge of a
    # new shape) let its upper edge into a 2 mm margin, which read as a seam (owyn-vwb.37)
    face &= cv2.distanceTransform(1 - brow, cv2.DIST_L2, 5) * mmpx > 5
    # well inside the oval, away from nostrils and nose wings, whose real gradients are the steepest on any face
    inner = face & (cv2.erode(M["oval"].astype(np.uint8), np.ones((3, 3), np.uint8), iterations=int(5 / mmpx)) > 0) & (yy < lm[2][1] - 3 / mmpx)
    for i in (98, 327, 129, 358):
        inner &= np.hypot(xx - lm[i][0], yy - lm[i][1]) > .11 * iod
    out["seamSkinP99"] = float(np.percentile(g[inner], 99))
    for r in (*SKIN, *BEARD):
        if M[r].sum() < 200:
            continue
        for ch, i in (("L", 0), ("a", 1)):
            for b, val in bands(L[..., i], M[r], mmpx).items():
                out[f"{r}.{ch}.{b}"] = val
        d = L[M[r]].mean(0) - L[M["cheek"]].mean(0)
        out[f"{r}.dL"], out[f"{r}.da"], out[f"{r}.db"] = (float(t) for t in d)
        out[f"{r}.sat"] = float(np.hypot(*L[M[r]].mean(0)[1:]) / L[M[r]].mean(0)[0])
        out[f"{r}.C"] = float(np.hypot(*L[M[r]].mean(0)[1:]))
    return out


BROWS = ([70, 63, 105, 66, 107, 55, 65, 52, 53, 46], [300, 293, 334, 296, 336, 285, 295, 282, 283, 276])


def measure_patches(eyes, mouth):
    """Blocks, patches and odd colours in the base colour around the eyes and mouth (owyn-9ah.90), from the unlit close-ups;
    bare cheek in the eye close-up is the reference, so exposure and tone drop out. Per region (periocular: 1-11 mm around
    the eye openings without the brows; perioral: 3.5-10 mm around the lips below the nose; lips: inside their
    outline and 1.5 mm off the seam (read from the normals); the outline is the head's own lip border (`lipBorder`), 1 mm in, or in runs
    without it the landmarks', 1.8 mm in, though they are off by up to 3 mm; cheek = control):
      block     share of the area where detail under 0.6 mm is missing or far too strong (outside 0.4-2.5x the cheek's:
                flat fill, blurred or upsampled patches, lashes, lip and beard hair, hard patch edges)
      chroma    95th percentile of the a*b* gradient at 0.3 mm (per mm): compression blocks and colour bleeding
      outlier   share of the area, at 0.5 mm, whose colour is off the region's median by more than 10 L* or 5 a*b*
                (on the lips: lighter or less red only, they darken toward the seam)
    lips.bare: share of the lips that isn't redder than the cheek (skin or beard fill on the lip)."""
    im, geo = {}, {}
    for k, v in (("eyes", eyes), ("mouth", mouth)):
        lin = to_lin(read(v["files"]["albedo"]))
        nz = read(v["files"]["normal"])[..., 2].astype(np.float32) / 127.5 - 1
        lm = np.array([p if p else [-1e4, -1e4] for p in v["lm"]], np.float32)
        mm = v["mmPx"]
        # the field's edge and turned-away or hidden surfaces are out
        ok = cv2.erode((nz > .45).astype(np.uint8), np.ones((3, 3), np.uint8), iterations=int(.6 / mm), borderValue=0) > 0
        im[k], geo[k] = lab(lin), (lm, mm, ok)

    def sd(lm, ids, mm, shape, hull=False):
        p = np.round(lm[ids]).astype(np.int32)
        m = cv2.fillPoly(np.zeros(shape, np.uint8), [cv2.convexHull(p) if hull else p], 1)
        return (cv2.distanceTransform(1 - m, cv2.DIST_L2, 5) - cv2.distanceTransform(m, cv2.DIST_L2, 5)) * mm
    M = {}
    lm, mm, ok = geo["eyes"]
    sh = ok.shape
    d = np.minimum(sd(lm, EYE["R"], mm, sh), sd(lm, EYE["L"], mm, sh))
    b = np.minimum(*(sd(lm, i, mm, sh, True) for i in BROWS))
    M["periocular"] = ("eyes", ok & (d > 1) & (d < 11) & (b > 2))
    yy, xx = np.mgrid[0:sh[0], 0:sh[1]]
    M["cheek"] = ("eyes", ok & (np.minimum(*(np.hypot(xx - lm[i][0], yy - lm[i][1]) for i in (50, 280))) * mm < 8))
    lm, mm, ok = geo["mouth"]
    d = sd(lm, LIPS_OUT, mm, sh)
    M["perioral"] = ("mouth", ok & (d > 3.5) & (d < 10) & (yy > lm[2][1] + 4 / mm))
    # the seam itself comes from the geometry: down each column, the sharpest turn from facing down to facing up
    ny = cv2.GaussianBlur(read(mouth["files"]["normal"])[..., 1].astype(np.float32) / 127.5 - 1, (0, 0), .2 / mm)
    k, y0 = int(.4 / mm), lm[[13, 14], 1].mean()
    turn = np.roll(ny, -k, 0) - np.roll(ny, k, 0)
    turn[np.abs(yy - y0) > 5 / mm] = -9
    row = cv2.medianBlur(turn.argmax(0).astype(np.float32)[None], 5)[0]
    if mouth.get("lipBorder"):
        lb = np.zeros_like(lm)
        for i, p in mouth["lipBorder"].items():
            lb[int(i)] = p
        inner = sd(lb, LIPS_OUT, mm, sh) < -1
    else:
        inner = d < -1.8
    M["lips"] = ("mouth", ok & inner & (np.abs(yy - row) * mm > 1.5))
    if min(M[k][1].sum() for k in M) < 200:
        return {}
    G = lambda x, s: cv2.GaussianBlur(x, (0, 0), s)
    rms, low, grad = {}, {}, {}
    for k, L in im.items():
        mm = geo[k][1]
        rms[k] = np.sqrt(G((G(L[..., 0], .15 / mm) - G(L[..., 0], .6 / mm)) ** 2, .8 / mm))
        low[k] = G(L, .5 / mm)
        s = G(L[..., 1:], .3 / mm)
        grad[k] = np.sqrt(sum(np.square(g) for c in (0, 1) for g in np.gradient(s[..., c]))) / mm
    ref, sk = np.median(rms["eyes"][M["cheek"][1]]), np.median(low["eyes"][M["cheek"][1]], 0)
    out = {}
    for r, (k, m) in M.items():
        q, c = rms[k][m] / ref, low[k][m]
        t = c - np.median(c, 0)
        out[f"{r}.flat"], out[f"{r}.harsh"] = float((q < .4).mean()), float((q > 2.5).mean())
        out[f"{r}.block"] = out[f"{r}.flat"] + out[f"{r}.harsh"]
        out[f"{r}.chroma"] = float(np.percentile(grad[k][m], 95))
        odd = (t[:, 0] > 10) | (t[:, 1] < -5) if r == "lips" else (np.abs(t[:, 0]) > 10) | (np.hypot(t[:, 1], t[:, 2]) > 5)
        out[f"{r}.outlier"] = float(odd.mean())
        for i, n in enumerate(("dL", "da", "db")):
            out[f"{r}.{n}"] = float(np.median(c, 0)[i] - sk[i])
    k, m = M["lips"]
    out["lips.bare"] = float((low[k][m][:, 1] < sk[1] + 1.5).mean())
    return out


DETAIL_V, DETAIL_MM = 2, .15   # bump when the photos' side of detail.* changes; mm per pixel of the common frame
DETAIL_BANDS = {"fine": (.35, .7), "pore": (.7, 1.4), "mid": (1.4, 2.8)}
HAIRY = ("lids", "lipBorder", "corners", "philtrum", "chin")   # lashes, moustache and beard cross the skin in the photos


def skin_detail(x, reg):
    """Per region of a log-luminance image: strength per band relative to the cheek of the same image (median of the local
    RMS, so a few lashes don't count; blur and noise of the image drop out), the same in the quarter of the region with the
    least, and `spread`: how unevenly the detail is laid out (p90 - p10 of log local energy)."""
    G = lambda a, s: cv2.GaussianBlur(a, (0, 0), s / DETAIL_MM)
    loc = lambda a: np.sqrt(np.maximum(G(a * a, 1.0), 1e-10))
    E = {b: loc(G(x, s0) - G(x, s1)) for b, (s0, s1) in DETAIL_BANDS.items()}
    e = np.log(loc(G(x, .35) - G(x, 1.4)))
    out = {}
    for r, m in reg.items():
        o = {b: float(np.median(v[m]) / np.median(v[reg["cheek"]])) for b, v in E.items()}
        o |= {f"{b}.low": float(np.percentile(v[m], 25) / np.median(v[reg["cheek"]])) for b, v in E.items()}
        out[r] = {**o, "spread": float(np.subtract(*np.percentile(e[m], [90, 10])))}
    return out


def same_structure(ref, x, reg):
    """Correlation per region of the 1.2-3 mm structure (folds, creases, marks) after moving x onto ref; the contrast is
    evened out over 3 mm first, so light and strength don't count, only where the lines are."""
    import facemap as fm
    G = lambda a, s: cv2.GaussianBlur(a, (0, 0), s / DETAIL_MM)

    def lines(a):
        d = G(a, 1.2) - G(a, 3.0)
        r = np.sqrt(G(d * d, 3.0))
        return d / np.maximum(r, np.median(r))
    a, b = lines(ref), lines(fm.shift(x, fm.align(ref, x, DETAIL_MM)))
    return {r: float(np.corrcoef(a[m], b[m])[0, 1]) for r, m in reg.items()}


def measure_detail(inp, cache):
    """Is it his skin around the eyes and mouth (owyn-9ah.94)? The unlit base colour of the close-ups against the front photos
    (within 15 deg), all in the frame of the first one. Per region:
      level     detail strength against the photos' median (log2, mean of three bands from 0.35 to 2.8 mm; < 0 = too smooth);
                where hair covers the skin, against the photos' least hairy quarter
      even      spread of the detail over the region against the photos (log2; < 0 = more evenly spread than real skin is,
                which is what generated noise looks like)
      match     correlation of the 1.2-3 mm structure with the photos, without the photo it matches best: heads are textured
                from one of these, and must match the others too. photo.*.match is what the photos score among themselves,
                photo.*.mirror what a photo scores against the others' mirror images (any similar face)."""
    import facemap as fm
    names = [n for n, p in inp["pairs"].items() if abs(p["yaw"]) < 15]   # fixed order: the solved yaw moves with every head
    if len(names) < 3:
        return {}
    X, flm = {}, None
    for n in names:
        im = fm.photo(os.path.join(inp["photoDir"], next(f for f in inp["photoFiles"] if f.startswith(n))))
        lm, mm = fm.photo_landmarks(inp["pairs"][n], im.shape[1])
        if flm is None:
            flm, size = fm.frame(lm, mm, DETAIL_MM)
        X[n] = fm.log_lum(fm.pull(im, fm.warp(flm, lm, size), DETAIL_MM / mm))
    reg = fm.regions(flm, size, DETAIL_MM)
    head = []
    for v in (inp["fixed"]["cu-eyes"], inp["fixed"]["cu-mouth"]):
        lm = np.array([p if p else [np.nan] * 2 for p in v["lm"][:468]], float)
        for i, p in (v.get("lipBorder") or {}).items():    # the detector is 2-4 mm off on the clay's lips and corners
            lm[int(i)] = p
        lm[(lm < 0).any(1) | (lm > 900).any(1)] = np.nan   # beyond the picture
        head.append(fm.log_lum(fm.pull(read(v["files"]["albedo"]), fm.warp(flm, lm, size), DETAIL_MM / v["mmPx"])))
    eyes_half = np.mgrid[0:size, 0:size][0] < flm[4][1]
    head = np.where(eyes_half, *head)
    # landmarks on clay and on photos differ by a few mm: move the head onto the first photo by its larger structure, so that
    # each region holds the same skin on both sides
    head = fm.shift(head, fm.match(X[names[0]], head, DETAIL_MM, reach=4.5, win=14.0, band=(1.2, 5.0), smooth=6.0))
    c = json.load(open(cache)) if os.path.exists(cache) else {}
    if c.get("names") != names or c.get("v") != DETAIL_V:
        m = fm.warp(flm, (flm * [-1, 1] + [size - 1, 0])[fm.mirror_ids(flm)], size)
        mir = {n: cv2.remap(x[:, ::-1], m[..., 0], m[..., 1], cv2.INTER_LINEAR) for n, x in X.items()}
        both = [(a, b) for a in names for b in names if a != b]
        c = {"v": DETAIL_V, "names": names, "stats": {n: skin_detail(x, reg) for n, x in X.items()},
             "match": [same_structure(X[a], X[b], reg) for a, b in both], "mirror": [same_structure(X[a], mir[b], reg) for a, b in both]}
        json.dump(c, open(cache, "w"))
    # share of each area with detail far stronger than the cheek's, as measure_patches counts it
    G = lambda a, q: cv2.GaussianBlur(a, (0, 0), q / DETAIL_MM)
    area = fm.patch_areas(flm, size, DETAIL_MM)

    def strong(x):
        e = np.sqrt(np.maximum(G((G(x, .15) - G(x, .6)) ** 2, .8), 1e-10))
        e = e / np.median(e[reg["cheek"]])
        return {r: float((e[m] > 2.5).mean()) for r, m in area.items()}
    st = skin_detail(head, reg)
    hits = [same_structure(X[n], head, reg) for n in names]
    out = {f"{r}.strong": v for r, v in strong(head).items()}
    for r in area:
        out |= {f"photo.{r}.strong{i}": strong(x)[r] for i, x in enumerate(X.values())}
    for r in reg:
        P = [c["stats"][n][r] for n in names]
        q = ".low" if r in HAIRY else ""
        lv = [np.log2(st[r][b] / np.median([p[b + q] for p in P])) for b in DETAIL_BANDS]
        out[f"{r}.level"] = float(np.mean(lv))
        for b, x in zip(DETAIL_BANDS, lv):
            out[f"{r}.{b}"] = float(x)
        if r in ("philtrum", "chin"):   # nothing of the skin shows in the photos: at least as detailed as his cheek
            out[f"{r}.bare"] = float(np.mean([np.log2(st[r][b]) for b in DETAIL_BANDS]))
        out[f"{r}.even"] = float(np.log2(st[r]["spread"] / np.median([p["spread"] for p in P])))
        out[f"{r}.match"] = float(np.mean(sorted(h[r] for h in hits)[:-1]))
        out[f"photo.{r}.match"] = float(np.mean([h[r] for h in c["match"]]))
        out[f"photo.{r}.mirror"] = float(np.mean([h[r] for h in c["mirror"]]))
        # the photo furthest from the others' median, each way: what "like his photos" allows
        dev = [np.mean([np.log2(p[b + q] / np.median([o[b + q] for o in P if o is not p])) for b in DETAIL_BANDS]) for p in P]
        out[f"photo.{r}.levelMin"], out[f"photo.{r}.levelMax"] = float(min(dev)), float(max(dev))
        out[f"photo.{r}.evenMin"] = float(min(np.log2(p["spread"] / np.median([o["spread"] for o in P if o is not p])) for p in P))
    return out


# ---- driver ----------------------------------------------------------------------------------------------------
def med(v):
    v = [x for x in v if x is not None and np.isfinite(x)]
    return float(np.median(v)) if v else None


def photo_reference(inp, cache):
    """Statistics of the photos alone (the target) and photo-against-photo scores (what the same face scores under
    casual changes of light, pose and camera: the floor for every comparison)."""
    names = sorted(inp["pairs"])
    ref = {"stats": {}, "perc": {}, "hist": {}}
    ims = {}
    for n in names:
        p = inp["pairs"][n]
        f = next(f for f in inp["photoFiles"] if f.startswith(n))
        im, native = photo_crop(os.path.join(inp["photoDir"], f), p["view"], p["size"])
        lm = (np.asarray(p["lm"]) * p["k"]).tolist()
        st, L, lin, M = region_stats(im, lm, p["mmPx"], p["yaw"], native)
        blink = max(p["blend"].get("eyeBlinkLeft", 0), p["blend"].get("eyeBlinkRight", 0)) > .4
        ref["stats"][n] = {"r": st, "edge": edge_profile(L, lm, p["mmPx"], p["yaw"]), "eyes": None if blink else measure_eyes(im, lm), "native": native, "mmPx": p["mmPx"], "yaw": p["yaw"]}
        ims[n] = (im, lm, L, lin, M)
    if os.path.exists(cache):
        c = json.load(open(cache))
        if c.get("names") == names and c.get("v") == CACHE_V:
            return {**ref, "perc": c["perc"], "hist": c["hist"]}, ims
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            if abs(inp["pairs"][a]["yaw"] - inp["pairs"][b]["yaw"]) > 15:
                continue
            ref["perc"][f"{a}|{b}"] = perceptual(ims[a][0], ims[a][1], ims[b][0], ims[b][1], inp["pairs"][a]["yaw"])
            ref["hist"][f"{a}|{b}"] = hist_all(ims[a], ims[b])
    json.dump({"v": CACHE_V, "names": names, "perc": ref["perc"], "hist": ref["hist"]}, open(cache, "w"))
    return ref, ims


def hist_all(A, B):
    """Region histograms with B's exposure and white balance matched to A on the cheeks."""
    (_, _, La, la, Ma), (_, _, _, lb, Mb) = A, B
    if Ma["cheek"].sum() < 200 or Mb["cheek"].sum() < 200:
        return {}
    g = la[Ma["cheek"]].mean(0) / np.maximum(lb[Mb["cheek"]].mean(0), 1e-4)
    Lb = lab(np.clip(lb * g, 0, 1))
    return {r: histo(La, Lb, Ma[r], Mb[r], None, None) for r in (*SKIN, *BEARD, "lips") if Ma[r].sum() > 200 and Mb[r].sum() > 200}


def tone(st):
    c = st.get("cheek")
    return {r: (np.array(s["lab"]) - c["lab"]).tolist() for r, s in st.items() if r not in ("oval", "cheek")} if c else {}


def main():
    inp = json.load(open(sys.argv[1]))
    ref, ims = photo_reference(inp, sys.argv[3])
    acc = {}
    add = lambda k, v: acc.setdefault(k, []).append(v) if v is not None and np.isfinite(v) else None
    per = {}
    for n, p in inp["pairs"].items():
        rlm = inp["renderLm"].get(n)
        if not rlm:
            continue
        rlm = (np.asarray(rlm) * p["k"]).tolist()
        im = read(p["files"]["rgb"])
        im0, plm, Lp, linp, Mp = ims[n]
        native = ref["stats"][n]["native"]
        st, L, lin, M = region_stats(im, rlm, p["mmPx"], p["yaw"], native, far_side(plm))
        ps = ref["stats"][n]["r"]
        row = {}
        for r in (*SKIN, *BEARD):
            if r not in st or r not in ps:
                continue
            for ch in "La":
                for b in st[r][ch]:
                    if b in ps[r][ch]:
                        row[f"tex.{r}.{ch}.{b}.log2"] = float(np.log2((st[r][ch][b] + .02) / (ps[r][ch][b] + .02)))
            if st[r].get("coh") and ps[r].get("coh"):
                row[f"beard.coh.{r}.d"] = st[r]["coh"] - ps[r]["coh"]
            row[f"spec.{r}.log2"] = float(np.log2(st[r]["spec"] / ps[r]["spec"]))
            sat = [np.hypot(*q[r]["lab"][1:]) / q[r]["lab"][0] for q in (st, ps)]   # C* / L*: exposure drops out
            row[f"sat.{r}.log2"] = float(np.log2(sat[0] / sat[1]))
        ta, tb = tone(st), tone(ps)
        for r in ta:
            if r in tb:
                for i, c in enumerate(("dL", "da", "db")):
                    row[f"tone.{r}.{c}"] = ta[r][i] - tb[r][i]
        for r in ("oval", "cheek"):
            if r in st and r in ps:
                for i, c in enumerate(("dL", "da", "db")):
                    row[f"abs.{r}.{c}"] = st[r]["lab"][i] - ps[r]["lab"][i]
        for r, v in hist_all(ims[n], (im, rlm, L, lin, M)).items():
            row[f"hist.{r}"] = v
        for k, v in perceptual(im0, plm, im, rlm, p["yaw"]).items():
            row[f"perc.{k}"] = v
        ep, er = ref["stats"][n]["edge"], edge_profile(L, rlm, p["mmPx"], p["yaw"])
        if ep and er:
            row["beard.edge.step.d"] = er["step"] - ep["step"]
            if ep["width"] and er["width"]:
                row["beard.edge.width.log2"] = float(np.log2((er["width"] + .2) / (ep["width"] + .2)))
                row["beard.edge.slope.log2"] = float(np.log2(er["slope"] / ep["slope"]))
        ey, ery = ref["stats"][n]["eyes"], measure_eyes(im, rlm)
        if ey and ery:
            for k in ey:
                row[f"eyes.{k}.d"] = ery[k] - ey[k]
        per[n] = {k: round(v, 4) for k, v in row.items()}
        for k, v in row.items():
            add(k, v)
    out = {k: med(v) for k, v in acc.items()}
    for rig in ("neutral", "site"):
        for k, v in measure_beard(inp["fixed"], rig).items():
            out[f"beard.{rig}.{k}"] = v
    for k, v in measure_parallax(inp.get("parallax", {})).items():
        out[f"beard.{k}"] = v
    for k, v in measure_albedo(inp["fixed"]["front"]).items():
        out[f"albedo.{k}"] = v
    cu = [inp["fixed"].get(k) for k in ("cu-eyes", "cu-mouth")]
    if all(v and "albedo" in v["files"] for v in cu):   # runs from before owyn-9ah.90 lack these renders
        for k, v in measure_patches(*cu).items():
            out[f"patch.{k}"] = v
        for k, v in measure_detail(inp, sys.argv[3].replace(".json", "-detail.json")).items():
            out[f"detail.{k}"] = v
    for k, v in (inp.get("head") or {}).items():
        if isinstance(v, (int, float)):
            out[f"head.{k}"] = v
    # the photos' own spread: |deviation from the photo median|, 80th percentile, in the same units
    spread = {}
    stats = ref["stats"]
    for r in (*SKIN, *BEARD):
        for ch in "La":
            for b in BANDS:
                v = np.array([s["r"][r][ch][b] for s in stats.values() if r in s["r"] and b in s["r"][r][ch]])
                if len(v) >= 3:
                    lg = np.log2(v + .02)
                    spread[f"tex.{r}.{ch}.{b}.log2"] = float(np.percentile(np.abs(lg - np.median(lg)), 80))
        v = np.array([s["r"][r]["spec"] for s in stats.values() if r in s["r"]])
        if len(v) >= 3:
            spread[f"spec.{r}.log2"] = float(np.percentile(np.abs(np.log2(v) - np.median(np.log2(v))), 80))
        v = np.array([np.hypot(*s["r"][r]["lab"][1:]) / s["r"][r]["lab"][0] for s in stats.values() if r in s["r"]])
        if len(v) >= 3:
            spread[f"sat.{r}.log2"] = float(np.percentile(np.abs(np.log2(v) - np.median(np.log2(v))), 80))
        t = np.array([tone(s["r"])[r] for s in stats.values() if r in tone(s["r"])])
        if len(t) >= 3:
            for i, c in enumerate(("dL", "da", "db")):
                spread[f"tone.{r}.{c}"] = float(np.percentile(np.abs(t[:, i] - np.median(t[:, i])), 80))
    for key in ("step", "width", "slope"):
        v = np.array([s["edge"][key] for s in stats.values() if s["edge"] and s["edge"][key]])
        if len(v) >= 3:
            spread[f"beard.edge.{key}"] = [float(np.percentile(v, q)) for q in (20, 50, 80)]
    for grp, src in (("perc", ref["perc"]), ("hist", ref["hist"])):
        ks = {k for d in src.values() for k in d}
        for k in ks:
            v = [d[k] for d in src.values() if k in d]
            spread[f"{grp}.{k}"] = [float(np.percentile(v, q)) for q in (20, 50, 80)] + [len(v)]
    photo = {"coh": {r: [s["r"][r]["coh"] for s in stats.values() if r in s["r"] and s["r"][r].get("coh")] for r in BEARD}}
    for r in (*SKIN, *BEARD, "oval"):
        photo[r] = {"lab": np.round(np.median([s["r"][r]["lab"] for s in stats.values() if r in s["r"]], 0), 1).tolist(),
                    **{ch: {b: med([s["r"][r][ch].get(b) for s in stats.values() if r in s["r"] and ch in s["r"][r]]) for b in BANDS} for ch in "La"}}
    json.dump({"metrics": {f"real.{k}": round(v, 4) for k, v in out.items() if v is not None}, "spread": spread, "photo": photo,
               "photoRes": {n[:4]: [round(s["native"], 3), round(s["mmPx"], 3), round(s["yaw"], 1)] for n, s in stats.items()}, "perPhoto": per},
              open(sys.argv[2], "w"), indent=1)


if __name__ == "__main__":
    main()
