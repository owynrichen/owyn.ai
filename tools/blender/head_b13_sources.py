"""Everything known about the colour of Owyn's skin, on the head's own surface (owyn-9ah.112): step 1 of head-owyn-b13's skin.
Runs on the Mac, on numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/head_b13_sources.py <share root> [RUN=<likeness run of head-owyn-b12>]

Re-runs head_b8_texture.py with b12's settings (3 minutes; checks that it reproduces b12's skin), then puts eight photos and both
Scaniverse scans on the same surface and writes source/<OUT>/sources.npz for head_b13_texture.py. Privacy: that file and the
photos are Owyn's face. It stays on the share; never view it.

  photos   lossless copies (Head/png), Display P3 to sRGB. Placed by the camera the likeness suite solved for each on b12, then
           moved onto b12's render at that camera by landmarks and local matching. Seen = z-buffer from that camera.
  scans    placed by tools/likeness/scans.py (the second registered to the first, size included); colour from the scan's
           surface under each point, facing the same way. About 0.4 mm per texel: used above 2.5 mm only.
"""
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
P = {"RUN": "full-202612252310-head-owyn-b12", "OUT": "head-owyn-b13", "SCAN_REACH": 6.0}
for a in sys.argv[2:]:
    k, v = a.split("=", 1)
    assert k in P, k
    P[k] = v
SHARE = sys.argv[1]
B12 = ["LIP_GAIN=1.5", "LIP_UP=0.2", "LIP_DOWN=0.5"]
sys.argv = [sys.argv[0], SHARE, f"OUT8={P['OUT']}", *B12]
g = {"__name__": "b8", "__file__": os.path.join(HERE, "head_b8_texture.py")}
exec(open(g["__file__"]).read(), g)
g5 = g["g"]
DIR = f"{SHARE}/source/{P['OUT']}"
made, want = (np.asarray(Image.open(f).convert("RGB")).astype(int) for f in (f"{DIR}/skin.png", f"{SHARE}/source/head-owyn-b12/skin.png"))
assert np.abs(made - want).max() <= 1, "head_b8_texture.py no longer reproduces the b12 skin"
sys.path.insert(0, os.path.join(HERE, "../likeness"))
import facemap as fm  # noqa: E402
import scans  # noqa: E402
from realism import read  # noqa: E402

V, VN, F, cov, tid, tbc, tri, pos, nrm, N = (g5[k] for k in "V VN F cov tid tbc tri pos nrm N".split())
tid, tbc = g["tid"], g["tbc"]   # b6 gave shared texels to the visible faces
XYZ, NRM = g["g6"]["field"](pos), g["g6"]["field"](nrm)
work = f"{SHARE}/review/likeness-tests/{P['RUN']}/work"
inp, pnp = json.load(open(f"{work}/realism-in.json")), json.load(open(f"{work}/pnp.json"))
out, report = {}, {}


def project(p, view, k, pose):
    """mm on the head -> pixels of the suite's crop at k times its size, and depth (mm)."""
    c = p / 1000 @ np.array(pose["R"]).T + np.array(pose["t"])
    f, z = view["fy"] * k, np.maximum(c[..., 2], 1e-3)
    return np.stack([f * c[..., 0] / z + view["fullW"] * k / 2 - view["offX"] * k, f * c[..., 1] / z + view["fullH"] * k / 2 - view["offY"] * k], -1).astype(np.float32), c[..., 2] * 1000


def zbuffer(q, z, t, n):
    """Nearest depth per pixel."""
    o = np.full((n, n), 1e9, np.float32)
    for Q, d in zip(q[t], z[t]):
        x0, y0 = np.maximum(np.ceil(Q.min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.floor(Q.max(0)).astype(int), n - 1)
        a, b, c = Q
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if x1 < x0 or y1 < y0 or abs(den) < 1e-9:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / den
        l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den
        ok = (l1 >= 0) & (l2 >= 0) & (l1 + l2 <= 1)
        d_ = l1 * d[0] + l2 * d[1] + (1 - l1 - l2) * d[2]
        o[ys[ok], xs[ok]] = np.minimum(o[ys[ok], xs[ok]], d_[ok])
    return o


for name, p in inp["pairs"].items():
    pose, view, n, mm = pnp[name], p["view"], p["size"], p["mmPx"]
    im = g["srgb_photo"](name)
    s = p["k"] * view["fullW"] / im.shape[1]   # crop px per photo px
    # b12's render at this camera -> the photo
    plm, rlm = (np.asarray(x)[:468, :2] * p["k"] for x in (p["lm"], inp["renderLm"][name]))
    m = fm.warp(rlm.astype(float), plm.astype(float), n)
    logp = np.log(np.maximum(fm.to_lin(np.clip(fm.pull(im, np.stack([(m[..., i] + view[o_] * p["k"]) / s for i, o_ in enumerate(("offX", "offY"))], -1), 1 / s), 0, 255)), 2e-3)) @ fm.LUM
    render = fm.log_lum(read(p["files"]["skin"]))
    d = fm.align(render, logp.astype(np.float32), mm)
    m = fm.shift(m.astype(np.float32), d)
    after, before = fm.shift(logp.astype(np.float32), d), logp
    q, z = project(XYZ, view, p["k"], pose)
    vq, vz = project(pos, view, p["k"], pose)
    zb = zbuffer(vq, vz, tri, n)
    look = lambda a, i=cv2.INTER_LINEAR: cv2.remap(np.asarray(a, np.float32), q[..., 0], q[..., 1], i, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    seen = cov & (z < look(cv2.dilate(zb, np.ones((3, 3)))) + 2.5) & (q > 4).all(-1) & (q < n - 5).all(-1)
    cam = -np.array(pose["R"]).T @ np.array(pose["t"]) * 1000
    to = cam - XYZ
    cos = (to * NRM).sum(-1) / np.maximum(np.linalg.norm(to, axis=-1) * np.linalg.norm(NRM, axis=-1), 1e-6)
    at = np.stack([(look(m[..., i]) + view[o_] * p["k"]) / s for i, o_ in enumerate(("offX", "offY"))], -1).astype(np.float32)
    a = np.asarray(im, np.float32)
    lin = fm.to_lin(np.clip(cv2.remap(a, at[..., 0], at[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE), 0, 255))
    out[f"photo.{name[:4]}"] = np.where(seen[..., None], np.log(np.maximum(lin, 2e-3)), 0).astype(np.float16)
    out[f"cos.{name[:4]}"] = np.where(seen, np.clip(cos, 0, 1), 0).astype(np.float16)
    M = np.isfinite(zb) & (zb < 1e8)
    hp = lambda x: cv2.GaussianBlur(x, (0, 0), 1.2 / mm) - cv2.GaussianBlur(x, (0, 0), 3 / mm)
    M = cv2.erode(M.astype(np.uint8), np.ones((9, 9), np.uint8), iterations=4) > 0
    report[name[:4]] = {"yaw": round(p["yaw"], 1), "mm_per_photo_px": round(mm * s, 3), "moved_mm_p50_p95": np.round(np.percentile(np.linalg.norm(d[M], axis=-1) * mm, [50, 95]), 2).tolist(),
                        "corr_1.2_3mm_before_after": [round(float(np.corrcoef(hp(x.astype(np.float32))[M], hp(render)[M])[0, 1]), 3) for x in (before, after)],
                        "clipped_share": round(float((a[at[seen][:, 1].astype(int).clip(0, a.shape[0] - 1), at[seen][:, 0].astype(int).clip(0, a.shape[1] - 1)].max(-1) > 250).mean()), 4)}
    print(name[:4], report[name[:4]], flush=True)

# ---------------------------------------------------------------- scans
h = scans.read_glb(f"{SHARE}/export/models/{scans.BASE}.raw.glb")
eyes = [h[k][0].mean(0) for k in ("eye-L", "eye-R")]
mid, unit = (eyes[0] + eyes[1]) / 2, np.linalg.norm(eyes[0] - eyes[1]) / 60
_, reg, (s1, s2, *_) = scans.place(SHARE, [])
report["scan registration"] = reg
Q = (V / 1000 - mid) / unit
for name, s in (("scan1", s1), ("scan2", s2)):
    import trimesh
    near = (np.abs(s.vertices[s.faces]).max((1, 2)) < 190)
    s.update_faces(near)
    p, f, = trimesh.sample.sample_surface(s, 2500000, seed=1)
    w = trimesh.triangles.points_to_barycentric(s.triangles[f], p)
    uv = np.einsum("nc,ncd->nd", w, s.visual.uv[s.faces[f]])
    im = np.asarray(s.visual.material.baseColorTexture.convert("RGB"), np.float32)
    H_, W_ = im.shape[:2]
    c = np.log(np.maximum(fm.to_lin(g5["lookup"](im, (uv[:, 0] % 1) * W_ - .5, (1 - uv[:, 1] % 1) * H_ - .5)), 2e-3))
    fn = s.face_normals[f]
    t = g5["cKDTree"](p)
    d, i = t.query(Q, 48, distance_upper_bound=P["SCAN_REACH"] + 1.5, workers=-1)
    good = np.isfinite(d)
    i = np.where(good, i, 0)
    same = good & ((fn[i] * VN[:, None]).sum(-1) > 0.5)
    first = np.where(same, d, 99).min(1)
    k = same * np.exp(-((d - first[:, None]).clip(0) ** 2) / (2 * .5 ** 2))
    ws = k.sum(1)
    out[name] = (np.einsum("nk,nkc->nc", k, c[i]) / np.maximum(ws, 1e-6)[:, None]).astype(np.float32)
    out[f"off.{name}"] = np.where(ws > 0, first, 99).astype(np.float32)
    report[name] = {"off_mm_p50_p90": np.round(np.percentile(first[(first < 90) & (VN[:, 2] > .3)], [50, 90]), 2).tolist()}
    print(name, report[name], flush=True)
# what head_b13_texture.py needs from b5, b6 and b8
keep5 = "V VN F mass wP wS vP feat lids shade tone relief base fb fs mouth_v tdens LM own target".split()
for k in keep5:
    out[f"b5.{k}"] = np.asarray(g5[k])
for k in "mask cov tid tbc eye brow lip nostril vis front_ Pt conf".split():
    out[f"b8.{k}"] = np.asarray(g[k])
out["b5.noise"], out["b5.eN"] = g5["noise"].astype(np.float16), g5["eN"]
out["b8.agree"] = g["at"](g["agree"]).astype(np.float16)
np.savez(f"{DIR}/sources.npz", **out)
json.dump(report, open(f"{DIR}/sources.json", "w"), indent=1)
