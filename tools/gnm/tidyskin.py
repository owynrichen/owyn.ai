"""The skin of head-owyn-g2: head-owyn-g1-full's with lids and lips put right (owyn-9ah.187; docs/art/pipeline.md, head-owyn-g2). Mac, numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/gnm/tidyskin.py <share root> [measure]
  ... tidyskin.py --self-test

After tidy.py and a first build of head-owyn-g2 (its raw GLB says where the lids' edges are, open and shut). Writes skin-lines.png and normal.png to
source/head-owyn-g2. `measure`: only how far the dark line of the lashes runs from the lid's edge, per side.
- lids   the painted lash line wandered from 0 to 4.7 mm off the edge (his lids were painted on from photos at other openings): every dark band on
         the lids goes, and one line is drawn along the edge itself, which the blink carries with it. His fine detail stays
- shade  light painted into the forehead, nose and cheeks: a smooth light model is fitted to what the front view shows of them (as the suite's
         skin.bakedShade does) and most of it is taken out
- lips   the folds beside the corners a little stronger; the grain under 0.7 mm was stronger than in his photos and the folds weaker: the grain runs along the folds now, the folds are stronger, the red is
         lighter and its border sharper
PRIVACY: reads and writes his skin. Share only, never view.
"""
import os, sys
import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE] + [os.path.join(HERE, d) for d in ('../realism', '../likeness', '../blender', '../mirror')]
import skin as S  # noqa: E402
import texture as tx  # noqa: E402
from depth_fit import load_glb  # noqa: E402

HEAD, FROM, EYES = 'head-owyn-g2', 'head-owyn-g1-full', 57.601
P = {'LINE': (.5, .2), 'LINE_TO': (.5, .3), 'SOFT': .16, 'FOLD': .09, 'FOLD_AT': 4.2, 'UP': (5., 7.5), 'LOW': (2.2, 4.5), 'FINE': .8,
     'LIP_FINE': .75, 'LIP_MID': 1.35, 'LIP_LIGHT': .16, 'BORDER': .6, 'LIP_NORMAL': .6, 'LID_NORMAL': .45, 'SHADE': .75, 'CORNER': 1.3}
PX = .05


def ramp(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def front(V, F, A, c):
    """attributes per pixel (PX mm) of what is seen straight from ahead round c, and its triangle (-1: nothing)"""
    w, h = int(44 / PX), int(30 / PX)
    q = np.c_[(V[:, 0] - c[0]) / PX + w / 2, (c[1] + 16 - V[:, 1]) / PX]
    Z, out, T = np.full((h, w), -1e9), np.zeros((h, w, A.shape[1])), np.full((h, w), -1)
    for i, t in enumerate(F):
        p = q[t]
        a, b = np.maximum(np.ceil(p.min(0)).astype(int), 0), np.minimum(np.floor(p.max(0)).astype(int), [w - 1, h - 1])
        M = np.array([p[1] - p[0], p[2] - p[0]]).T
        if (b < a).any() or abs(np.linalg.det(M)) < 1e-9:
            continue
        x, y = np.meshgrid(np.arange(a[0], b[0] + 1), np.arange(a[1], b[1] + 1))
        k = np.einsum('ij,jkl->ikl', np.linalg.inv(M), np.stack([x - p[0, 0], y - p[0, 1]]))
        k = np.stack([1 - k[0] - k[1], k[0], k[1]], -1)
        z = k @ V[t, 2]
        ok = (k >= -1e-6).all(-1) & (z > Z[y, x])
        Z[y[ok], x[ok]], out[y[ok], x[ok]], T[y[ok], x[ok]] = z[ok], k[ok] @ A[t], i
    return out, T


def edges(g, uv, F, side, shut, lum=None):
    """the lids' edges as the camera sees them with the eye `shut` that far: per column, x and uv of the upper one, of the lower one; with lum
    (an image of log brightness) also how far above its edge the upper lid is darkest"""
    c, K, n = g[f'eye-{side}']['P'].mean(0), g['head']['K']['eyeBlink' + ('Left' if side == 'L' else 'Right')], len(g['head']['P'])
    V = g['head']['P'] + shut * K
    f = F[((np.linalg.norm(V - c, axis=1) < 32) & (V[:, 2] > c[2] - 3))[F].all(1)]
    E = g[f'eye-{side}']
    o, T = front(np.r_[V, E['P']], np.r_[f, E['F'] + n], np.c_[np.r_[uv, np.zeros((len(E['P']), 2))], np.r_[K[:, 1] < -.15, np.zeros(len(E['P']))], np.r_[V, E['P']]], c)
    lid, up, low, off = (T >= 0) & (T < len(f)), [], [], []
    for x in range(0, o.shape[1], 2):
        u = np.flatnonzero(lid[:, x] & (o[:, x, 2] > .5))
        if not len(u):
            continue
        y = u.max()
        l = np.flatnonzero(lid[y + 1:, x])
        if shut < .9 and (y + 3 >= len(o) or T[y + 2, x] < len(f)) or not len(l):
            continue
        up.append([o[y, x, 3] - c[0], *o[y, x, :2]])
        low.append([o[y + 1 + l[0], x, 3] - c[0], *o[y + 1 + l[0], x, :2]])
        if lum is not None:
            r = np.arange(y, max(y - 130, -1), -1)
            r = r[:np.argmin(np.r_[lid[r, x], False])]
            s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(o[r, x, 3:6], axis=0), axis=1))]
            v = cv2.remap(lum, (o[r, x, 0] * len(lum) - .5).astype(np.float32), (o[r, x, 1] * len(lum) - .5).astype(np.float32), cv2.INTER_LINEAR)[:, 0]
            off.append(s[int(np.argmin(v))])
    return np.array(up), np.array(low), np.array(off)


def curve(e):
    """an edge as an even line in uv, carried on a little past both corners"""
    x = np.linspace(e[:, 0].min(), e[:, 0].max(), 200)
    q = np.stack([np.polyval(np.polyfit(e[:, 0], e[:, i], 7), x) for i in (1, 2)], -1)
    a, b = q[0] - q[8], q[-1] - q[-9]
    t = np.linspace(.15, 2, 14)[:, None]
    return np.r_[q[0] + a * t[::-1], q, q[-1] + b * t]


def from_line(q, box, n):
    """per texel of box (x0, x1, y0, y1): signed distance to the line in texels (+ above it in the image), and where along it (0-1)"""
    from scipy.spatial import cKDTree
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]
    s = np.linspace(0, d[-1], 1500)
    p = np.stack([np.interp(s, d, q[:, i]) for i in (0, 1)], -1) * n - .5
    x, y = np.meshgrid(np.arange(box[0], box[1]), np.arange(box[2], box[3]))
    r, k = cKDTree(p).query(np.c_[x.ravel(), y.ravel()])
    t = np.gradient(p, axis=0)[k]
    v = np.c_[x.ravel(), y.ravel()] - p[k]
    return (r * np.sign(t[:, 1] * v[:, 0] - t[:, 0] * v[:, 1]) * np.sign(np.median(np.gradient(p[:, 0])))).reshape(x.shape), (k / 1499).reshape(x.shape)


def lids(x, normal, g, uv, F, mm, hit):
    """x: log linear rgb. Redraws both lids of both eyes in place"""
    n = len(x)
    blur = lambda a, m, s: (lambda d: cv2.GaussianBlur(a * (m[..., None] if a.ndim == 3 else m), (0, 0), s / mm) / (d[..., None] if a.ndim == 3 else d))(np.maximum(cv2.GaussianBlur(m, (0, 0), s / mm), 1e-3))
    for side in 'LR':
        open_, half = edges(g, uv, F, side, .12), edges(g, uv, F, side, .5)
        # the edge is round: what is lowest changes as the lid turns. The line covers from there to there
        up, low = curve(half[0]), curve(open_[1])
        px = np.r_[up, low] * n
        pad = int(11 / mm)
        box = (*(np.array([px[:, 0].min() - pad, px[:, 0].max() + pad]).astype(int)), *(np.array([px[:, 1].min() - pad, px[:, 1].max() + pad]).astype(int)))
        at = np.s_[box[2]:box[3], box[0]:box[1]]
        im, m = x[at].copy(), hit[at].astype(np.float32)
        y = im @ tx.LUM.astype(np.float32)
        c = im - y[..., None]
        dU, sU = from_line(up, box, n)
        dL, sL = from_line(low, box, n)
        dU, dL = dU * mm, -dL * mm
        lower = (np.abs(dL) < np.abs(dU)) & (dU < 0)
        for upper, d, s, (line, to), (a, b) in ((True, dU, sU, (P['LINE'][0], P['LINE_TO'][0]), P['UP']), (False, dL, sL, (P['LINE'][1], P['LINE_TO'][1]), P['LOW'])):
            mine = (m > 0) & (~lower if upper else lower)
            w = mine * ramp(b, a, d) * ramp(-4., -2.8, d) * keep(s, side)
            w = (cv2.GaussianBlur(w.astype(np.float32), (0, 0), .25 / mm) * mine).astype(np.float32)
            clean = (mine & (d > 1) & (d < b + 2.5)).astype(np.float32)
            tone = float(np.quantile(y[clean > 0], .6))
            clean *= y > tone - .3                                # what is painted dark there says nothing about his skin
            base = .5 * tone + .5 * blur(y, clean, 3.5)
            fine = np.clip(y - blur(y, m, .8), -.16, .16) * P['FINE'] * (.35 + .65 * ramp(.3, 1.6, d))
            new = base + fine - line / (1 + np.exp((d - to) / P['SOFT'])) * ramp(0, .12, s) * ramp(1, .93, s)
            if upper:
                new -= P['FOLD'] * np.exp(-((d - P['FOLD_AT']) / .8) ** 2)
            hue = .35 * np.median(c[clean > 0], 0) + .65 * blur(c, clean, 3.)
            im = im * (1 - w[..., None]) + (new[..., None] + hue) * w[..., None]
            y = im @ tx.LUM.astype(np.float32)
            c = im - y[..., None]
            z = len(normal) / n
            q = cv2.resize(w, None, fx=z, fy=z, interpolation=cv2.INTER_LINEAR)[..., None] * (1 - P['LID_NORMAL'])
            at2 = np.s_[int(box[2] * z):int(box[2] * z) + q.shape[0], int(box[0] * z):int(box[0] * z) + q.shape[1]]
            normal[at2] = normal[at2] * (1 - q) + np.array([127.5, 127.5, 255.]) * q
        x[at] = im


def keep(s, side):
    """1 along the lid, 0 at its ends; the inner corner (his own folds, from photos) is left alone for longer. s runs to his left"""
    t = s if side == 'L' else 1 - s
    return ramp(.12, .27, t) * ramp(1, .9, t)


def unshade(x, pos, hit, uv, F, P0, mm):
    """x: log linear rgb. Takes P['SHADE'] of the light painted into the bare face out"""
    n = len(x)
    N = np.zeros_like(P0)
    c = np.cross(P0[F[:, 1]] - P0[F[:, 0]], P0[F[:, 2]] - P0[F[:, 0]])
    _, one = np.unique(P0.round(3), axis=0, return_inverse=True)   # seams: one normal per place
    A = np.zeros((one.max() + 1, 3))
    for i in range(3):
        np.add.at(A, one.ravel()[F[:, i]], c)
    N = (A / np.maximum(np.linalg.norm(A, axis=1), 1e-9)[:, None])[one.ravel()]
    nrm, _ = tx.raster(uv, F, N.astype(np.float32), n)
    X, Y, Z = np.moveaxis(pos, -1, 0)
    nx, ny, nz = np.moveaxis(nrm, -1, 0)
    y = x @ tx.LUM.astype(np.float32)
    bare = hit & (nz > .35) & (Z > -45) & (Y > -46) & ((X / 76) ** 2 + ((Y + 12) / 88) ** 2 < 1) & ~((Y > 8) & (Y < 32) & (np.abs(X) < 62))
    for s in (-1, 1):
        bare &= np.hypot(X - s * 30, Y * 1.2) > 19
    B = np.stack([np.ones_like(nx), nx, ny, nz, nx * ny, ny * nz, nx * nz, nx * nx - ny * ny, 3 * nz * nz - 1], -1)
    k = np.sqrt(np.clip(nz[bare], .05, 1))                          # as much as the camera sees of each texel
    fit = lambda v: B @ np.linalg.lstsq(B[bare] * k[:, None], v[bare] * k, rcond=None)[0]
    f = fit(y)
    lo, hi = np.percentile(f[bare], [3, 97])
    ratio = lambda f: np.exp(np.subtract(*np.percentile(f[bare], [95, 5])))
    w = hit * ramp(.1, .4, nz) * ramp(-62, -46, Y) * ramp(80, 62, Y) * ramp(-60, -40, Z)
    for s in (-1, 1):                                               # the hollows round the eyes are his
        w = w * ramp(13, 24, np.hypot(X - s * 29, Y * 1.1))
    blur = lambda a: cv2.GaussianBlur(a.astype(np.float32), (0, 0), 5 / mm)
    d = P['SHADE'] * blur((np.clip(f, lo, hi) - np.median(f[bare])) * hit) / np.maximum(blur(hit), 1e-3) * w
    print(f'light in the skin: {ratio(f):.3f} -> {ratio(fit(y - d)):.3f}')
    x -= d[..., None].astype(np.float32)


def lips(x, normal, mm, pos):
    """the folds of the lips run down them, so that is the way their grain is evened out"""
    n = len(x)
    m = (tx.lip_mask(n, mm) * ramp(24, 16, np.abs(pos[..., 0]))).astype(np.float32)          # the corners have his own folds
    g = lambda a, sx, sy: cv2.GaussianBlur(a, (0, 0), sigmaX=max(sx / mm, .3), sigmaY=max(sy / mm, .3))
    y = x @ tx.LUM.astype(np.float32)
    c = x - y[..., None]
    low, mid, fine = g(y, 1.4, 1.4), g(y, .35, .35), y
    grain = g(fine - mid, .05, .9) * 1.6
    new = low + P['LIP_MID'] * (.5 * (mid - low) + .5 * g(mid - low, .1, .9) * 1.3) + P['LIP_FINE'] * grain + P['LIP_LIGHT']
    ring = np.clip(4 * m * (1 - m), 0, 1)
    # narrowing the mouth made the folds beside it look softer: their own detail, a little stronger
    line = tx.lip_mask(n, mm) > .5
    half = float(np.abs(pos[..., 0][line]).max())
    at = np.median(pos[line & (np.abs(pos[..., 0]) > half - 2)][:, 1])
    corner = np.exp(-(((np.abs(pos[..., 0]) - half) / 7) ** 2 + ((pos[..., 1] - at) / 8) ** 2) ** 2) * (pos[..., 2] > -30) * (np.abs(pos).sum(-1) > 0)
    dy = m * (new - y) + ring * P['BORDER'] * (g(y, .25, .25) - g(y, 1.1, 1.1)) * (1 - m)
    dc = m[..., None] * (g(c, .6, .6) - c) + (ring * P['BORDER'])[..., None] * (g(c, .25, .25) - g(c, 1.1, 1.1))
    dy += (P['CORNER'] - 1) * corner.astype(np.float32) * (g(y, .2, .2) - g(y, 2.8, 2.8))
    x += dy[..., None] + dc
    k = len(normal)
    q = cv2.resize(m, (k, k), interpolation=cv2.INTER_LINEAR)[..., None]
    v = normal - [127.5, 127.5, 255.]
    s = mm * n / k
    v = cv2.GaussianBlur(v, (0, 0), sigmaX=.06 / s, sigmaY=.7 / s) * P['LIP_NORMAL'] + .15 * v
    normal += q * (v + [127.5, 127.5, 255.] - normal)
    return m


def main(share, only=''):
    g = load_glb(f'{share}/export/models/{HEAD}.raw.glb')
    for q in g.values():
        q['P'], q['K'] = q['P'] * EYES / 60, {k: v * EYES / 60 for k, v in q['K'].items()}
    P0, uv, F, _, _ = S.load(share, HEAD)
    src = f'{share}/source/{FROM}'
    im = np.asarray(Image.open(f'{src}/skin-lines.png').convert('RGB'))
    normal = np.asarray(Image.open(f'{src}/normal.png').convert('RGB')).astype(np.float32)
    n = len(im)
    log = lambda a: np.log(np.maximum(tx.to_lin(a.astype(np.float32) / 255), 1e-4)).astype(np.float32)

    def say(what, a):
        lum = log(a) @ tx.LUM.astype(np.float32)
        for side in 'LR':
            print(f'{what}, eye-{side}: darkest above the lid\'s edge, mm, median (10 / 90 %): ' + '; '.join(
                f'{s:.0%} shut {np.median(o):.2f} ({np.quantile(o, .1):.2f} / {np.quantile(o, .9):.2f})' for s in (.12, .5, 1.) for o in [edges(g, uv, F, side, s, lum)[2]]))
    say('before', im)
    if only == 'measure':
        return
    pos, hit = tx.raster(uv, F, P0.astype(np.float32), n)
    step = np.linalg.norm(np.diff(pos, axis=1), axis=-1)
    mm = float(np.median(step[hit[:, 1:] & (pos[:, 1:, 2] > 8) & (np.abs(pos[:, 1:, 0]) < 45) & (step < .5)]))
    x = log(im)
    unshade(x, pos, hit, uv, F, P0, mm)
    lids(x, normal, g, uv, F, mm, hit)
    lips(x, normal, mm, pos)
    new = np.round(tx.to_srgb(np.exp(x)) * 255).clip(0, 255).astype(np.uint8)
    new = np.where((np.abs(x - log(im)).max(-1) < 1e-4)[..., None], im, new)
    say('after', new)
    out = f'{share}/source/{HEAD}'
    Image.fromarray(new).save(f'{out}/skin-lines.png')
    Image.fromarray(normal.round().clip(0, 255).astype(np.uint8)).save(f'{out}/normal.png')
    print(f'{mm:.3f} mm per texel; {100 * (new != im).any(-1).mean():.1f} % of the image changed')


def self_test():
    q = np.stack([np.linspace(.2, .8, 50), np.full(50, .5)], -1)
    d, s = from_line(q, (30, 70, 40, 60), 100)
    assert abs(d[0, 20] - 9.5) < .1 and abs(d[19, 20] + 9.5) < .1 and .1 < s[10, 2] < s[10, 30] < .9, (d[0, 20], d[19, 20])
    e = np.stack([np.linspace(-10, 10, 80), np.linspace(.3, .4, 80), .5 - np.linspace(-.1, .1, 80) ** 2], -1)
    c = curve(e)
    assert np.abs(c[14:-14, 1] - (.5 - (np.linspace(-.1, .1, 200)) ** 2)).max() < 1e-3 and c[0, 0] < .3 < .4 < c[-1, 0]
    V = np.array([[-5, -5, 0], [5, -5, 0], [0, 5, 0], [-5, -5, 1], [5, -5, 1], [0, 5, 1.]])
    o, T = front(V, np.array([[0, 1, 2], [3, 4, 5]]), np.arange(6.)[:, None], np.zeros(3))
    assert set(np.unique(T)) == {-1, 1}
    print('ok')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a == ['--self-test']:
        self_test()
    elif a and len(a) < 3:
        main(*a)
    else:
        sys.exit(__doc__)
