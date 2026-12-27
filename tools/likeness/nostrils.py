"""How much of the nostrils one sees, mm2 per side, from the front to full profile (owyn-9ah.119). Numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/likeness/nostrils.py <share root> <head id> [<head id> ...]
  ... nostrils.py --self-test

  hole    the picture's depth, against the same picture with its hollows filled (a 7 mm disc): what lies more than 1 mm behind.
          Works on heads and on scans alike; the scans' nostrils are smoothed over, so they only give a lower bound.
  inside  of that, what the head marks as inside (`_hollow` over a half): the part the page draws dark
  photos  skin round the nostrils darker than a third of the nose's own light, on the head's surface, as large as that photo saw it
"""
import json
import os
import sys

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, "../blender"), os.path.join(HERE, "../realism")]
import texture as tx  # noqa: E402

PX = .15                                      # mm per pixel
BOX = 24.                                     # half the picture, mm
AT = np.array([.9, -45., 25.])                # between the nostrils (face mm)
VIEWS = [(f"{y}", y, 0) for y in (0, 45, 90)] + [("0, from 20 below", 0, -20)]


def camera(yaw, pitch):
    """Rows: right, up, towards the camera. yaw > 0 sees his left side."""
    a, b = np.radians([yaw, pitch])
    f = np.array([np.sin(a) * np.cos(b), np.sin(b), np.cos(a) * np.cos(b)])
    r = np.array([np.cos(a), 0, -np.sin(a)])
    return np.stack([r, np.cross(f, r), f])


def picture(v, f, R, extra=None):
    """Depth (mm towards the camera) and `extra` at each pixel, orthographic."""
    p = (v - AT) @ R.T
    n = int(2 * BOX / PX)
    q = p[:, :2] * [1, -1] / PX + n / 2
    t = f[(np.abs(p[f][:, :, :2]) < BOX + 3).all((1, 2)) & (np.abs(p[f][:, :, 2]) < 60).all(1)]
    z, e = np.full(n * n, -99., np.float32), np.zeros(n * n, np.float32)
    long_ = np.linalg.norm(q[t] - q[np.roll(t, 1, 1)], axis=2).max(1)
    for m in np.unique(k := 2 ** np.ceil(np.log2(np.maximum(long_ * 1.5, 1))).astype(int)):      # points on each triangle, closer than a pixel
        i, j = (g.ravel() for g in np.mgrid[0:m + 1, 0:m + 1])
        w = np.stack([i, j, m - i - j], -1)[i + j <= m] / m
        for part in np.array_split(t[k == m], max(1, (k == m).sum() * len(w) // 4000000)):
            x, y = np.round(np.einsum("sc,tcd->tsd", w, q[part]).reshape(-1, 2)).astype(int).T
            d = np.einsum("sc,tc->ts", w, p[part][:, :, 2]).ravel()
            ok = np.flatnonzero((x >= 0) & (y >= 0) & (x < n) & (y < n))
            at = y[ok] * n + x[ok]
            o = np.lexsort((d[ok], at))
            last = o[np.append(np.diff(at[o]) > 0, True)] if len(o) else o
            new = last[d[ok][last] > z[at[last]]]
            z[at[new]] = d[ok][new]
            if extra is not None:
                e[at[new]] = np.einsum("sc,tc->ts", w, extra[part]).ravel()[ok][new]
    return z.reshape(n, n), e.reshape(n, n)


def visible(v, f, yaw, pitch, hollow=None):
    """{side: (hole, inside, height, width)} for his left (+) and right (-) nostril."""
    R = camera(yaw, pitch)
    z, e = picture(v, f, R, hollow)
    n = len(z)
    k = int(7 / PX) | 1
    disc = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    deep = (cv2.morphologyEx(z, cv2.MORPH_CLOSE, disc) - z > 1) & (z > -90)
    yy, xx = np.mgrid[0:n, 0:n]
    P = np.stack([(xx - n / 2) * PX, -(yy - n / 2) * PX, z], -1) @ R + AT
    out = {}
    for s in (1, -1):
        b = (P[..., 0] - AT[0]) * s
        near = (b > 2) & (b < 14) & (P[..., 1] > -52) & (P[..., 1] < -32) & (P[..., 2] > 14) & (P[..., 2] < 34)
        h = deep & near
        i = (e > .5) & near
        g = i if hollow is not None else h
        ys, xs = np.nonzero(g)
        size = (np.ptp(np.percentile(ys, [2, 98])) * PX, np.ptp(np.percentile(xs, [2, 98])) * PX) if len(ys) > 5 else (0, 0)
        out[s] = (h.sum() * PX ** 2, i.sum() * PX ** 2, *size)
    return out


def head(share, name):
    j, B = tx.split(open(f"{share}/export/models/{name}.raw.glb", "rb").read())
    m = next(m for m in j["meshes"] if m["name"].endswith("-head"))["primitives"][0]
    get = lambda k: tx.accessor(j, B, m["attributes"][k])
    e = np.array([next(n["translation"] for n in j["nodes"] if n.get("name", "").endswith(k)) for k in ("eye-L", "eye-R")])
    unit = np.linalg.norm(e[0] - e[1]) / 60
    return (get("POSITION") - e.mean(0)) / unit, tx.accessor(j, B, m["indices"]).reshape(-1, 3).astype(int), get("_HOLLOW").ravel() if "_HOLLOW" in m["attributes"] else None


def photos(share, run):
    """[name, yaw, pitch, {side: dark mm2}] from the photos on b13's surface."""
    import pocks
    S = np.load(f"{share}/source/head-owyn-b13/sources.npz")
    q, nz, hit = pocks.surface(share)
    pnp = json.load(open(f"{share}/review/likeness-tests/{run}/work/pnp.json"))
    e1, e2 = np.diff(q, axis=1, append=q[:, -1:]), np.diff(q, axis=0, append=q[-1:])
    area = np.cross(e1, e2)
    area = np.where((np.linalg.norm(area, axis=-1) < .1)[..., None], area, 0)      # not across the seams
    out = []
    for name, pose in pnp.items():
        k = name[:4]
        if f"photo.{k}" not in S:
            continue
        c = -np.array(pose["R"]).T @ np.array(pose["t"])
        y, cos = S[f"photo.{k}"].astype(np.float32) @ tx.LUM, S[f"cos.{k}"].astype(np.float32)
        to = c - np.array([0, .1, .1])
        to /= np.linalg.norm(to)
        nose = hit & (cos > .4) & (np.abs(q[..., 0]) < 14) & (q[..., 1] > -40) & (q[..., 1] < -20)
        ref = np.median(y[nose])
        got = {}
        for s in (1, -1):
            b = (q[..., 0] - AT[0]) * s
            near = hit & (cos > .02) & (b > 2) & (b < 14) & (q[..., 1] > -51) & (q[..., 1] < -36) & (q[..., 2] > 14) & (q[..., 2] < 33)
            got[s] = float(np.abs((area @ to))[near & (y < ref + np.log(1 / 3))].sum())
        out.append((k, np.degrees(np.arctan2(to[0], to[2])), np.degrees(np.arcsin(to[1])), got))
    return out


def main(share, names):
    H = {n: head(share, n) for n in names}
    s = np.load(f"{share}/source/head-owyn-b13/scans-placed.npz")
    H |= {"scan 1": (s["a"], s["af"], None), "scan 2": (s["b"], s["bf"], None)}
    print("| view | " + " | ".join(H) + " |\n" + "|---" * (len(H) + 1) + "|")
    row = lambda t, yaw, pitch, sides: print(f"| {t} | " + " | ".join(
        "; ".join(f"{r[k][0]:.0f} ({r[k][1]:.0f}, {r[k][2]:.1f} x {r[k][3]:.1f})" if h[2] is not None else f"{r[k][0]:.0f}" for k in sides)
        for h in H.values() for r in [visible(*h[:2], yaw, pitch, h[2])]) + " |", flush=True)
    print("hole mm2 (inside mm2, its height x width mm); left; right")
    for t, yaw, pitch in VIEWS:
        row(t, yaw, pitch, (1, -1) if yaw == 0 else (1,))
        if yaw:
            row(f"-{t}", -yaw, pitch, (-1,))
    run = sorted(d for d in os.listdir(f"{share}/review/likeness-tests") if d.startswith("full-") and d.endswith("-head-owyn-b13"))[-1]
    for k, yaw, pitch, got in photos(share, run):
        sides = (1, -1) if abs(yaw) < 20 else (int(np.sign(yaw)),)
        row(f"photo {k}, yaw {yaw:.0f} pitch {pitch:.0f}: dark {'; '.join(f'{got[x]:.0f}' for x in sides)}", yaw, pitch, sides)


def self_test():
    import trimesh
    m = trimesh.creation.box((60, 60, 40))
    m = m.subdivide().subdivide().subdivide().subdivide().subdivide()
    v = m.vertices + AT - [0, 0, 20]
    x, y, z = (v - AT).T
    for s in (1, -1):
        r = np.hypot(x - 8 * s, y)
        v[:, 2] -= np.where((z > -1) & (r < 3), 6, 0)
    a = visible(v, m.faces, 0, 0)
    assert 15 < a[1][0] < 45 and abs(a[1][0] - a[-1][0]) < 6, a
    print("ok", a)


if __name__ == "__main__":
    self_test() if sys.argv[1] == "--self-test" else main(sys.argv[1], sys.argv[2:])
