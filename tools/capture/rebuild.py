"""From COLMAP's cameras and a surface to our own mesh: true scale from the printed markers, the head's mesh fitted to the scan, held
expressions as movements of its vertices, and the keys' amounts (docs/art/head-v2-capture.md#stages, 3 to 6).

Used by dryrun.py, which knows the truth; a real capture calls the same functions. Offline. Units: mm after `scaled`.
Python: ~/.cache/owyn-ai/capture-py (requirements.txt here).
"""
import json, os, struct, sys
import cv2
import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spl
from scipy.optimize import lsq_linear
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, '..', 'mirror')]
MARKER = 20.0                                    # printed edge, mm


# ---- what COLMAP and OpenMVS write


def cameras(folder):
    """{image name: (K, k1, 3x4 world to camera)} from cameras.bin and images.bin"""
    b, at = open(os.path.join(folder, 'cameras.bin'), 'rb').read(), 8
    cams = {}
    for _ in range(struct.unpack_from('<Q', b)[0]):
        i, model, w, h = struct.unpack_from('<iiQQ', b, at)
        n = {0: 3, 1: 4, 2: 4, 3: 5}[model]          # simple pinhole, pinhole, simple radial, radial
        p = struct.unpack_from(f'<{n}d', b, at + 24)
        at += 24 + 8 * n
        fx, fy, cx, cy = (p[0], p[1], p[2], p[3]) if model == 1 else (p[0], p[0], p[1], p[2])
        cams[i] = np.array([[fx, 0, cx], [0, fy, cy], [0, 0, 1]]), (p[3] if model in (2, 3) else 0.)
    b, at = open(os.path.join(folder, 'images.bin'), 'rb').read(), 8
    out = {}
    for _ in range(struct.unpack_from('<Q', b)[0]):
        _, w, x, y, z, *t, cam = struct.unpack_from('<i7di', b, at)
        end = b.index(b'\0', at + 64)
        name = b[at + 64:end].decode()
        n = struct.unpack_from('<Q', b, end + 1)[0]
        at = end + 9 + 24 * n
        R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]])
        out[name] = (*cams[cam], np.column_stack([R, t]))
    return out


def surface(path):
    """points and normals of a .ply mesh (its vertices) or cloud"""
    import trimesh
    m = trimesh.load(path, process=False)
    if hasattr(m, 'faces'):
        return np.asarray(m.vertices, float), np.asarray(m.vertex_normals, float)
    raw = m.metadata['_ply_raw']['vertex']['data']
    return np.asarray(m.vertices, float), np.stack([raw[k] for k in ('nx', 'ny', 'nz')], 1).astype(float)


# ---- points seen in several photos


def triangulate(seen, cams, least=3, within=2.0):
    """{id: {photo: (x, y)}} -> {id: (point, rms in pixels, photos)}; photos that disagree are dropped one at a time"""
    out = {}
    for i, s in seen.items():
        rows = []
        for name, p in s.items():
            K, k1, M = cams[name]
            q = (np.asarray(p, float) - K[:2, 2]) / np.diag(K)[:2]
            u = q
            for _ in range(8):
                u = q / (1 + k1 * (u @ u))
            rows.append((name, u, M, K[0, 0]))
        while len(rows) >= least:
            A = np.concatenate([[u[0] * M[2] - M[0], u[1] * M[2] - M[1]] for _, u, M, _ in rows])
            X = np.linalg.svd(A)[2][-1]
            X = X[:3] / X[3]
            for _ in range(5):
                J, r = [], []
                for _, u, M, f in rows:
                    c = M[:, :3] @ X + M[:, 3]
                    J.append(f * (M[:2, :3] / c[2] - np.outer(c[:2], M[2, :3]) / c[2] ** 2))
                    r.append(f * (u - c[:2] / c[2]))
                X = X + np.linalg.lstsq(np.concatenate(J), np.concatenate(r), rcond=None)[0]
            e = np.linalg.norm(r, axis=1)
            if e.max() <= within:
                out[i] = (X, float(np.sqrt((e ** 2).mean())), len(rows))
                break
            rows.pop(int(e.argmax()))
    return out


def markers(folder, cams):
    """corners of the printed markers in space: {(id, corner): (point, rms, photos)}"""
    p = cv2.aruco.DetectorParameters()
    p.cornerRefinementMethod = cv2.aruco.CORNER_REFINE_SUBPIX
    p.cornerRefinementWinSize = 5
    det = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_100), p)
    seen = {}
    for name in cams:
        im = cv2.imread(os.path.join(folder, name), cv2.IMREAD_GRAYSCALE)
        c, ids, _ = det.detectMarkers((255 * (im / 255.) ** 2.2).astype(np.uint8))      # in the light's own steps, or a soft black square shrinks
        for q, i in zip(c, [] if ids is None else ids.ravel()):
            for k in range(4):
                seen.setdefault((int(i), k), {})[name] = q[0, k] + .5      # COLMAP counts from the pixel's corner
    return triangulate(seen, cams, within=1.5)


def scale(corners, bar=None):
    """mm per unit: {'bar': from two markers on one stiff strip, bar = (id, id, mm between their middles), 'cards': from the flat markers'
    edges, 'cap': from the edges on the cap (paper round a skull: its chord is shorter than the print)}, each (scale, measurements)"""
    ids, whole = {i for i, _ in corners}, lambda i: all((i, k) in corners for k in range(4))
    middle = lambda i: np.mean([corners[i, k][0] for k in range(4)], 0)
    edges = lambda keep: np.array([np.linalg.norm(corners[i, k][0] - corners[i, (k + 1) % 4][0]) for i in ids if keep(i) for k in range(4) if (i, k) in corners and (i, (k + 1) % 4) in corners])
    out, flat, cap = {}, edges(lambda i: i >= 60), edges(lambda i: i < 60)
    if bar and whole(bar[0]) and whole(bar[1]):
        out['bar'] = bar[2] / np.linalg.norm(middle(bar[0]) - middle(bar[1])), 1
    if len(flat):
        out['cards'] = MARKER / np.median(flat), len(flat)
    mids = np.array([middle(i) for i in ids if i < 60 and whole(i)])
    if len(mids) >= 6:
        x = np.linalg.lstsq(np.c_[2 * mids, np.ones(len(mids))], (mids ** 2).sum(1), rcond=None)[0]
        r = np.sqrt(x[3] + x[:3] @ x[:3]) * MARKER / np.median(cap)
        out['cap'] = MARKER * (1 - MARKER ** 2 / (24 * r * r)) / np.median(cap), len(cap)
    return out


# ---- the same spot of skin in two scans


def depth_at(px, cam, Q, QN, reach=4.):
    """where the lines of sight through pixels meet a scan: n x 3, nan where they miss"""
    K, k1, M = cam
    c = Q @ M[:, :3].T + M[:, 3]
    eye = -M[:, :3].T @ M[:, 3]
    g = np.where(((eye - Q) * QN).sum(1) > 0)[0]           # what faces the camera
    u = c[g, :2] / c[g, 2:]
    u = u * (1 + k1 * (u ** 2).sum(1, keepdims=True)) * np.diag(K)[:2] + K[:2, 2]
    d, j = cKDTree(u).query(px, k=12, distance_upper_bound=reach)
    z = np.where(np.isfinite(d), c[g, 2][np.minimum(j, len(g) - 1)], np.inf)
    near = z < z.min(1, keepdims=True) + 1.5              # the front one of several layers
    w = near / (1 + np.where(near, d, 0) ** 2)
    P = (Q[g][np.minimum(j, len(g) - 1)] * w[..., None]).sum(1) / np.maximum(w.sum(1), 1e-9)[:, None]
    return np.where((near.sum(1) >= 3)[:, None], P, np.nan)


def tracks(a, b, apart=12., most=3, ratio=.8, size=2000, guess=None, reach=4.):
    """spots of skin found in two sets of photos by their pores and blotches: (places in scan a, places in scan b). a, b: (folder, cameras,
    (points, normals)) with both scans and cameras already in one place. Photos are compared when they look from within `apart` degrees.
    guess (points of a -> where they should be in b): looks only within `reach` mm of there, which finds many more."""
    sift, sets = cv2.SIFT_create(6000, contrastThreshold=.006, edgeThreshold=20), ({}, {})

    def features(k, name):
        if name not in sets[k]:
            folder, cams, scan = (a, b)[k]
            im = cv2.imread(os.path.join(folder, name), cv2.IMREAD_GRAYSCALE)
            f = size / max(im.shape)
            im = cv2.createCLAHE(3., (16, 16)).apply(cv2.resize(im, None, fx=f, fy=f, interpolation=cv2.INTER_AREA))
            kp, d = sift.detectAndCompute(im, None)
            P = depth_at(np.array([p.pt for p in kp]) / f + .5, cams[name], *scan)
            ok = np.isfinite(P[:, 0])
            d = d[ok] / np.maximum(d[ok].sum(1, keepdims=True), 1e-9)
            sets[k][name] = P[ok], np.sqrt(d).astype(np.float32)
        return sets[k][name]
    dirs = [{n: M[2, :3] for n, (_, _, M) in s[1].items()} for s in (a, b)]
    far = [{n: np.linalg.norm(M[:, 3]) for n, (_, _, M) in s[1].items()} for s in (a, b)]
    A, B = [], []
    for m, v in dirs[1].items():
        near = sorted((n for n in dirs[0] if far[0][n] > .7 * far[1][m]), key=lambda n: -dirs[0][n] @ v)[:most]
        for n in near:
            if dirs[0][n] @ v < np.cos(np.radians(apart)):
                continue
            (p, d), (q, e) = features(0, n), features(1, m)
            if min(len(d), len(e)) > 20 and guess:
                near_, j = cKDTree(q).query(guess(p), k=16, distance_upper_bound=reach)
                there = np.isfinite(near_)
                j = np.minimum(j, len(q) - 1)
                f = np.where(there, np.linalg.norm(e[j] - d[:, None], axis=2), 9.)
                i = np.arange(len(p))
                best = f.argmin(1)
                other = np.linalg.norm(q[j] - q[j[i, best]][:, None], axis=2) > .5       # the same spot found twice is no rival
                ok = (f[i, best] < .62) & (f[i, best] < .88 * np.where(other, f, 9.).min(1))
                A.append(p[ok])
                B.append(q[j[i, best]][ok])
            elif min(len(d), len(e)) > 20:
                k = cv2.BFMatcher().knnMatch(d, e, k=2)
                k = np.array([(x.queryIdx, x.trainIdx) for x, y in k if x.distance < ratio * y.distance]).reshape(-1, 2)
                A.append(p[k[:, 0]])
                B.append(q[k[:, 1]])
    A, B = np.concatenate(A), np.concatenate(B)
    ok = np.linalg.norm(A - B, axis=1) < 30
    A, B = A[ok], B[ok]
    for near, off in ((30, 3.), (20, 1.5), (12, .8), (12, .6)):    # neighbours move alike
        D = B - A
        _, j = cKDTree(A).query(A, k=min(near, len(A)))
        ok = np.linalg.norm(D - np.median(D[j], 1), axis=1) < off
        A, B = A[ok], B[ok]
    return A, B


def thin(A, B, cell=2.):
    """one track per `cell` mm, the middle one of those there"""
    _, c = np.unique(np.round(A / cell).astype(int), axis=0, return_inverse=True)
    c = c.ravel()
    n = np.bincount(c)
    mean = lambda X: np.stack([np.bincount(c, X[:, i]) / n for i in range(3)], 1)
    return mean(A)[n >= 2], mean(B)[n >= 2], n[n >= 2]


# ---- placing


def similarity(a, b, scale=True):
    """4x4 that takes points a onto b"""
    ma, mb = a.mean(0), b.mean(0)
    U, D, V = np.linalg.svd((b - mb).T @ (a - ma) / len(a))
    S = np.diag([1, 1, np.sign(np.linalg.det(U) * np.linalg.det(V))])
    s = np.trace(np.diag(D) @ S) / ((a - ma) ** 2).sum(1).mean() if scale else 1.
    M = np.eye(4)
    M[:3, :3] = s * U @ S @ V
    M[:3, 3] = mb - M[:3, :3] @ ma
    return M


def robust(a, b, scale=True, times=6):
    ok = np.ones(len(a), bool)
    for _ in range(times):
        M = similarity(a[ok], b[ok], scale)
        e = np.linalg.norm(move(M, a) - b, axis=1)
        ok = e <= max(2.5 * np.median(e), 1e-9)
    return M, e


def move(M, p):
    return p @ M[:3, :3].T + M[:3, 3]


def turn_normals(M, n):
    n = n @ M[:3, :3].T
    return n / np.linalg.norm(n, axis=1, keepdims=True)


def settle(P, N, Q, QN, scale=False, times=30, far=4.):
    """rigid (or with scale) 4x4 that settles points P with normals N onto the surface Q, QN, point to plane"""
    t, M = cKDTree(Q), np.eye(4)
    for i in range(times):
        p, n = move(M, P), turn_normals(M, N)
        d, j = t.query(p)
        r = ((Q[j] - p) * QN[j]).sum(1)
        g = (d < far) & ((n * QN[j]).sum(1) > .7)
        w = 1 / (1 + (r[g] / .5) ** 2)
        c = p[g].mean(0)
        A = np.c_[np.cross(p[g] - c, QN[j][g]), QN[j][g]]
        if scale:
            A = np.c_[A, ((p[g] - c) * QN[j][g]).sum(1)]
        x = np.linalg.lstsq(A * w[:, None], r[g] * w, rcond=None)[0]
        S = np.eye(4)
        S[:3, :3] = cv2.Rodrigues(x[:3])[0] * (1 + (x[6] if scale else 0))
        S[:3, 3] = c + x[3:6] - S[:3, :3] @ c
        M = S @ M
        if np.abs(x).max() < 1e-5:
            break
    return M


# ---- the fit


class Fitter:
    """moves a mesh's vertices onto a scan, everything else following smoothly"""

    def __init__(self, head, use):
        """use (0-1 per vertex): how far its place may be read off a scan: 0 inside mouth and nostrils and behind lids"""
        self.h, self.use = head, use
        self.lap = sp.kron(head.bend, sp.eye(3)).tocsc()

    def normals(self, V):
        t = self.h.T
        n, f = np.zeros_like(V), np.cross(V[t[:, 1]] - V[t[:, 0]], V[t[:, 2]] - V[t[:, 0]])
        for i in range(3):
            np.add.at(n, t[:, i], f)
        return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)

    def __call__(self, V0, scan, pins, plan, start=None, side=.03, known=.02, doubt=None):
        """V0: vertices now; scan: (points, normals); pins: [(three vertices, their weights, place, weight)]; plan: [(stiffness, reach in mm,
        weight of the pins)], loose last. `side`: how much of a pull along the skin, not only across it; `doubt` (mm): pins that end up further off than that count less and less."""
        n, (Q, QN) = len(V0), scan
        t = cKDTree(Q)
        V = V0.copy() if start is None else start.copy()
        for stiff, reach, much in plan:
            N = self.normals(V)
            d, j = t.query(V, k=8)
            facing = (QN[j] * N[:, None]).sum(-1) > .6
            pick = np.where(facing.any(1), np.argmax(facing, 1), 0)
            i = np.arange(n)
            d, j = d[i, pick], j[i, pick]
            w = self.use * (d < reach) * facing.any(1)
            r = ((Q[j] - V) * QN[j]).sum(1)
            w = w / (1 + (r / (reach / 2)) ** 2)
            goal = V - V0 + r[:, None] * QN[j]                  # the nearest place on the scan's tangent plane
            B = (QN[j][:, :, None] * QN[j][:, None, :] + side * np.eye(3)) * w[:, None, None] + known * 1e-2 * np.eye(3)
            A = sp.bsr_matrix((B, i, np.arange(n + 1)), (3 * n, 3 * n)).tocsc() + stiff * self.lap
            b = np.einsum('nij,nj->ni', (QN[j][:, :, None] * QN[j][:, None, :] + side * np.eye(3)) * w[:, None, None], goal)
            if pins and much:
                P = sp.lil_matrix((len(pins), n))
                for k, (v, bary, _, _) in enumerate(pins):
                    P[k, v] = bary
                P = P.tocsr()
                to = np.array([p[2] for p in pins])
                off = np.linalg.norm(P @ V - to, axis=1) if doubt and plan[0][0] != stiff else 0
                W = sp.diags(np.array([p[3] for p in pins]) * much / (1 + (off / (doubt or 1)) ** 2) ** 2)
                A = A + sp.kron(P.T @ W @ P, sp.eye(3)).tocsc()
                b = b + P.T @ W @ (to - P @ V0)
            V = V0 + spl.spsolve(A, b.ravel()).reshape(n, 3)
        return V


ROUGH = [(300, 12, .5), (100, 10, .5), (30, 8, .3), (10, 8, .1)]
FINE = [(3, 6, .03), (1, 5, .01), (.3, 4, 0), (.3, 4, 0), (.1, 3, 0), (.1, 3, 0), (.03, 2, 0), (.03, 2, 0), (.03, 2, 0)]


def amounts(D, K, use, keys, ridge=.02):
    """how much (0-1) of each key makes the movement D (n x 3), a small turn of the head aside: {key: amount}, what is left (n x 3)"""
    m = use > .5
    p = K['_rest'][m]
    turn = [np.cross(e, p - p.mean(0)).ravel() / 60 for e in np.eye(3)] + [np.tile(e, (m.sum(), 1)).ravel() for e in np.eye(3)]
    A = np.c_[np.stack([K[k][m].ravel() for k in keys], 1), np.stack(turn, 1)]
    s, nk = np.sqrt(m.sum()), len(keys)
    x = lsq_linear(np.r_[A / s, np.c_[np.eye(nk) * ridge, np.zeros((nk, 6))]], np.r_[D[m].ravel() / s, np.zeros(nk)], (np.r_[np.zeros(nk), np.full(6, -5)], np.r_[np.full(nk, 1.5), np.full(6, 5)])).x
    return dict(zip(keys, x[:nk])), D - sum(a * K[k] for k, a in zip(keys, x[:nk]))


def learn(K, seen, stiff=.15):
    """keys nearest to K that make every held face: seen = [({key: amount}, D)]. What a face's keys can't make is shared among them, more to
    those it used more; a key no face used stays"""
    keys = sorted({k for a, _ in seen for k, v in a.items() if v > .05})
    A = np.array([[a.get(k, 0) for k in keys] for a, _ in seen])
    R = np.stack([D - sum(v * K[k] for k, v in a.items()) for a, D in seen])
    G = A.T @ np.linalg.inv(A @ A.T + stiff ** 2 * np.eye(len(seen)))
    return {**K, **{k: K[k] + np.tensordot(G[i], R, 1) for i, k in enumerate(keys)}}


def rotations(V0, V1, T, bend_mean, times=10):
    """per vertex, how the fit turned the surface under it: carries over the keys nobody recorded"""
    n = len(V0)
    H = np.zeros((n, 9))
    for a, b in ((0, 1), (1, 2), (2, 0)):
        for p, q in ((a, b), (b, a)):
            e0, e1 = V0[T[:, q]] - V0[T[:, p]], V1[T[:, q]] - V1[T[:, p]]
            np.add.at(H, T[:, p], (e0[:, :, None] * e1[:, None, :]).reshape(-1, 9))
    for _ in range(times):
        H = .5 * H + .5 * (bend_mean @ H)
    U, _, Vt = np.linalg.svd(H.reshape(n, 3, 3))
    S = np.tile(np.eye(3), (n, 1, 1))
    S[:, 2, 2] = np.sign(np.linalg.det(U) * np.linalg.det(Vt))
    return np.einsum('nji,njk,nlk->nil', Vt, S, U)
