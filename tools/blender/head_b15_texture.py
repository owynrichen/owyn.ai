"""head-owyn-b15's skin and normal map: no pocks round the eyes that aren't his (owyn-9ah.119). Mac, numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/head_b15_texture.py <share root> [KEY=value ...]

Two causes, both found with tools/likeness/pocks.py on b14:
  image   round dark spots. Each is looked up in the eight photos at its place. In two or more: his, and as dark as those photos have it
          (b12 and b13 had sharpened them). In one or none: brought to the level of an ordinary pore.
  relief  b14 gave every short dark mark the depth of a crease. Now a groove has to be dark over 3 mm too, not just over 1.4 mm, and what
          still is a round pit is no deeper than the pores on his cheek. How dark a spot is says nothing about its depth.
The two photos of one session count once. Spots on a line stay as dark as the photos have them. Starts from b13's images, like b14. Writes both to source/head-owyn-b15/. Private: never view them.
"""
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "../realism"), os.path.join(HERE, "../likeness")]
SHARE, args = sys.argv[1], dict(a.split("=", 1) for a in sys.argv[2:])
sys.argv = sys.argv[:2]                                      # head_b14_texture.py reads it too
import head_b14_nose as nose  # noqa: E402
import head_b14_texture as b14  # noqa: E402
import head_b15_nose  # noqa: E402
import pocks  # noqa: E402
import texture as tx  # noqa: E402

nose.OPEN.update(head_b15_nose.OPEN)
P = {"PORE": .10,                                            # log light: how dark an ordinary pore is in his photos (their median)
     "LEAST": .11,                                           # spots less dark than this stay
     "LINE": .06,                                            # a spot is part of a line if the skin on both sides of it is this dark
     "LINES": 6.0, "LONG": .7, "LONGER": 1.5, "FLOOR": .05,  # as in b14, LINES more since the mean over 3 mm is less dark; LONGER: the second half length, mm
     "PIT": .06, "ON_LINE": .22}                             # mm: deepest a round pit may be; the same within a crease
assert set(args) <= set(P), set(args) - set(P)
P |= {k: float(v) for k, v in args.items()}
SRC, DIR = f"{SHARE}/source/head-owyn-b13", f"{SHARE}/source/head-owyn-b15"
MM = pocks.MM


def bump(shape, y, x, s, amount):
    """Adds a Gaussian that raises ring_dip at (y, x) by `amount`: yields the window and what to add."""
    r = int(np.ceil(3.2 * s / MM))
    a, b = max(y - r, 0), max(x - r, 0)
    win = np.s_[a:min(y + r + 1, shape[0]), b:min(x + r + 1, shape[1])]
    yy, xx = np.mgrid[win]
    g = np.exp(-((yy - y) ** 2 + (xx - x) ** 2) * MM ** 2 / (2 * (1.1 * s) ** 2)).astype(np.float32)
    return win, g * amount / response(s)


def response(s, memo={}):
    if s not in memo:
        n = int(np.ceil(4 * s / MM))
        yy, xx = np.mgrid[-n:n + 1, -n:n + 1] * MM
        memo[s] = -float(pocks.ring_dip(np.exp(-(yy ** 2 + xx ** 2) / (2 * (1.1 * s) ** 2)).astype(np.float32), s)[n, n])
    return memo[s]


def even(y):
    return np.clip(y - cv2.GaussianBlur(y, (0, 0), 1.3 / 2 / MM), -.6, .2)


def on_line(d, spots):
    """Is a spot part of a crease: is the skin dark on both sides of it, along some direction, from just past its edge on for 1.4 mm?"""
    best = np.full(len(spots), np.inf)
    for t in np.pi * np.arange(24) / 24:
        ends = []
        for way in (1, -1):
            r = way * (1.4 * spots[:, 2:3] + .2 + np.linspace(0, 1.4, 8)[None]) / MM
            at = np.stack([spots[:, 1:2] + r * np.cos(t), spots[:, :1] + r * np.sin(t)], -1).astype(np.float32)
            ends.append(cv2.remap(cv2.GaussianBlur(d, (0, 0), 1), at[..., 0], at[..., 1], cv2.INTER_LINEAR).mean(1))
        best = np.minimum(best, np.maximum(*ends))
    return best < -P["LINE"]


def main():
    os.makedirs(DIR, exist_ok=True)
    E = pocks.Eyes(SHARE)
    rgb = np.asarray(Image.open(f"{SRC}/skin-lines.png").convert("RGB"))
    x = np.log(np.maximum(tx.to_lin(rgb.astype(np.float32) / 255), 2e-3)).astype(np.float32)[E.box]
    x0, y0 = x.copy(), x @ tx.LUM

    # ---- the image
    along = b14.long_lines(even(y0), MM, P["LONGER"])
    done = {"his, as dark as in the photos": 0, "his, darker than in the photos": 0, "in one photo": 0, "in no photo": 0, "part of a line": 0}
    where_from, touched = {p: 0 for p in pocks.PHOTOS}, []
    for turn in range(4):
        y = x @ tx.LUM
        s = pocks.pits(y, E.where, P["LEAST"])
        i = tuple(s[:, :2].astype(int).T)
        see, real, dips, chance = E.votes(y0, s, np.maximum(np.array([pocks.ring_dip(y0, z)[int(a), int(b)] for a, b, z, _ in s]), P["LEAST"]))
        k = pocks.witnesses(real)
        lined = on_line(even(y0), s)
        n = 0
        for q, (a, b, z, d) in enumerate(s):
            a, b = int(a), int(b)
            line = lined[q]
            to = max(float(np.median(dips[q][real[q]])), P["PORE"]) if k[q] > 1 else P["PORE"]
            if line and k[q]:                                # his crease: at most as dark as in the photos that show it
                to = max(float(np.median(dips[q][real[q]])), P["PORE"])
            line = line and k[q] > 0
            if turn == 0:
                done["part of a line" if line else "in no photo" if k[q] == 0 else "in one photo" if k[q] == 1 else "his, darker than in the photos" if d > to * 1.1 else "his, as dark as in the photos"] += 1
                if k[q] == 1 and not line:
                    where_from[pocks.PHOTOS[int(real[q].argmax())]] += 1                 # 5707 also stands for 5707 with 8CC2
            if d <= to * 1.1:
                continue
            n += 1
            for c in range(3):
                dc = pocks.ring_dip(x[max(a - 40, 0):a + 41, max(b - 40, 0):b + 41, c], z)[min(a, 40), min(b, 40)]
                win, g = bump(y.shape, a, b, z, dc * (1 - to / d))
                x[win + (c,)] += g
            touched.append((a, b, z))
        print(f"image, pass {turn + 1}: {len(s)} spots over {P['LEAST']}, {n} changed (a photo shows one by chance {chance:.2f})")
        if turn == 0:
            print("  first pass:", done, "| the one photo:", where_from)
        if not n:
            break
    y = x @ tx.LUM

    # ---- the relief: lines, and pores from b13's normal map (faded out within 5 mm of the lids)
    d = even(y)
    lines = np.maximum(b14.long_lines(d, MM, P["LONG"]), b14.long_lines(d, MM, P["LONGER"]))
    grooves = E.lines * pocks.smooth(3, 5.5, E.brow)              # the brow's hairs are dark lines too, but nothing carved; nor those past its tail
    grooves *= 1 - pocks.smooth(43, 47, np.abs(E.q[..., 0])) * pocks.smooth(2, 5, E.q[..., 1])
    h = P["LINES"] * grooves * np.clip(lines + P["FLOOR"], -.35, 0)
    m = np.asarray(Image.open(f"{SRC}/normal.png").convert("RGB")).astype(np.float32) / 255 * 2 - 1
    K, N = len(m), len(rgb)
    H0 = cv2.resize(pocks.height(np.asarray(Image.open(f"{SRC}/normal.png").convert("RGB")), MM * N / K), (N, N), interpolation=cv2.INTER_CUBIC)[E.box]
    fill, filled = np.zeros_like(h), 0
    for turn in range(6):
        s = pocks.pits(H0 + h + fill, E.where, P["PIT"] * 1.1)
        cap = np.where(on_line(d, s), P["ON_LINE"], P["PIT"]) if len(s) else np.zeros(0)
        deep = s[:, 3] > cap * 1.1
        s, cap = s[deep], cap[deep]
        if turn == 0:
            print(f"relief: {len(s)} pits over {P['PIT']} mm once lines have to be long, deepest {s[:, 3].max() if len(s) else 0:.2f}")
        for (a, b, z, t), c in zip(s, cap):
            win, g = bump(h.shape, int(a), int(b), z, t - c)
            fill[win] += g
        filled += len(s)
        if not len(s):
            break
    print(f"  {filled} fills; left over the limit: {len(s)}")
    add = np.zeros((N, N), np.float32)
    add[E.box] = h + fill
    g = b14.slope(cv2.resize(add, (K, K), interpolation=cv2.INTER_AREA), MM * N / K)
    both = np.stack([-m[..., 0], m[..., 1]], -1) / m[..., 2:] + g
    nm = np.dstack([-both[..., 0], both[..., 1], np.ones((K, K))])
    nm /= np.linalg.norm(nm, axis=-1, keepdims=True)
    Image.fromarray(np.round((nm * .5 + .5) * 255).astype(np.uint8)).save(f"{DIR}/normal.png")

    # ---- the image, with the insides of the smaller nostrils dark
    out = rgb.copy()
    ch = np.abs(x - x0).max(-1, keepdims=True) > 1e-3
    out[E.box] = np.where(ch, np.clip(np.round(tx.to_srgb(np.exp(x)) * 255), 0, 255), rgb[E.box]).astype(np.uint8)
    j, B = tx.split(open(f"{SHARE}/export/models/head-owyn-b13.raw.glb", "rb").read())
    mesh = next(m_ for m_ in j["meshes"] if m_["name"].endswith("-head"))["primitives"][0]
    at = {n_: tx.accessor(j, B, i_) for n_, i_ in mesh["attributes"].items() if n_ in ("NORMAL", "TEXCOORD_0")}
    nrm, _ = tx.raster(at["TEXCOORD_0"], tx.accessor(j, B, mesh["indices"]).reshape(-1, 3).astype(int), at["NORMAL"], N)
    nrm /= np.maximum(np.linalg.norm(nrm, axis=-1, keepdims=True), 1e-6)
    q, _, hit = pocks.surface(SHARE)
    dark = nose.hollow(q.reshape(-1, 3), -nrm[..., 1].ravel()).reshape(N, N).astype(np.float32) * hit
    dim = tx.to_srgb(tx.to_lin(out / 255.) * b14.P["DARK"] ** (dark[..., None] * np.array([.8, 1.05, 1.1])))
    out = np.where(dark[..., None] > 0, np.clip(np.round(dim * 255), 0, 255), out).astype(np.uint8)
    Image.fromarray(out).save(f"{DIR}/skin-lines.png")

    # ---- are his lines still there? the 5 % clearest of b14's, in the image and in the relief
    old = 4.0 * E.lines * np.clip(b14.long_lines(even(y0), MM, P["LONG"]) + P["FLOOR"], -.35, 0)
    for a in ("lower lid", "under the eye", "crow's feet"):
        k = E.where & (E.area == a) & (grooves > .3) & (along < -P["LINE"])         # lines, not spots
        top = k & (along < np.percentile(along[k], 25))
        l15 = b14.long_lines(even(y), MM, P["LONGER"])
        print(f"{a}: clearest lines, dark over 3 mm b14 {-along[top].mean():.3f}, b15 {-l15[top].mean():.3f}; depth mm b14 {-old[top].mean():.3f}, b15 {-(h + fill)[top].mean():.3f}")
    print(json.dumps({"params": P, "skin changed, cm2": round(float(ch.sum() * MM ** 2 / 100), 2), "of": round(float(E.where.sum() * MM ** 2 / 100), 1), "nostril texels": int((dark > 0).sum())}))


if __name__ == "__main__":
    main()
