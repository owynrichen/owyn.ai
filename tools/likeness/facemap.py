"""Owyn's photos on top of each other (owyn-9ah.94): landmark warp plus local matching, in one frame of MM mm per pixel, and
the regions around the eyes and mouth in it. Used by realism.py (detail.*) and tools/blender/head_b8_texture.py. Runs on this
machine only; the images it returns are Owyn's face, never write or view them."""
import cv2
import numpy as np
from realism import BROWS, EYE, LIPS_IN, LIPS_OUT, to_lin

LUM = np.array([.2126, .7152, .0722], np.float32)
SPAN = 165   # mm: the frame's width and height, centred between nose bridge and chin


def photo(path):
    from photo import open_rgb
    return np.asarray(open_rgb(path))


def photo_landmarks(pair, width):
    """Landmarks in the original's pixels and mm per original pixel, from realism-in.json's `pairs` entry."""
    k = pair["view"]["fullW"] / width
    return (np.asarray(pair["lm"])[:468, :2] + [pair["view"]["offX"], pair["view"]["offY"]]) / k, pair["mmPx"] * pair["k"] * k


def frame(lm, mm, MM):
    """The frame of one photo: its landmarks there, and the size in px."""
    n = int(SPAN / MM)
    return (lm - lm[[168, 199]].mean(0)) * mm / MM + n / 2, n


def warp(dst, src, n, smooth=2e-3):
    """Smooth map (n, n, 2) taking frame pixels to source pixels through the landmarks."""
    from scipy.interpolate import RBFInterpolator
    g = np.arange(0, n + 16, 16.0)
    yy, xx = np.meshgrid(g, g, indexing="ij")
    ok = np.isfinite(src).all(1)
    v = RBFInterpolator(dst[ok] / 100, src[ok] / 100, kernel="thin_plate_spline", smoothing=smooth)(np.c_[xx.ravel(), yy.ravel()] / 100) * 100
    y, x = np.mgrid[0:n, 0:n].astype(np.float32) / 16
    return cv2.remap(v.reshape(len(g), len(g), 2).astype(np.float32), x, y, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def pull(im, m, scale):
    """The source image in the frame; scale = source px per frame px."""
    a = np.asarray(im, np.float32)
    if scale > 1.1:
        a = cv2.GaussianBlur(a, (0, 0), .45 * scale)
    return cv2.remap(a, m[..., 0], m[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def log_lum(rgb):
    return np.log(np.maximum(to_lin(np.clip(rgb, 0, 255)) @ LUM, 2e-3)).astype(np.float32)


def shift(im, d):
    n, w = im.shape[:2]
    y, x = np.mgrid[0:n, 0:w].astype(np.float32)
    return cv2.remap(im, x + d[..., 0], y + d[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def match(ref, src, MM, reach=2.4, win=5.0, band=(.5, 3.0), smooth=3.0):
    """Displacement d (frame px, smooth) for which src(x + d) looks like ref(x): local correlation over +-reach mm."""
    ds = max(1, round(.3 / MM))
    m = MM * ds
    g = lambda x, s: cv2.GaussianBlur(x, (0, 0), s)
    small = lambda x: cv2.resize(g(x, band[0] / MM) - g(x, band[1] / MM), None, fx=1 / ds, fy=1 / ds, interpolation=cv2.INTER_AREA)
    box = lambda x: cv2.blur(x, (int(win / m) | 1,) * 2)
    a, b = small(ref), small(src)
    sa = box(a * a) - box(a) ** 2
    r = int(round(reach / m))
    n = 2 * r + 1
    ma, i, peak = box(a), np.zeros(a.shape, np.int32), np.full(a.shape, -np.inf, np.float32)
    for dy in range(n):
        for dx in range(n):
            t = cv2.warpAffine(b, np.float32([[1, 0, r - dx], [0, 1, r - dy]]), a.shape[::-1], borderMode=cv2.BORDER_REPLICATE)
            mb = box(t)
            c = ((box(a * t) - ma * mb) / np.sqrt(np.maximum(sa * (box(t * t) - mb ** 2), 1e-14)) - .02 * np.hypot(dx - r, dy - r) * m).astype(np.float32)
            better = c > peak
            i[better], peak[better] = dy * n + dx, c[better]
    w = np.clip(peak, .02, 1) ** 3
    q = lambda x: g(x * w, smooth / m) / g(w, smooth / m)
    d = np.stack([q((i % n - r).astype(np.float32)), q((i // n - r).astype(np.float32))], -1) * ds
    return cv2.resize(d, ref.shape[::-1], interpolation=cv2.INTER_CUBIC)


def align(ref, src, MM):
    """src moved onto ref: a coarse and a finer pass. Returns the total displacement."""
    d = match(ref, src, MM)
    e = match(ref, shift(src, d), MM, reach=.9, win=3.5, band=(.35, 2.0), smooth=2.0)
    return shift(d, e) + e


def outline(lm, ids, n, MM, hull=False):
    """Distance (mm, < 0 inside) to a landmark polygon."""
    p = np.round(lm[ids]).astype(np.int32)
    m = cv2.fillPoly(np.zeros((n, n), np.uint8), [cv2.convexHull(p) if hull else p], 1)
    return (cv2.distanceTransform(1 - m, cv2.DIST_L2, 5) - cv2.distanceTransform(m, cv2.DIST_L2, 5)) * MM


def regions(lm, n, MM):
    """Masks around the eyes and mouth. The band next to the lid edge (lashes) is left out."""
    yy, xx = np.mgrid[0:n, 0:n]
    dist = lambda *i: np.min([np.hypot(xx - lm[k][0], yy - lm[k][1]) for k in i], 0) * MM
    eye = np.minimum(*(outline(lm, EYE[s], n, MM) for s in "RL"))
    brow = np.minimum(*(outline(lm, b, n, MM, True) for b in BROWS))
    lip, inner = outline(lm, LIPS_OUT, n, MM), outline(lm, LIPS_IN, n, MM)
    line = np.where(xx < lm[168][0], np.interp(xx, lm[[33, 133], 0], lm[[33, 133], 1]), np.interp(xx, lm[[362, 263], 0], lm[[362, 263], 1]))
    over = ((xx > lm[33][0]) & (xx < lm[133][0])) | ((xx > lm[362][0]) & (xx < lm[263][0]))
    return {
        "lids": (eye > 1.5) & (eye < 7) & (brow > 2) & (yy < line) & over,
        "underEye": (eye > 2) & (eye < 13) & (yy > line) & over,
        "crowsFeet": (eye > 2.5) & (eye < 14) & ((xx < lm[33][0] - 1 / MM) | (xx > lm[263][0] + 1 / MM)) & (brow > 2),
        "canthus": (eye > 1) & (dist(133, 362) < 7) & (xx > lm[133][0]) & (xx < lm[362][0]),
        "lips": (lip < -1) & (inner > 1),
        "lipBorder": np.abs(lip) < 2,
        "corners": (dist(61, 291) < 7) & (lip > .5),
        "philtrum": (lip > 2) & (yy < lm[0][1]) & (yy > lm[2][1] + 3 / MM) & (np.abs(xx - lm[0][0]) * MM < 9),
        "chin": dist(199) < 8,
        "cheek": dist(50, 280) < 9,
    }


def patch_areas(lm, n, MM):
    """The areas of realism.py measure_patches in this frame."""
    yy = np.mgrid[0:n, 0:n][0]
    eye = np.minimum(*(outline(lm, EYE[s], n, MM) for s in "RL"))
    brow = np.minimum(*(outline(lm, b, n, MM, True) for b in BROWS))
    lip, inner = outline(lm, LIPS_OUT, n, MM), outline(lm, LIPS_IN, n, MM)
    return {"periocular": (eye > 1) & (eye < 11) & (brow > 2), "perioral": (lip > 3.5) & (lip < 10) & (yy > lm[2][1] + 4 / MM),
            "lips": (lip < -1.8) & (inner > 1.5)}


def mirror_ids(lm):
    """The landmark on the other side of the face, for each landmark."""
    from scipy.optimize import linear_sum_assignment
    c, ax = lm - lm[168], lm[263] - lm[33]
    ax = ax / np.linalg.norm(ax)
    u, v = c @ ax, c @ [-ax[1], ax[0]]
    return linear_sum_assignment(np.hypot(u[:, None] + u[None], v[:, None] - v[None]))[1]
