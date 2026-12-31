"""Owyn's resting face from the depth take beside both phone scans and our heads: where all three say a head is off (offline; owyn-9ah.143).

  ~/.cache/owyn-ai/realism-py/bin/python tools/mirror/depth_rest.py <out folder of depth_fit.py run> <scans-placed.npz> <head.raw.glb> [...]

Per area, how far each stands in front of the head (mm, 60 between the eyes; minus = behind), after placing it by forehead, nose and cheeks
with its own scale; and the scale that took. scans-placed.npz: tools/likeness/scans.py --surface. Under beard and moustache every surface is hair.
PRIVACY: prints numbers only.
"""
import os, sys, warnings
import numpy as np
import trimesh
from scipy.interpolate import griddata
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from depth_fit import NX, NY, X0, Y0, even, load_glb, surface_normals
from scans import icp, rigid_face

AREAS = {'forehead': (0, 40, 26, 46), 'brow': (12, 45, 10, 20), 'upper lid': (18, 42, 2, 8), 'under the lower lid': (22, 38, -12, -7), 'under the eye': (16, 42, -24, -13),
         'cheek': (24, 50, -46, -26), 'root of the nose': (0, 2, -8, 0), 'bridge': (0, 2, -18, -11), 'lower bridge': (0, 2, -27, -21), 'nose tip': (0, 8, -46, -28), 'upper lip, red': (0, 12, -65, -60), 'lower lip, red': (0, 12, -75, -69), 'chin (beard)': (0, 18, -106, -90)}
y, x = np.mgrid[0:NY, 0:NX].astype(float)
x, y = x + X0, y + Y0
flat = lambda G: (lambda q: q[np.isfinite(q).all(1)])(np.dstack([x, y, G]).reshape(-1, 3))


def grid(V, F):
    F = F[(np.abs(V[F].mean(1)) < [95, 135, 75]).all(1)]
    p, _ = trimesh.sample.sample_surface(trimesh.Trimesh(V, F, process=False), 900000, seed=1)
    i, j = np.round(p[:, 1] - Y0).astype(int), np.round(p[:, 0] - X0).astype(int)
    ok = (i >= 0) & (j >= 0) & (i < NY) & (j < NX)
    G = np.full((NY, NX), -999.)
    np.maximum.at(G, (i[ok], j[ok]), p[ok, 2])
    return even(np.where(G > -900, G, np.nan), 1)


def onto(A, B):
    """A placed on B by what doesn't move; its scale, rms"""
    q = flat(A)
    n = surface_normals(np.dstack([x, y, B]))
    ok = np.isfinite(n).all(-1) & (np.abs(x) < 70) & (y > -60) & (y < 62)
    M, rms = icp(q[rigid_face(q)][::5], (np.dstack([x, y, B])[ok], n[ok]), np.eye(4), 60, scale=True)
    q = q @ M[:3, :3].T + M[:3, 3]
    return griddata(q[:, :2], q[:, 2], (x, y)), np.cbrt(np.linalg.det(M[:3, :3])), rms


def main(folder, placed, *heads):
    warnings.filterwarnings('ignore', category=RuntimeWarning)
    s, z = np.load(os.path.join(folder, 'segs.npz')), np.load(placed)
    his = {'depth': even(np.nanmedian(s['Hn'], 0), 1), 'scan 1': grid(z['a'], z['af']), 'scan 2': grid(z['b'], z['bf'])}
    for h in heads:
        g = load_glb(h)
        parts = [g[k] for k in ('head', 'eye-L', 'eye-R')]
        at = np.cumsum([0] + [len(p['P']) for p in parts])
        H = grid(np.concatenate([p['P'] for p in parts]), np.concatenate([p['F'] + a for p, a in zip(parts, at)]))
        got = {k: onto(G, H) for k, G in his.items()}
        print(os.path.basename(h), ', '.join(f'{k}: scale {v[1]:.3f}, {v[2]:.2f} mm rms' for k, v in got.items()))
        for a, (x0, x1, y0, y1) in AREAS.items():
            m = (np.abs(x) >= x0) & (np.abs(x) <= x1) & (y >= y0) & (y <= y1)
            print(f'  {a:20s}' + ''.join(f'{k} {np.nanmedian((v[0] - H)[m]):5.1f}   ' for k, v in got.items()))


if __name__ == '__main__':
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
