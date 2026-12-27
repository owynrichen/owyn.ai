"""Pits round the eyes that aren't his (owyn-9ah.119): round dark spots of 0.5-3 mm in a head's skin image and pits in its normal map,
each looked up in all eight photos at the same place on the head. A pore, mole or scar is there in most photos that see it; dirt from
one photo (an eyelash, a shadow, shine beside a dark speck, a wrong match) isn't. Numbers only, nothing written.

  ~/.cache/owyn-ai/realism-py/bin/python tools/likeness/pocks.py <share root> <head id> [<head id> ...]
  ... pocks.py --self-test

Reads source/<head>/skin-lines.png and normal.png, and source/head-owyn-b13/sources.npz (the photos on the head's surface). Private:
never view any of them.
"""
import os
import sys

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../realism"))
import texture as tx  # noqa: E402

PHOTOS = ("5707", "8CC2", "5C52", "A89B", "4632", "BCB6", "E5AF", "F66C")
SAME_DAY = (0, 1)                   # 5707 and 8CC2 are one session (head_b8_texture.py): together one witness
SIZES = (.25, .35, .5, .7, 1.0)    # sigma of a pit, mm; about 2.4 times that is its width
MATCH, LIKE = 0.5, 0.5             # a photo shows a spot if it has at least this much of its dip, in a pattern this much like it,
REACH = 0.6                        # within this many mm: how well the photos sit on each other
MM = 0.118                         # mm per texel round the eyes at 2048


def height(nm, mm):
    """Depth in mm from a tangent-space normal map (Poisson, reflecting edges)."""
    from scipy.fft import dctn, idctn
    m = nm.astype(np.float32) / 255 * 2 - 1
    gx, gy = -m[..., 0] / np.maximum(m[..., 2], .05) * mm, m[..., 1] / np.maximum(m[..., 2], .05) * mm
    div = np.diff(gx, axis=1, prepend=0) + np.diff(gy, axis=0, prepend=0)
    a, b = (2 - 2 * np.cos(np.pi * np.arange(k) / k) for k in div.shape)
    den = a[:, None] + b[None]
    den[0, 0] = 1
    h = -dctn(div, type=2, norm="ortho") / den
    h[0, 0] = 0
    return idctn(h, type=2, norm="ortho").astype(np.float32)


def ring_dip(f, s, mm=MM):
    """How far each point lies under the skin round it: mean of a disc against the ring at 2.5-3.5 s."""
    r = int(np.ceil(3.5 * s / mm))
    y, x = np.mgrid[-r:r + 1, -r:r + 1] * mm
    d = np.hypot(x, y)
    ring, disc = ((d >= 2.5 * s) & (d <= 3.5 * s)).astype(np.float32), (d <= max(.7 * s, .6 * mm)).astype(np.float32)
    return cv2.filter2D(f, cv2.CV_32F, ring / ring.sum()) - cv2.filter2D(f, cv2.CV_32F, disc / disc.sum())


def pits(f, where, least, mm=MM):
    """[row, col, sigma, dip] of the pits in f deeper than `least`: dark against the skin on every side, strongest of the sizes."""
    all_ = []
    for s in SIZES:
        g = cv2.GaussianBlur(f, (0, 0), s / mm)
        xx, yy, xy = cv2.Sobel(g, cv2.CV_32F, 2, 0), cv2.Sobel(g, cv2.CV_32F, 0, 2), cv2.Sobel(g, cv2.CV_32F, 1, 1)
        t, r = (xx + yy) / 2, np.hypot((xx - yy) / 2, xy)
        round_ = (t - r > .35 * (t + r)) & (t > 0)                                # a crease curves one way only
        d = ring_dip(f, s, mm)
        k = int(s / mm) * 2 + 1
        top = d >= cv2.dilate(d, np.ones((k, k)))
        ys, xs = np.nonzero(round_ & top & (d > least) & where)
        all_ += [(d[y, x], y, x, s) for y, x in zip(ys, xs)]
    out = []
    for d, y, x, s in sorted(all_, reverse=True):
        if all(np.hypot(y - b[0], x - b[1]) * mm > 1.2 * max(s, b[2]) for b in out):
            out.append((y, x, s, d))
    return np.array(out).reshape(-1, 4)


def shown(p, y, spots, mm=MM):
    """Per spot: this photo's dip there (log light) and how well its pattern matches the skin image's (correlation, 1.2 mm round it),
    at the place within REACH where they match best."""
    r, m = int(round(1.2 / mm)), int(round(REACH / mm))
    dips = {s: ring_dip(p, s, mm) for s in set(spots[:, 2])}
    out = np.zeros((len(spots), 2), np.float32)
    for i, (a, b, s, _) in enumerate(spots):
        a, b = int(a), int(b)
        if min(a, b) < r + m or a + r + m >= p.shape[0] or b + r + m >= p.shape[1]:
            continue
        c = cv2.matchTemplate(p[a - r - m:a + r + m + 1, b - r - m:b + r + m + 1], y[a - r:a + r + 1, b - r:b + r + 1], cv2.TM_CCOEFF_NORMED)
        u, v = np.unravel_index(np.nan_to_num(c, nan=-1).argmax(), c.shape)
        out[i] = dips[s][a + u - m, b + v - m], c[u, v]
    return out


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return (t * t * (3 - 2 * t)).astype(np.float32)


def surface(share, head="head-owyn-b13", n=2048):
    """Face mm (x his left, y up, z forward, from between the eyes), the normal's z and coverage per texel."""
    j, B = tx.split(open(f"{share}/export/models/{head}.raw.glb", "rb").read())
    mesh = next(m for m in j["meshes"] if m["name"].endswith("-head"))["primitives"][0]
    at = {k: tx.accessor(j, B, i) for k, i in mesh["attributes"].items() if k in ("POSITION", "NORMAL", "TEXCOORD_0")}
    e = np.array([next(k["translation"] for k in j["nodes"] if k.get("name", "").endswith(x)) for x in ("eye-L", "eye-R")])
    geo, hit = tx.raster(at["TEXCOORD_0"], tx.accessor(j, B, mesh["indices"]).reshape(-1, 3).astype(int), np.c_[at["POSITION"], at["NORMAL"]], n)
    return (geo[..., :3] - e.mean(0)) / np.linalg.norm(e[0] - e[1]) * 60, geo[..., 5] / np.maximum(np.linalg.norm(geo[..., 3:], axis=-1), 1e-6), hit


class Eyes:
    """The skin round the eyes in the texture, and the photos there."""

    def __init__(self, share):
        S = np.load(f"{share}/source/head-owyn-b13/sources.npz")
        eye, brow = S["b8.eye"], S["b8.brow"]
        cos = {p: S[f"cos.{p}"].astype(np.float32) for p in PHOTOS}
        w = S["b8.cov"] & (eye > 1) & (eye < 18) & (brow > 2.5)
        w &= np.max(list(cos.values()), 0) > .3
        ys, xs = np.nonzero(w)
        self.box = np.s_[max(ys.min() - 60, 0):ys.max() + 60, max(xs.min() - 60, 0):xs.max() + 60]
        self.where, self.eye, self.brow = w[self.box], eye[self.box], brow[self.box]
        self.q, self.nz, self.hit = (a[self.box] for a in surface(share))
        X, Y = np.abs(self.q[..., 0]), self.q[..., 1]
        self.area = np.where(X > 45, "crow's feet", np.where(Y > 0, "upper lid", np.where(self.eye < 5, "lower lid", "under the eye")))
        self.lines = (1 - smooth(.8, 1.15, np.hypot((X - 32) / 32, (Y + 1) / 17))) * (1 + 1.4 * smooth(41, 50, X)) * self.hit * smooth(.1, .3, self.nz)
        self.cos = {p: c[self.box] for p, c in cos.items()}
        self.photo = {p: S[f"photo.{p}"][self.box].astype(np.float32) @ tx.LUM for p in PHOTOS}
        for p, y in self.photo.items():                                            # unseen skin: level, so it makes no pits
            y[self.cos[p] <= 0] = np.median(y[self.cos[p] > .3]) if (self.cos[p] > .3).any() else 0

    def skin(self, share, head):
        rgb = np.asarray(Image.open(f"{share}/source/{head}/skin-lines.png").convert("RGB")).astype(np.float32) / 255
        return np.log(np.maximum(tx.to_lin(rgb), 2e-3)).astype(np.float32)[self.box] @ tx.LUM

    def relief(self, share, head, client=False):
        """mm. client: with what the page adds from the skin image (src/wrinkles.ts, heads without `eyeLines`)"""
        nm = np.asarray(Image.open(f"{share}/source/{head}/normal.png").convert("RGB"))
        h = height(nm, MM * 2048 / len(nm))
        h = cv2.resize(h, (2048, 2048), interpolation=cv2.INTER_CUBIC)[self.box]
        if client:
            L = np.exp(self.skin(share, head))
            h = h + 1.51 * self.lines * np.clip(np.log(L / np.maximum(cv2.GaussianBlur(L, (0, 0), .52 / MM), .01)) + .05, -.4, 0)
        return h

    def seen(self, spots):
        i = tuple(spots[:, :2].astype(int).T)
        return np.stack([self.cos[p][i] > .35 for p in PHOTOS], -1)

    def votes(self, y, spots, dips):
        """(spots, photos): seen, shown, the photo's own dip; and how often a photo shows a spot by chance (looked up 3 mm beside it)."""
        see = self.seen(spots)
        got = np.stack([shown(self.photo[p], y, spots) for p in PHOTOS], 1)
        real = (got[..., 0] >= MATCH * dips[:, None]) & (got[..., 1] >= LIKE) & see
        chance, n = 0, 0
        for a in np.arange(8) * np.pi / 4:
            dy, dx = int(round(np.sin(a) * 3 / MM)), int(round(np.cos(a) * 3 / MM))
            g = np.stack([shown(np.roll(self.photo[p], (dy, dx), (0, 1)), y, spots) for p in PHOTOS], 1)
            chance, n = chance + ((g[..., 0] >= MATCH * dips[:, None]) & (g[..., 1] >= LIKE) & see).sum(), n + see.sum()
        return see, real, got[..., 0], chance / max(n, 1)


def witnesses(real):
    """Photos that show each spot, the two of one session counted once."""
    return real.sum(1) - (real[:, SAME_DAY[0]] & real[:, SAME_DAY[1]])


def main(share, heads):
    E = Eyes(share)
    area = E.where.sum() * MM ** 2 / 100
    # what his photos have: dips of the pits in each photo itself
    own = []
    for p in PHOTOS:
        s = pits(E.photo[p], E.where & (E.cos[p] > .5), .05)
        if len(s):
            own.append(s[:, 3])
            print(f"photo {p}: {len(s) / max((E.where & (E.cos[p] > .5)).sum() * MM ** 2 / 100, .1):.0f} dark spots per cm2, dip p50 {np.median(s[:, 3]):.2f}, p95 {np.percentile(s[:, 3], 95):.2f}, p99 {np.percentile(s[:, 3], 99):.2f}")
    for head in heads:
        y = E.skin(share, head)
        h = E.relief(share, head, client=int(head.split("-b")[-1]) < 14)
        print(f"\n{head}: {area:.1f} cm2 of skin round the eyes")
        for name, f, least in (("skin image (log light)", y, .1), ("relief as the page shows it (mm)", h, .06)):
            s = pits(f, E.where, least)
            i = tuple(s[:, :2].astype(int).T)
            dark = np.maximum(np.array([ring_dip(y, z)[int(a), int(b)] for a, b, z, _ in s]), .08)
            see, real, dips, chance = E.votes(y, s, dark)
            k = witnesses(real)
            print(f"  {name}: {len(s)} pits; dip p50 {np.median(s[:, 3]):.3f}, p95 {np.percentile(s[:, 3], 95):.3f}, max {s[:, 3].max():.3f}; a photo shows one by chance {chance:.2f}")
            for a in ("lower lid", "under the eye", "crow's feet", "upper lid"):
                m = E.area[i] == a
                if m.any():
                    print(f"    {a}: {m.sum()}, deepest {s[m, 3].max():.2f}; over 0.15: {(s[m, 3] > .15).sum()}, over 0.3: {(s[m, 3] > .3).sum()}; in no photo {(k[m] == 0).sum()}, one {(k[m] == 1).sum()}, two {(k[m] == 2).sum()}, more {(k[m] > 2).sum()}")
            print("    each photo shows:", {p: f"{real[:, j].sum()}/{see[:, j].sum()}" for j, p in enumerate(PHOTOS)}, "| only in:", {p: int((real[:, j] & (real.sum(1) == 1)).sum()) for j, p in enumerate(PHOTOS)})
            print("    the deepest: dip | width mm | mm off the lids | x y | dark in the image | in the photos that show it (median) | photos: show / see")
            for q in np.argsort(-s[:, 3])[:16]:
                a, b, z, d = s[q]
                P = E.q[int(a), int(b)]
                o = dips[q][real[q]]
                print(f"      {d:.3f} | {2.4 * z:.1f} | {E.eye[int(a), int(b)]:.1f} | {P[0]:.0f} {P[1]:.0f} | {dark[q]:.2f} | {np.median(o) if len(o) else 0:.2f} | {' '.join(p for j, p in enumerate(PHOTOS) if real[q, j])} / {' '.join(p for j, p in enumerate(PHOTOS) if see[q, j])}")


def self_test():
    n = 300
    yy, xx = np.mgrid[:n, :n] * MM
    f = np.zeros((n, n), np.float32)
    f -= .4 * np.exp(-((yy - 10) ** 2 + (xx - 10) ** 2) / (2 * .4 ** 2))          # a pit
    f -= .4 * np.exp(-((yy - 25) ** 2) / (2 * .2 ** 2))                           # a crease
    s = pits(f, np.ones((n, n), bool), .1)
    assert len(s) == 1 and np.hypot(s[0, 0] * MM - 10, s[0, 1] * MM - 10) < .3, s
    gy, gx = np.gradient(f, MM)
    m = np.stack([-gx, gy, np.ones_like(f)], -1)
    m = np.round((m / np.linalg.norm(m, axis=-1, keepdims=True) * .5 + .5) * 255)
    h = height(m, MM)
    a = ring_dip(h, .35)[int(10 / MM), int(10 / MM)] / ring_dip(f, .35)[int(10 / MM), int(10 / MM)]
    assert .8 < a < 1.2, a
    print("ok", round(float(a), 2))


if __name__ == "__main__":
    self_test() if sys.argv[1] == "--self-test" else main(sys.argv[1], sys.argv[2:])
