"""Owyn's real movement in 3D from the depth of a Live Link Face take (MetaHuman Animator mode), on our head's vertices (offline;
owyn-9ah.138). Which of it our shape keys can make, and the movements expr_keys.py builds new ones from.

  python depth_fit.py run <take.json> <landmarks.json> <head.raw.glb> <out folder>      landmarks.json: tools/overlay/face.py track
  python depth_fit.py score <out folder> <head.raw.glb> [...]                            how much of each item a head's keys make
  python depth_fit.py clip <take.json> <landmarks.json> <out folder> <clip.mp4> <a.raw.glb> <b.raw.glb> <item> [...]
  python depth_fit.py --self-test

clip, for Owyn: his video, his movement on our head frame by frame, and the nearest the keys of head a and head b come to it, in clay.
run, ~8 minutes: 1. the head's pose in every depth frame, against his own resting surface (forehead, bridge, temples), with the
landmarks there: <out>/pose.npz. 2. each held item as one surface in the head's place, the median of its frames, and so its nearest
neutral stretch: segs.npz. 3. the difference on the head's vertices: along the skin from the landmarks, across it from the depth, evened
out between them: fields.npz. 4. own.npz: the ones the new keys are made of, both sides averaged onto his left.

Face mm: 60 between the head's eyes. The head is fitted to his face with its scale, so the depth's own unit (about 0.133 mm, not 0.1)
doesn't matter here: docs/art/face-capture-plan.md#the-depth-file.
Python: ~/.cache/owyn-ai/realism-py (numpy, scipy, trimesh) with pyooz on PYTHONPATH.
PRIVACY: everything it writes is his face. The out folder is private and temporary, or on the share; an agent reads the printed numbers only.
"""
import csv, json, os, struct, sys, warnings
import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spl
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.optimize import lsq_linear
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, '..', 'likeness'), os.path.join(HERE, '..', 'blender')]

# eye corners, nose, forehead, temples: what neither the mouth nor the brows move much
STILL = [133, 33, 362, 263, 168, 6, 197, 195, 5, 4, 1, 10, 151, 9, 8, 109, 338, 127, 356]
UPPER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308]
LOWER = [146, 91, 181, 84, 17, 314, 405, 321, 375, 95, 88, 178, 87, 14, 317, 402, 318, 324]
EYES = {33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246, 263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466}
X0, Y0, NX, NY = -90, -130, 181, 206      # the surfaces' 1 mm grid


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def turn(w):
    a = np.linalg.norm(w)
    if a < 1e-12:
        return np.eye(3)
    k = np.array([[0, -w[2], w[1]], [w[2], 0, -w[0]], [-w[1], w[0], 0]]) / a
    return np.eye(3) + np.sin(a) * k + (1 - np.cos(a)) * k @ k


def surface_normals(P):
    n = np.cross(np.gradient(P, axis=1), np.gradient(P, axis=0))
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    n[n[..., 2] < 0] *= -1
    return n


def even(H, sigma, least=.35):
    m = np.isfinite(H)
    w = gaussian_filter(m.astype(float), sigma)
    return np.where(w > least, gaussian_filter(np.where(m, H, 0), sigma) / np.maximum(w, 1e-6), np.nan)


# ---- the head


def load_glb(path):
    """{node: P, F, K} in face mm (x to his left, y up, z forward); the raw export (plain floats, sparse keys)"""
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    j, data = json.loads(b[20:20 + n]), b[28 + n:]
    kind = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}

    def raw(view, off, t, count):
        assert 'byteStride' not in j['bufferViews'][view], "Blender's own export, not one gltf-transform has written"
        return np.frombuffer(data, kind[t], count, j['bufferViews'][view].get('byteOffset', 0) + off)

    def acc(i):
        a = j['accessors'][i]
        k = {'SCALAR': 1, 'VEC3': 3}[a['type']]
        out = raw(a['bufferView'], a.get('byteOffset', 0), a['componentType'], a['count'] * k).reshape(-1, k).astype(float) if 'bufferView' in a else np.zeros((a['count'], k))
        if 'sparse' in a:
            s, out = a['sparse'], out.copy()
            out[raw(s['indices']['bufferView'], s['indices'].get('byteOffset', 0), s['indices']['componentType'], s['count'])] = \
                raw(s['values']['bufferView'], s['values'].get('byteOffset', 0), a['componentType'], s['count'] * k).reshape(-1, k)
        return out
    r = {}
    for nd in j['nodes']:
        if 'mesh' in nd:
            m = j['meshes'][nd['mesh']]
            p = m['primitives'][0]
            r[nd['name'].split('.')[0]] = dict(P=acc(p['attributes']['POSITION']) + np.array(nd.get('translation', [0, 0, 0])), F=acc(p['indices']).reshape(-1, 3).astype(int),
                                              K={k: acc(t['POSITION']) for k, t in zip(m.get('extras', {}).get('targetNames', []), p.get('targets', []))})
    eyes = [r[k]['P'].mean(0) for k in ('eye-L', 'eye-R')]
    mid, mm = (eyes[0] + eyes[1]) / 2, np.linalg.norm(eyes[0] - eyes[1]) / 60
    for q in r.values():
        q['P'], q['K'] = (q['P'] - mid) / mm, {k: v / mm for k, v in q['K'].items()}
    return r


class Head:
    def __init__(self, P, F, K):
        """vertices split at UV seams are counted once"""
        _, self.first, inv = np.unique(np.round(P * 1000).astype(int), axis=0, return_index=True, return_inverse=True)
        self.V, t = P[self.first], inv.ravel()[F]
        self.T = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 2] != t[:, 0])]
        self.K = {k: v[self.first] for k, v in K.items()}
        V, t, n = self.V, self.T, len(self.V)
        self.n = n
        N, fn = np.zeros((n, 3)), np.cross(V[t[:, 1]] - V[t[:, 0]], V[t[:, 2]] - V[t[:, 0]])
        for i in range(3):
            np.add.at(N, t[:, i], fn)
        self.N = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
        e = np.unique(np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1), axis=0)
        A = sp.coo_matrix((np.ones(2 * len(e)), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), (n, n)).tocsr()
        self.mean = sp.diags(1 / np.maximum(np.asarray(A.sum(1)).ravel(), 1)) @ A
        L = sp.eye(n) - self.mean
        self.bend = L.T @ L
        self.Ns = self.relax(self.N, 8)
        self.Ns /= np.linalg.norm(self.Ns, axis=1, keepdims=True) + 1e-9
        jaw = -self.K['jawOpen'][:, 1] if 'jawOpen' in self.K else np.zeros(n)
        self.low = np.clip((jaw / max(jaw.max(), 1e-9) - .12) / .38, 0, 1)
        self.front = self._front()

    def relax(self, q, times):
        for _ in range(times):
            q = .5 * q + .5 * (self.mean @ q)
        return q

    def _front(self):
        """skin a camera in front sees: nothing before it"""
        import trimesh
        p, _ = trimesh.sample.sample_surface(trimesh.Trimesh(self.V, self.T, process=False), 400000, seed=1)
        cell = lambda q: (np.round(q[:, 1] - Y0).astype(int).clip(0, NY - 1), np.round(q[:, 0] - X0).astype(int).clip(0, NX - 1))
        top = np.full((NY, NX), -999.)
        np.maximum.at(top, cell(p), p[:, 2])
        V = self.V
        return (V[:, 2] > top[cell(V)] - 2.5) & (self.N[:, 2] > .15) & (V[:, 1] > -122) & (V[:, 1] < 66) & (np.abs(V[:, 0]) < 80)

    @classmethod
    def load(cls, path):
        h = load_glb(path)['head']
        return cls(h['P'], h['F'], h['K'])

    def attach(self, lm):
        """the vertex each landmark sits on at rest (-1: none within 7 mm); the lips' own lip"""
        out = np.full(len(lm), -1)
        every = np.where(self.front)[0]
        up, lo = every[self.low[every] < .3], every[self.low[every] > .4]
        for j in range(min(len(lm), 468)):
            if j in EYES or not np.isfinite(lm[j]).all():
                continue
            c = up if j in UPPER else lo if j in LOWER else every
            if len(c):
                d = np.linalg.norm((self.V[c] - lm[j]) * [1, 1, .4], axis=1)
                out[j] = c[d.argmin()] if d.min() < 7 else -1
        return out

    def field(self, rest, held, lm_rest, lm_held, stiff=6., stiff_across=2.5):
        """the movement (n x 3) that takes the surface `rest` to `held`"""
        a = self.attach(lm_rest)
        j = np.where((a >= 0) & np.isfinite(lm_held[:len(a)]).all(1))[0]
        w = sp.coo_matrix((np.ones(len(j)), (a[j], a[j])), (self.n, self.n)).tocsr()
        b = np.zeros((self.n, 2))
        np.add.at(b, a[j], (lm_held[j] - lm_rest[j])[:, :2])
        still = sp.diags(np.where(self.front, 1e-5, .02))
        f = spl.factorized((stiff * self.bend + w + still).tocsc())
        along = np.c_[f(b[:, 0]), f(b[:, 1])]
        look = lambda H, q: map_coordinates(np.where(np.isfinite(H), H, -999.), [q[:, 1] - Y0, q[:, 0] - X0], order=1, cval=-999)
        z0, z1 = look(even(rest, 1), self.V[:, :2]), look(even(held, 1), self.V[:, :2] + along)
        ok = self.front & (z0 > -90) & (z1 > -90) & (np.abs(z1 - z0) < 25)
        slope = np.clip(self.N[:, 2], 0, 1)                # a surface that far away along z is this much nearer across the skin
        w = np.where(ok, slope ** 2 * .5, 0)
        f = spl.factorized((stiff_across * self.bend + sp.diags(w) + still).tocsc())
        return np.c_[along, np.zeros(self.n)] + f(w * np.where(ok, (z1 - z0) * slope, 0))[:, None] * self.Ns

    def lower_face(self):
        x, y = np.abs(self.V[:, 0]), self.V[:, 1]
        return self.front & (y < -22) & (y > -115) & (x < 62)


def rigid_basis(q):
    q = q - [0, 0, -60.]
    return np.stack([np.tile(e, (len(q), 1)) for e in np.eye(3)] + [np.cross(e, q) / 60 for e in np.eye(3)], 2)


def fit(head, u, keys, K, rigid=True, ridge=.02):
    """the weights (0-1) of `keys` that come closest to the movement u on the lower face, a small turn of the head apart:
    (weights, rms of the movement in mm, rms of what is left)"""
    r = head.lower_face()
    A = np.stack([K[k][r].ravel() for k in keys], 1) if keys else np.zeros((3 * r.sum(), 0))
    m = A.shape[1]
    if rigid:
        A = np.c_[A, rigid_basis(head.V[r]).reshape(-1, 6)]
    n = A.shape[1]
    s = np.sqrt(r.sum())
    reg = np.diag(np.r_[np.full(m, 2 * ridge), np.full(n - m, .035)])
    x = lsq_linear(np.r_[A / s, reg], np.r_[u[r].ravel() / s, np.zeros(n)], (np.r_[np.zeros(m), np.full(n - m, -6.)], np.r_[np.ones(m), np.full(n - m, 6.)])).x
    rms = lambda q: float(np.sqrt((q.reshape(-1, 3) ** 2).sum(1).mean()))
    return dict(zip(keys, x[:m])), rms(u[r].ravel() - A[:, m:] @ x[m:]), rms(u[r].ravel() - A @ x)


# ---- the take


class Depth:
    def __init__(self, folder, landmarks):
        import ooz
        from depth import records, undelta
        c = json.load(open(os.path.join(folder, 'depth_metadata.mhaical')))
        self.w, self.h = c['DepthDimensions']['Width'], c['DepthDimensions']['Height']
        k = self.w / c['IntrinsicMatrixReferenceDimensions']['Width']
        self.f, self.cx, self.cy = (c['IntrinsicMatrix'][i] * k for i in (0, 2, 5))
        L = json.load(open(landmarks))
        tv = np.array([int(r[2]) / int(r[3]) for r in csv.reader(open(os.path.join(folder, 'frame_log.csv'))) if r[0] == 'V'])
        self.t, self.lm, self.d = [], [], []
        for kind, t, raw in records(open(os.path.join(folder, 'depth_data.bin'), 'rb').read()):
            i = min(int(np.abs(tv - t).argmin()), len(L['lm']) - 1)
            if kind == 5 and L['lm'][i]:
                self.t.append(L['t'][i])
                self.lm.append(np.array(L['lm'][i]) * self.w / L['w'])
                self.d.append(undelta(ooz.decompress(raw, self.w * self.h * 2), self.h, self.w).astype(np.float32))
        self.v, self.u = np.mgrid[0:self.h, 0:self.w].astype(float)

    def points(self, Z):
        return np.stack([(self.u - self.cx) / self.f * Z, -(self.v - self.cy) / self.f * Z, -Z], -1)

    def frame(self, i, sigma=0):
        Z = np.where(self.d[i] > 0, self.d[i], np.nan).astype(float)
        return self.points(np.where(np.isfinite(Z), even(Z, sigma, .6), np.nan) if sigma else Z)

    def pixel(self, X):
        return np.stack([X[:, 0] / -X[:, 2] * self.f + self.cx, X[:, 1] / X[:, 2] * self.f + self.cy], 1)

    def look(self, A, q):
        return A[np.round(q[:, 1]).astype(int).clip(0, self.h - 1), np.round(q[:, 0]).astype(int).clip(0, self.w - 1)]

    def pose(self, i, X, LX, R, T, turns):
        """the model's still points X onto the frame's surface, its landmarks LX onto the frame's"""
        P = self.frame(i, 1.2)
        N = surface_normals(P)
        for n in range(turns):
            Y = X @ R.T + T
            q = self.pixel(Y)
            nn = self.look(N, q)
            e = ((self.look(P, q) - Y) * nn).sum(1)
            g = np.isfinite(e) & (np.abs(e) < (12 if n < 5 else 6)) & (nn[:, 2] > .35)
            w = 20 / (1 + (e[g] / 1.2) ** 2) / np.sqrt(max(g.sum(), 1))
            Yl = LX @ R.T + T
            r = self.lm[i][:len(LX)] - self.pixel(Yl)
            ok = np.isfinite(r).all(1)
            y, r = Yl[ok], r[ok]
            z, o = -y[:, 2], np.zeros(ok.sum())
            wl = 1.5 / (1 + (np.hypot(*r.T) / 1.5) ** 2)
            du, dv = np.stack([self.f / z, o, self.f * y[:, 0] / z ** 2], 1), np.stack([o, -self.f / z, -self.f * y[:, 1] / z ** 2], 1)
            A = np.concatenate([np.c_[np.cross(Y[g] - T, nn[g]), nn[g]] * w[:, None]] + [np.c_[np.cross(y - T, D), D] * wl[:, None] for D in (du, dv)])
            x = np.linalg.lstsq(A, np.r_[e[g] * w, r[:, 0] * wl, r[:, 1] * wl], rcond=None)[0]
            R, T = turn(x[:3]) @ R, T + x[3:]
            if np.linalg.norm(x[3:]) < .01 and np.linalg.norm(x[:3]) < 1e-4:
                break
        return R, T, float(np.sqrt(np.mean(np.clip(e[g], -3, 3) ** 2))), float(np.sqrt(np.mean(np.minimum((r ** 2).sum(1), 9))))


def poses(D, first):
    """his resting surface from the frames `first`, and every frame's pose against it"""
    i0 = first[len(first) // 2]
    P0 = D.frame(i0, 1.2)
    L = D.look(P0, D.lm[i0])
    C, U = (L[468] + L[473]) / 2, 60 / np.linalg.norm(L[468] - L[473])
    F = (P0 - C) * U
    x, y = np.abs(F[..., 0]), F[..., 1]
    still = (F[..., 2] > -50) & (((y > 26) & (y < 62) & (x < 56)) | ((x < 13) & (y < 8) & (y > -40)) | ((x > 46) & (x < 66) & (y > -22) & (y < 26)) | ((x < 44) & (x > 13) & (y > -24) & (y < -15)))
    still &= np.isfinite(F).all(-1) & (surface_normals(P0)[..., 2] > .4)
    X, LX = P0[still][::4], np.full((478, 3), np.nan)
    LX[STILL] = L[STILL]
    for _ in range(2):                                     # the mean of the first seconds, twice: less noise than one frame
        zs, ls = [], []
        for i in first[::3]:
            R, T, *_ = D.pose(i, X, LX, np.eye(3), np.zeros(3), 15)
            P = D.frame(i, 1.2)
            q = (P.reshape(-1, 3) - T) @ R
            q = q[np.isfinite(q).all(1) & (q[:, 2] < -10)]
            c = np.round(D.pixel(q)).astype(int)
            g = (c >= 0).all(1) & (c[:, 0] < D.w) & (c[:, 1] < D.h)
            s, k = np.zeros((D.h, D.w)), np.zeros((D.h, D.w))
            np.add.at(s, (c[g, 1], c[g, 0]), q[g, 2])
            np.add.at(k, (c[g, 1], c[g, 0]), 1)
            zs.append(np.where(k > 0, s / np.maximum(k, 1), np.nan))
            ls.append((D.look(P, D.lm[i]) - T) @ R)
        P0 = D.points(-np.nanmedian(np.stack(zs), 0))
        X = P0[still]
        X = X[np.isfinite(X).all(1)][::4]
        LX[STILL] = np.nanmedian(np.stack(ls), 0)[STILL]
    out, R, T = [], np.eye(3), np.zeros(3)
    for i in range(len(D.t)):
        R, T, a, b = D.pose(i, X, LX, R, T, 8)
        out.append(np.r_[R.ravel(), T, a, b])
    return np.array(out), P0, LX


def place(head, P0, LX):
    """the head onto his resting surface, with its scale (4 x 4)"""
    import trimesh
    from scans import icp, rigid_face, sample
    p, _ = sample(trimesh.Trimesh(head.V, head.T, process=False), 60000)
    p = p[rigid_face(p) & (p[:, 2] > -35)][::5]
    N = surface_normals(P0)
    ok = np.isfinite(N).all(-1) & (np.abs(P0 - LX[168]) < 100).all(-1)
    tip = head.V[np.argmax(np.where((np.abs(head.V[:, 0]) < 6) & (head.V[:, 1] < -15), head.V[:, 2], -999))]
    M = np.diag([.8, .8, .8, 1])
    M[:3, 3] = LX[4] - tip * .8
    return icp(p, (P0[ok], N[ok]), M, 80, scale=True)


def averager(D, RT, M):
    """frames -> the surface and the landmarks in the head's place, their median"""
    Mi = np.linalg.inv(M)
    mine = lambda q, i: ((q - RT[i, 9:12]) @ RT[i, :9].reshape(3, 3)) @ Mi[:3, :3].T + Mi[:3, 3]

    def one(i):
        P = D.frame(i)
        q = mine(P.reshape(-1, 3), i)
        q = q[np.isfinite(q).all(1) & (np.abs(q[:, 2]) < 60)]
        x, y = np.round(q[:, 0] - X0).astype(int), np.round(q[:, 1] - Y0).astype(int)
        g = (x >= 0) & (x < NX) & (y >= 0) & (y < NY)
        s, k = np.zeros((NY, NX)), np.zeros((NY, NX))
        np.add.at(s, (y[g], x[g]), q[g, 2])
        np.add.at(k, (y[g], x[g]), 1)
        return np.where(k > 0, s / np.maximum(k, 1), np.nan), mine(D.look(P, D.lm[i]), i)
    return lambda ids: [np.nanmedian(np.stack(a), 0) for a in zip(*map(one, ids))]


def calm_near(D, take, a, b):
    """the 30 neutral frames nearest to a-b: the pose drifts a little over the take"""
    calm = [i for i, t in enumerate(D.t) if any(x <= t <= y for x, y in take['neutral'])]
    return sorted(calm, key=lambda i: min(abs(D.t[i] - a), abs(D.t[i] - b)))[:30]


def surfaces(D, RT, M, take):
    """per held item: the surface and the landmarks, and those of the neutral frames near it"""
    mean, t, out = averager(D, RT, M), np.array(D.t), {}
    for s in take['segments']:
        a, b = s['hold']
        ids = np.where((t >= a) & (t <= b))[0][:40]
        if len(ids) >= 4:
            out[s['id'] + ('-quick' if s.get('quick') else '')] = (*mean(ids), *mean(calm_near(D, take, a, b)))
    return out


def own_movements(head, U):
    """what expr_keys.py takes: his left side's movement, the head's own turning taken off, both sides averaged. Only from the held
    items: the quick repeats are for checking"""
    V, n = head.V, head.n
    x, y = V[:, 0], V[:, 1]
    d, j = cKDTree(V).query(V * [-1, 1, 1], k=4)
    w = 1 / (d + .05) ** 2
    w /= w.sum(1, keepdims=True)
    mirror = lambda q: (q[j] * w[..., None]).sum(1) * [-1, 1, 1]
    still = head.front & (((y > -30) & (np.abs(x) < 14)) | ((y > 20) & (y < 60)) | ((np.abs(x) > 40) & (y > -22) & (y < 20)))
    G = rigid_basis(V)
    U = {k: U[k] - G @ np.linalg.lstsq(G[still].reshape(-1, 6), U[k][still].ravel(), rcond=None)[0] for k in ('cheek-puff', 'smirk-left', 'smirk-right', 'fish', 'wide-smile')}
    face = (1 - smooth(-22, -10, y)) * smooth(-124, -112, y) * (1 - smooth(64, 78, np.abs(x)))
    left = smooth(-5, 7, x)
    less = lambda u, keys: u - sum(v * head.K[k] for k, v in fit(head, u, keys, head.K, rigid=False)[0].items())
    both = lambda u: (u + mirror(u)) / 2
    smile = ['mouthSmileLeft', 'mouthSmileRight', 'jawOpen', 'cheekSquintLeft', 'cheekSquintRight']
    return {
        'V': V,
        'puff': head.relax(both(U['cheek-puff']), 3) * (face * (1 - smooth(-54, -40, y) * (1 - smooth(18, 30, np.abs(x)))))[:, None],
        'smirk': head.relax((U['smirk-left'] + mirror(U['smirk-right'])) / 2, 4) * (face * left * smooth(4, 16, x))[:, None],
        # sucked in: what the fish face does beyond a pucker
        'suck': head.relax(both(less(U['fish'], ['mouthPucker', 'mouthFunnel'])), 5) * (smooth(20, 34, x) * (1 - smooth(58, 72, x)) * smooth(-100, -84, y) * (1 - smooth(-36, -22, y)))[:, None],
        # his open smile beyond ours with the jaw open; the lips between the corners stay speech's
        'smileJaw': head.relax(both(less(U['wide-smile'], smile)), 4) * (face * left * smooth(12, 22, x))[:, None],
    }


ARKIT = ('mouth', 'jaw', 'cheek', 'noseSneer', 'eyeSquint')
EXTRA = ('noseFlare', 'lipBite', 'lipRoll', 'lipCurl', 'cheekSuck', 'mouthSmirk')


def pick(h):
    return [k for k in h.K if (k.startswith(ARKIT) or k.startswith(EXTRA)) and np.abs(h.K[k]).max() > .05]


def score(folder, heads):
    """how much of his movement (its energy) the best mix of a head's face keys makes, per item"""
    U = np.load(os.path.join(folder, 'fields.npz'))
    H = [Head.load(p) for p in heads]
    # the movement lies on the vertices of the head `run` had, ordered by where they rest: another resting shape, another order
    V = np.load(os.path.join(folder, 'own.npz'))['V']
    same = [cKDTree(V).query(h.V)[1] for h in H]
    items = [k for k in U.files if not k.startswith(('brow', 'wink', 'frown'))]
    rows = {}
    for k in items:
        got = [fit(h, U[k][j], pick(h), h.K) for h, j in zip(H, same)]
        moved = max(g[1] for g in got)
        rows[k] = [round(100 * (1 - (g[2] / moved) ** 2)) for g in got]
        used = sorted(((round(float(v), 2), n) for n, v in got[-1][0].items() if v > .15), reverse=True)[:5]
        print(f"{k:18s} {moved:4.1f} mm  " + '  '.join(f'{v:3d} %' for v in rows[k]) + '   ' + ' '.join(f'{n} {v}' for v, n in used))
    print('mean               ' + '  '.join(f'{np.mean([r[i] for r in rows.values()]):5.1f} %' for i in range(len(H))))
    return rows


def clay(parts, yaw=0, size=400, span=150, middle=-50):
    """[(points, triangles, colour)] as a grey-lit picture (BGR), seen from the front, turned by yaw degrees"""
    a = np.radians(yaw)
    R = np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])
    light = np.array([.35, .5, .8]) / np.linalg.norm([.35, .5, .8])
    im, near = np.full((size, size, 3), 70, np.uint8), np.full((size, size), -1e9)
    for P, F, colour in parts:
        V = (P - [0, middle, 0]) @ R.T
        fn, N = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]), np.zeros_like(V)
        for k in range(3):
            np.add.at(N, F[:, k], fn)
        N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
        c = np.c_[(V[:, 0] / span + .5) * size, (.5 - V[:, 1] / span) * size, V[:, 2], np.clip(N @ light, 0, 1) * .75 + .2 + .12 * np.clip(N[:, 2], 0, 1) ** 8]
        for q in F[fn[:, 2] > 0]:
            (x, y, z, s) = c[q].T
            x0, x1, y0, y1 = max(0, int(x.min())), min(size - 1, int(np.ceil(x.max()))), max(0, int(y.min())), min(size - 1, int(np.ceil(y.max())))
            d = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0])
            if x1 < x0 or y1 < y0 or abs(d) < 1e-9:
                continue
            gy, gx = np.mgrid[y0:y1 + 1, x0:x1 + 1]
            u = ((gx - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (gy - y[0])) / d
            v = ((x[1] - x[0]) * (gy - y[0]) - (gx - x[0]) * (y[1] - y[0])) / d
            deep = z[0] + u * (z[1] - z[0]) + v * (z[2] - z[0])
            box = near[y0:y1 + 1, x0:x1 + 1]
            m = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6) & (deep > box)
            box[m] = deep[m]
            im[y0:y1 + 1, x0:x1 + 1][m] = np.clip((s[0] + u * (s[1] - s[0]) + v * (s[2] - s[0]))[m][:, None] * colour, 0, 255)
    return im


def open_take(take_file, landmarks):
    os.umask(0o077)
    warnings.filterwarnings('ignore', category=RuntimeWarning)
    take = json.load(open(take_file))
    video = os.path.join(os.path.dirname(os.path.abspath(take_file)), take['video'])
    return take, video, Depth(os.path.dirname(video), landmarks)


def clip(take_file, landmarks, out, mp4, glb_a, glb_b, *items):
    import cv2, subprocess
    take, video, D = open_take(take_file, landmarks)
    q = np.load(os.path.join(out, 'pose.npz'))
    mean, heads = averager(D, q['RT'], q['M']), [Head.load(g) for g in (glb_a, glb_b)]
    teeth = [load_glb(g) for g in (glb_a, glb_b)]
    name = lambda g: os.path.basename(g).split('.')[0]
    S, cap = 400, cv2.VideoCapture(video)
    ff = subprocess.Popen([os.environ.get('FFMPEG', 'ffmpeg'), '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{4 * S}x{S}', '-r', '15', '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', mp4], stdin=subprocess.PIPE)
    skin, white = np.array([170, 185, 205]), np.array([225, 235, 240])

    def posed(i, w):
        h, t = heads[i], teeth[i]
        move = lambda P, K: P + sum((v * K[k] for k, v in w.items() if k in K), np.zeros_like(P))
        return clay([(move(h.V, h.K), h.T, skin)] + [(move(t[p]['P'], t[p]['K']), t[p]['F'], c) for p, c in (('teeth-upper', white), ('teeth-lower', white), ('tongue', np.array([110, 110, 190])))], size=S)
    for item in items:
        seg = next(s for s in take['segments'] if s['id'] == item and not s.get('quick'))
        a, b = seg['hold']
        rest = mean(calm_near(D, take, a, b))
        got = []
        for i in range(int(np.searchsorted(D.t, a - .5)), int(np.searchsorted(D.t, b + .5)), 2):
            held = mean(range(max(0, i - 2), min(len(D.t), i + 3)))
            u = heads[0].field(rest[0], held[0], rest[1], held[1])
            fits = [fit(h, u, pick(h), h.K) for h in heads]
            got.append([f[1:] for f in fits])
            cap.set(cv2.CAP_PROP_POS_MSEC, D.t[i] * 1000)
            f = cap.read()[1]
            k = f.shape[1] / D.w
            c, r = D.lm[i][[168, 17]].mean(0) * k, np.linalg.norm(D.lm[i][33] - D.lm[i][263]) * k * .85
            x, y = np.clip((c - r).astype(int), 0, None)
            im = np.hstack([cv2.resize(f[y:y + int(2 * r), x:x + int(2 * r)], (S, S)), clay([(heads[0].V + u, heads[0].T, skin)], size=S)] + [posed(j, fits[j][0]) for j in range(2)])
            for j, text in enumerate((f'{item} {D.t[i]:.1f} s', 'measured, on our head', f'{name(glb_a)} keys', f'{name(glb_b)} keys')):
                cv2.putText(im, text, (S * j + 8, 20), cv2.FONT_HERSHEY_SIMPLEX, .55, (255, 255, 255), 1, cv2.LINE_AA)
            ff.stdin.write(im.tobytes())
        g = np.array(got)
        moved = g[..., 0].max(1)
        part = 100 * (1 - (g[..., 1] ** 2).sum(0) / (moved ** 2).sum())
        print(f'{item}: {len(g)} frames, up to {moved.max():.1f} mm; {name(glb_a)} makes {part[0]:.0f} %, {name(glb_b)} {part[1]:.0f} %')
    ff.stdin.close()
    ff.wait()


def run(take_file, landmarks, glb, out):
    take, _, D = open_take(take_file, landmarks)
    os.makedirs(out, exist_ok=True)
    a, b = take['neutral'][0]
    RT, P0, LX = poses(D, [i for i, t in enumerate(D.t) if a <= t <= b])
    pct = lambda q: np.percentile(q, [50, 95]).round(2).tolist()
    print(f'{len(D.t)} frames placed; left over (median, 95 %): depth {pct(RT[:, 12])} units, landmarks {pct(RT[:, 13])} px')
    head = Head.load(glb)
    M, rms = place(head, P0, LX)
    s = np.cbrt(np.linalg.det(M[:3, :3]))
    print(f'head on his face: {rms / s:.2f} mm rms, {s:.3f} depth units per face mm')
    np.savez(os.path.join(out, 'pose.npz'), RT=RT, P0=P0, LX=LX, M=M)
    S = surfaces(D, RT, M, take)
    np.savez(os.path.join(out, 'segs.npz'), names=list(S), **{n: np.stack([v[i] for v in S.values()]) for i, n in enumerate(('H', 'L', 'Hn', 'Ln'))})
    U = {k: head.field(v[2], v[0], v[3], v[1]) for k, v in S.items()}
    np.savez(os.path.join(out, 'fields.npz'), **U)
    np.savez(os.path.join(out, 'own.npz'), **own_movements(head, U))
    score(out, [glb])


def self_test():
    # a bulge pushed out of a dome comes back as movement across the skin, and as the right key
    g = np.arange(-70, 71, 3.5)
    x, y = [q.ravel() for q in np.meshgrid(g, g - 40)]
    dome = lambda x, y: 40 - (x ** 2 + (y + 40) ** 2) / 160
    n = len(g)
    c = np.arange(n * n).reshape(n, n)
    F = np.concatenate([np.stack([c[:-1, :-1], c[:-1, 1:], c[1:, 1:]], -1).reshape(-1, 3), np.stack([c[:-1, :-1], c[1:, 1:], c[1:, :-1]], -1).reshape(-1, 3)])
    bulge = lambda x0: 6 * np.exp(-((x - x0) ** 2 + (y + 60) ** 2) / 300)
    P = np.c_[x, y, dome(x, y)]
    h0 = Head(P, F, {})
    normal = np.zeros_like(P)
    normal[h0.first] = h0.N
    K = {k: bulge(v)[:, None] * normal for k, v in (('mouthA', 25), ('mouthB', -25))}
    h = Head(P, F, K)
    yy, xx = np.mgrid[0:NY, 0:NX].astype(float)
    xx, yy = xx + X0, yy + Y0
    from scipy.interpolate import griddata
    grid = lambda q: griddata(q[:, :2], q[:, 2], (xx, yy))
    marks = P[::7]
    still = np.r_[marks, np.full((478 - len(marks), 3), np.nan)]
    u = h.field(grid(P), grid(P + K['mouthA']), still, still)
    w, moved, left = fit(h, u, ['mouthA', 'mouthB'], h.K)
    assert w['mouthA'] > .8 and w['mouthB'] < .1 and left < .35 * moved, (w, moved, left)
    im = clay([(P, F, np.array([200, 200, 200]))], size=60)
    assert (im[30, 30] > 100).all() and (im[0, 0] == 70).all(), 'the sheet in the middle, nothing in the corner'
    a = np.array([.1, -.2, .05])
    assert np.allclose(turn(a) @ turn(-a), np.eye(3))
    print('ok')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a == ['--self-test']:
        self_test()
    elif a[:1] == ['score'] and len(a) > 2:
        score(a[1], a[2:])
    elif a[:1] == ['clip'] and len(a) > 7:
        clip(*a[1:])
    elif a[:1] == ['run'] and len(a) == 5:
        run(*a[1:])
    else:
        sys.exit(__doc__)
