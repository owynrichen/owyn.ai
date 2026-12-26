"""head-owyn-b14's skin: the nostrils' insides dark, and the relief round the eyes from his lines alone (owyn-9ah.116).

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/head_b14_texture.py <share root> [KEY=value ...]

Up to b13 the client made that relief from the skin image (src/wrinkles.ts), where every dark spot was a groove: pores under the eyes
stood three times as deep as on the cheek, and from 5 mm off the lids the normal map had them a second time. Here a groove has to be
long: averaged along its best direction a line stays dark, a pore doesn't. They go into the normal map, and `eyeLines` in the head
mesh's glTF extras (tools/realism/texture.py) tells the client not to make its own. The skin image keeps every pore round the eyes.

Reads b13's skin-lines.png, normal.png and sources.npz, writes both images to source/head-owyn-b14/ and prints slopes per area.
Private: the images are Owyn's face, never view them.
"""
import json, os, sys
import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "../realism")]
import texture as tx  # noqa: E402
import head_b14_nose as nose  # noqa: E402

P = {"LINES": 4.0, "LONG": 0.7, "FLOOR": 0.05,               # depth of the lines, mm per unit of log brightness; half length they are averaged over, mm
     "DARK": 0.16}                                           # how much light is left at the end of a nostril
SHARE = sys.argv[1]
for a in sys.argv[2:]:
    k, v = a.split("=", 1)
    assert k in P, k
    P[k] = float(v)
SRC, DIR = f"{SHARE}/source/head-owyn-b13", f"{SHARE}/source/head-owyn-b14"


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return (t * t * (3 - 2 * t)).astype(np.float32)


def long_lines(d, mm, half, n=16):
    """d = log brightness against the skin around (< 0 = darker): how much darker it is along its best direction than on average over
    all directions. 0 for a round spot, most for a crease."""
    r = int(np.ceil(2.2 * half / mm))
    y, x = np.mgrid[-r:r + 1, -r:r + 1] * mm
    least, total = np.full_like(d, np.inf), np.zeros_like(d)
    for i in range(n):
        t = np.pi * i / n
        u, v = x * np.cos(t) + y * np.sin(t), y * np.cos(t) - x * np.sin(t)
        k = np.exp(-u ** 2 / (2 * half ** 2) - v ** 2 / (2 * (.5 * mm) ** 2))
        a = cv2.filter2D(d, cv2.CV_32F, (k / k.sum()).astype(np.float32))
        least, total = np.minimum(least, a), total + a
    return least - total / n


def slope(h, mm):
    return np.stack([np.gradient(h, axis=1), np.gradient(h, axis=0)], -1) / mm


def main():
    os.makedirs(DIR, exist_ok=True)
    S = np.load(f"{SRC}/sources.npz")
    j, B = tx.split(open(f"{SHARE}/export/models/head-owyn-b13.raw.glb", "rb").read())
    mesh = next(m for m in j["meshes"] if m["name"].endswith("-head"))["primitives"][0]
    at = {n: tx.accessor(j, B, i) for n, i in mesh["attributes"].items() if n in ("POSITION", "NORMAL", "TEXCOORD_0")}
    eyes = np.array([next(n["translation"] for n in j["nodes"] if n.get("name", "").endswith(e)) for e in ("eye-L", "eye-R")])
    rgb = np.asarray(Image.open(f"{SRC}/skin-lines.png").convert("RGB"))
    N = len(rgb)
    geo, hit = tx.raster(at["TEXCOORD_0"], tx.accessor(j, B, mesh["indices"]).reshape(-1, 3).astype(int), np.c_[at["POSITION"], at["NORMAL"]], N)
    q = (geo[..., :3] - eyes.mean(0)) / np.linalg.norm(eyes[0] - eyes[1]) * 60
    n = geo[..., 3:] / np.maximum(np.linalg.norm(geo[..., 3:], axis=-1, keepdims=True), 1e-6)
    step = np.linalg.norm(np.diff(q, axis=1, append=q[:, -1:]), axis=-1)
    X, Y, eye = np.abs(q[..., 0]), q[..., 1], S["b8.eye"]
    face = hit & (n[..., 2] > .3) & (np.hypot(X - 32, Y) < 40)
    mm = float(np.median(step[face]))

    # ---- relief round the eyes
    L = np.where(hit, tx.to_lin(rgb.astype(np.float32) / 255) @ tx.LUM, np.nan)
    L = np.nan_to_num(L, nan=float(np.nanmedian(L[face]))).astype(np.float32)
    y = np.log(np.maximum(L, .01))
    d = np.clip(y - cv2.GaussianBlur(y, (0, 0), 1.3 / 2 / mm), -.6, .2)
    old = np.clip(np.log(np.maximum(L, .01) / np.maximum(cv2.GaussianBlur(L, (0, 0), 1.3 / 2.5 / mm), .01)) + .05, -.4, 0)   # what src/wrinkles.ts makes
    where = (1 - smooth(.8, 1.15, np.hypot((X - 32) / 32, (Y + 1) / 17))) * (1 + 1.4 * smooth(41, 50, X)) * hit * smooth(.1, .3, n[..., 2])
    lines = np.clip(long_lines(d, mm, P["LONG"]) + P["FLOOR"], -.35, 0)
    h = P["LINES"] * where * lines
    m = np.asarray(Image.open(f"{SRC}/normal.png").convert("RGB")).astype(np.float32) / 255 * 2 - 1
    K = len(m)
    s = slope(cv2.resize(h, (K, K), interpolation=cv2.INTER_AREA), mm * N / K)
    pores = np.stack([-m[..., 0], m[..., 1]], -1) / m[..., 2:]
    both = pores + s
    nm = np.dstack([-both[..., 0], both[..., 1], np.ones((K, K))])
    nm /= np.linalg.norm(nm, axis=-1, keepdims=True)
    Image.fromarray(np.round((nm * .5 + .5) * 255).astype(np.uint8)).save(f"{DIR}/normal.png")

    # ---- the insides of the nostrils: light that has bounced on skin is red
    dark = nose.hollow(q.reshape(-1, 3), -n[..., 1].ravel()).reshape(N, N).astype(np.float32) * hit
    out = tx.to_srgb(tx.to_lin(rgb / 255.) * P["DARK"] ** (dark[..., None] * np.array([.8, 1.05, 1.1])))
    out = np.where(dark[..., None] > 0, np.clip(np.round(out * 255), 0, 255), rgb).astype(np.uint8)
    Image.fromarray(out).save(f"{DIR}/skin-lines.png")

    # ---- slopes: b13 = its normal map + the client's lines (at rest)
    up = lambda a: cv2.resize(a, (N, N), interpolation=cv2.INTER_LINEAR)
    was, now = up(pores) + slope(old * where * 1.51, mm), up(both)
    band = lambda a, lo, hi: cv2.GaussianBlur(a, (0, 0), lo / mm) - cv2.GaussianBlur(a, (0, 0), hi / mm)
    front = hit & (n[..., 2] > .4)
    A = {"lids and up to 5 mm under them": front & (eye > 1) & (eye < 5) & (X < 45), "under the eyes, 5-9 mm": front & (eye > 5) & (eye < 9) & (Y < 0) & (X < 44),
         "under the eyes, 9-15 mm": front & (eye > 9) & (eye < 15) & (Y < 0) & (X < 44), "crow's feet": front & (X > 45) & (eye > 3) & (eye < 14) & (Y > -14),
         "cheek": front & (np.hypot(X - 34, Y + 36) < 9)}
    rms = lambda a, k: float(np.sqrt((a[k] ** 2).sum(-1).mean()))
    lum = np.stack([y, y], -1)
    print("| rms slope | pores (0.2-1 mm): b13 | b14 | lines (1-3 mm): b13 | b14 | log brightness 0.2-1 mm (unchanged) |\n|---|---|---|---|---|---|")
    fine, wide = [band(v, .07, .33) for v in (was, now)], [band(v, .33, 1) for v in (was, now)]
    for a, k in A.items():
        print(f"| {a} | {rms(fine[0], k):.3f} | {rms(fine[1], k):.3f} | {rms(wide[0], k):.3f} | {rms(wide[1], k):.3f} | {rms(band(lum, .07, .33), k) / 2 ** .5:.3f} |")
    # the deepest lines: are they still there?
    for a in ("lids and up to 5 mm under them", "under the eyes, 5-9 mm", "crow's feet"):
        k = A[a] & (where > .3)
        top = k & (lines < np.percentile(lines[k], 5))
        print(a, "| groove depth at the 5 %% clearest lines, mm: b13 %.3f, b14 %.3f; share of the skin in a groove: %.2f, %.2f" % (
            -(old * where * 1.51)[top].mean(), -h[top].mean(), ((old * where)[k] < -.02).mean(), (h[k] < -.02).mean()))
    print(json.dumps({"params": P, "mm per texel": round(mm, 3), "nostril texels": int((dark > 0).sum())}))


def self_test():
    d = np.zeros((200, 200), np.float32)
    yy, xx = np.mgrid[:200, :200] * .12
    d -= .3 * np.exp(-((yy - 6) ** 2) / (2 * .15 ** 2))                              # a crease
    d -= .3 * np.exp(-((yy - 16) ** 2 + (xx - 12) ** 2) / (2 * .2 ** 2))             # a pore
    o = long_lines(d, .12, .5)
    crease, pore = o[int(6 / .12), 100], o[int(16 / .12) - 4:int(16 / .12) + 5, 95:106].min()
    assert crease < -.12 and pore > -.35 * -crease, (crease, pore)
    print("ok", round(float(crease), 3), round(float(pore), 3))


if __name__ == "__main__":
    self_test() if SHARE == "--self-test" else main()
