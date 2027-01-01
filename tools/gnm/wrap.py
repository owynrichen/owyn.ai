"""head-owyn-g1's shape: our mesh laid on his GNM fit where GNM is good, our own head elsewhere (owyn-9ah.179; docs/art/pipeline.md, head-owyn-g1). Mac, numbers only.

  PY=~/.cache/owyn-ai/realism-py/bin/python; MP=~/.cache/owyn-ai/likeness-py/bin/python
  $PY tools/gnm/wrap.py place <share root> <fit>                 puts the fit in head-owyn-b20's place by its skin, writes marks-in.npz
  $MP tools/gnm/marks.py <dir>/marks-in.npz <dir>/marks.npz      landmarks of both, by one detector
  $PY tools/gnm/wrap.py again <share root>                       places it again, now held at the eyes by those landmarks; then marks.py once more
  $MP tools/gnm/marks.py him <dir>/marks-in.npz <dir>/him.npz    his own landmarks in space, through the fit's cameras
  ~/.cache/owyn-ai/capture-py/bin/python tools/gnm/wrap.py fit <share root>                         writes wrap.npz for head_g1_build.py, prints what came from where
  ... wrap.py --self-test

<dir> is source/head-owyn-g1 on the share. Lengths: face mm of the heads since b13 (57.601 between our eyeballs): what the scans and the client use. x to his left, y up, z forward.
PRIVACY: reads and writes his shape. Share only.
"""
import json, os, sys
import numpy as np
import trimesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE] + [os.path.join(HERE, d) for d in ('../mirror', '../likeness', '../blender', '../capture')]
import compare as C  # noqa: E402
from depth_fit import Head, load_glb, smooth, turn  # noqa: E402

EYES = 57.601
OUT = 'source/head-owyn-g1'


def ours(share, name):
    g = load_glb(f'{share}/export/models/{name}.raw.glb')
    for q in g.values():
        q['P'], q['K'] = q['P'] * EYES / 60, {k: v * EYES / 60 for k, v in q['K'].items()}
    return g


# eye corners, lids, root of the nose: where the eyes sit in the face says how high the fit belongs; skin alone slides by 3 mm
ANCHORS = [33, 133, 362, 263, 159, 386, 145, 374, 168, 6]


def settle(raw, head, marks):
    """similarity that puts the fit on our bare skin, held at the eyes by landmarks both share (marks: ours, GNM's in raw's place)"""
    from scipy.spatial import cKDTree
    M = C.onto(raw, head)[0]
    M = np.linalg.lstsq(np.c_[raw.V, np.ones(len(raw.V))], M.V, rcond=None)[0].T
    M = np.r_[M, [[0, 0, 0, 1]]]
    move = lambda M, v: v @ M[:3, :3].T + M[:3, 3]
    if marks is None:
        return M
    f = EYES / (60 * np.cbrt(np.linalg.det(M[:3, :3])))         # size: our eyeballs, which skin and both scans give within 1 %
    c = move(M, raw.V).mean(0)
    M[:3] *= f
    M[:3, 3] += c * (1 - f)
    p, _ = raw.skin(40000)
    Q, N = head.skin()
    t = cKDTree(Q)
    k = C.rigid_face(move(M, p)) & (move(M, p)[:, 2] > -40)
    p = p[k]
    a, b = marks
    for _ in range(40):
        v = move(M, p)
        d, j = t.query(v)
        r = ((Q[j] - v) * N[j]).sum(1)
        w = (d < 6) / (1 + (r / .8) ** 2)
        w = np.sqrt(w / w.sum())
        u = move(M, a)
        J = lambda v, n: np.c_[np.cross(v, n), n, (v * n).sum(1)]
        A, y = [J(v, N[j]) * w[:, None]], [r * w]
        for e, much in ((np.array([1., 0, 0]), .3), (np.array([0, 1., 0]), 1.)):
            A.append(J(u, np.tile(e, (len(u), 1))) * much / np.sqrt(len(u)))
            y.append((b - u) @ e * much / np.sqrt(len(u)))
        A.append(np.eye(7)[6:] * 1e4)                            # the size stays as the eyeballs have it
        y.append([0.])
        x = np.linalg.lstsq(np.concatenate(A), np.concatenate(y), rcond=None)[0]
        S = np.eye(4)
        S[:3, :3] = turn(x[:3]) * (1 + x[6])
        S[:3, 3] = x[3:6]
        M = S @ M
        if np.abs(x).max() < 1e-6:
            break
    return M


def photo_cameras(share, d, job, A):
    """each photo's camera round our head: fit.py's, with the turn of GNM's neck taken into it. A: GNM's rest shape -> our place (3 x 4)"""
    from rebuild import robust
    R = np.cbrt(np.linalg.det(A[:, :3]))
    cams = []
    for V, E in zip(d['posed'].astype(float), d['E'].astype(float)):
        k = np.flatnonzero(d['still'][:, 1] > np.quantile(d['still'][:, 1], .7))        # the skull: no expression moves it
        T = robust(d['still'][k].astype(float), V[k], scale=False)[0]
        M = E @ T @ np.linalg.inv(np.r_[A, [[0, 0, 0, 1]]])
        cams.append(np.column_stack([M[:3, :3] * R, M[:3, 3] * R]))
    return np.array(cams)


def place(share, fit, name='head-owyn-b20', marks=None):
    """scale and place come from bare skin; printed against each witness, since GNM doesn't know his size"""
    g, out = ours(share, name), f'{share}/source/gnm/out'
    model = np.load(f'{out}/model.npz')
    d = np.load(f'{out}/{fit}.npz')
    raw = C.gnm(out, fit, model)                                # 60 between its own eyeballs
    eyes = np.array([g[k]['P'].mean(0) for k in ('eye-L', 'eye-R')])
    head = C.Face(g['head']['P'], g['head']['F'], eyes)
    s = np.load(f'{share}/source/head-owyn-b13/scans-placed.npz')
    print(f'{fit}: {C.apart(d["still"], model):.1f} mm between the eyeballs in its own metres')
    for k, ref in (('head', head), ('scan 1', C.Face(s['a'], s['af'])), ('scan 2', C.Face(s['b'], s['bf']))):
        q, z, rms = C.onto(raw, ref)
        print(f'  on {k:7s} eyeballs {np.linalg.norm(q.eyes[0] - q.eyes[1]):.1f} apart (ours {EYES}), rms {rms:.2f}')
    M = settle(raw, head, marks)
    q = raw.moved(M)
    print(f'  used: eyeballs {np.linalg.norm(q.eyes[0] - q.eyes[1]):.1f} apart, his left at {(q.eyes[0] - eyes[0]).round(1).tolist()} from ours, right {(q.eyes[1] - eyes[1]).round(1).tolist()}')
    # GNM's whole head in our place, for its eyes
    V = d['still']
    skin = model['group_skin'] > .5
    A = np.linalg.lstsq(np.c_[V, np.ones(len(V))], q.V, rcond=None)[0]
    tri = lambda m: model['faces'][m[model['faces']].all(1)]
    grp = lambda k: model[f'group_{k}'] > .5
    F, grey = [tri(skin)], [np.full(len(tri(skin)), .7)]
    for m, c in ((grp('irises'), .28), (grp('pupils'), .06), (grp('scleras'), .85)):
        F.append(tri(m))
        grey.append(np.full(len(F[-1]), c))
    o, at, of, oc = [], 0, [], []
    for k in ('head', 'eye-L', 'eye-R'):
        o.append(g[k]['P'])
        f = g[k]['F']
        if k == 'head':
            c = np.full(len(f), .7)
        else:                                                  # iris and pupil by distance from the middle
            m = g[k]['P'] - g[k]['P'].mean(0)
            r = np.hypot(m[:, 0], m[:, 1])[f].mean(1)
            c = np.where((m[:, 2][f].mean(1) > 0) & (r < 1.9), .06, np.where((m[:, 2][f].mean(1) > 0) & (r < 5.6), .28, .85))
        of.append(f + at)
        oc.append(c)
        at += len(o[-1])
    os.makedirs(f'{share}/{OUT}', exist_ok=True)
    job = json.load(open(f'{share}/source/gnm/jobs/{fit}.json'))
    seen = {p['source']: p['his'] for p in json.load(open(os.path.expanduser('~/.cache/owyn-ai/overlay/eyes.json')))}
    cams, k = photo_cameras(share, d, job, A.T), [i for i, n in enumerate(job['names']) if n in seen]
    np.savez_compressed(f'{share}/{OUT}/marks-in.npz', names=['ours', 'gnm'], ours_V=np.concatenate(o), ours_F=np.concatenate(of), ours_C=np.concatenate(oc),
                        gnm_V=np.c_[V, np.ones(len(V))] @ A, gnm_F=np.concatenate(F), gnm_C=np.concatenate(grey), M=M, eyes=q.eyes, cams_all=cams, lens_all=d['K'], photos=job['names'], cams=cams[k], lens=d['K'][k], his=np.array([seen[job['names'][i]] for i in k])[:, :468], fit=fit, head=name)
    C.report(head, {'GNM': q}, signed=True)


# what g1 keeps of our head, and where his own landmarks put it (mm; docs/art/pipeline.md, head-owyn-g1): mouth with the foot of the nose, chin
MOUTH, CHIN = np.array([0, -3., 0]), np.array([0, -4., 0])
LIPS = {61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 146, 91, 181, 84, 17, 314, 405, 321, 375, 78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 95, 88, 178, 87, 14, 317, 402, 318, 324}
LOWER = {146, 91, 181, 84, 17, 314, 405, 321, 375, 95, 88, 178, 87, 14, 317, 402, 318, 324}


class Target:
    """GNM's outer skin as points with normals; its lips apart, so that no upper lip is laid on a lower one"""
    def __init__(self, i, model):
        V, skin = i['gnm_V'], model['group_skin_exterior'] > .5
        sock = model['group_mouth_sock'] > .5
        F = model['faces']
        F = F[(skin & ~sock)[F].all(1)]
        self.V, self.F = V, F
        m = trimesh.Trimesh(V, F, process=False)
        p, f = trimesh.sample.sample_surface(m, 700000, seed=1)
        b = trimesh.triangles.points_to_barycentric(m.triangles[f], p)
        vn = np.asarray(m.vertex_normals)
        n = np.einsum('ij,ijk->ik', b, vn[F[f]])
        self.P, self.N = p, n / np.linalg.norm(n, axis=1, keepdims=True)
        lip = np.where((model['group_upper_lip'] > .5)[F[f]].any(1), 1, np.where((model['group_lower_lip'] > .5)[F[f]].any(1), 2, 0))
        self.lip = lip


def solve(h, V0, T, use, pins, hold, side, plan):
    """our vertices laid on T. use: 0-1, how far a vertex follows the surface; pins: (three vertices, weights, place, weight); hold: (vertex weights, places):
    what has to end up at a place of its own; side: 1 upper lip, 2 lower lip, 0 the rest (per vertex)"""
    import scipy.sparse as sp
    import scipy.sparse.linalg as spl
    from scipy.spatial import cKDTree
    n, V = h.n, V0.copy()
    lap = sp.kron(h.bend, sp.eye(3)).tocsc()
    trees = {k: (lambda m: (cKDTree(T.P[m]), T.P[m], T.N[m]))({0: np.ones(len(T.P), bool), 1: T.lip != 2, 2: T.lip != 1}[k]) for k in (0, 1, 2)}
    P = sp.csr_matrix((np.concatenate([p[1] for p in pins]), (np.repeat(np.arange(len(pins)), 3), np.concatenate([p[0] for p in pins]))), (len(pins), n))
    to, pw = np.array([p[2] for p in pins]), np.array([p[3] for p in pins])
    for stiff, reach, much in plan:
        N = normals(V, h.T)
        q, qn, w = np.zeros_like(V), np.zeros_like(V), np.zeros(n)
        for k, (t, TP, TN) in trees.items():
            a = np.flatnonzero((side == k) & (use > 0))
            d, j = t.query(V[a], k=24)
            ok = (TN[j] * N[a][:, None]).sum(-1) > .5
            b = np.argmax(ok, 1)
            r = np.arange(len(a))
            q[a], qn[a] = TP[j[r, b]], TN[j[r, b]]
            w[a] = use[a] * ok.any(1) * (d[r, b] < reach)
        r = ((q - V) * qn).sum(1)
        w = w / (1 + (r / (reach / 2)) ** 2)
        goal = V - V0 + r[:, None] * qn
        B = (qn[:, :, None] * qn[:, None, :] + .02 * np.eye(3)) * w[:, None, None] + 1e-5 * np.eye(3)
        b = np.einsum('nij,nj->ni', (qn[:, :, None] * qn[:, None, :] + .02 * np.eye(3)) * w[:, None, None], goal)
        B = B + hold[0][:, None, None] * np.eye(3)
        b = b + hold[0][:, None] * (hold[1] - V0)
        off = np.linalg.norm(P @ V - to, axis=1)
        W = sp.diags(pw * much / (1 + (off / 2.5) ** 2))
        A = sp.bsr_matrix((B, np.arange(n), np.arange(n + 1)), (3 * n, 3 * n)).tocsc() + stiff * lap + sp.kron(P.T @ W @ P, sp.eye(3)).tocsc()
        V = V0 + spl.spsolve(A, (b + P.T @ W @ (to - P @ V0)).ravel()).reshape(n, 3)
    return V


def follow(h, V0, D, sure):
    """what nobody sees (the mouth's and nostrils' inside, behind the lids) goes along with the skin nearest to it in space, so it can't fold"""
    from scipy.spatial import cKDTree
    a = np.flatnonzero(sure > .5)
    d, j = cKDTree(V0[a]).query(V0, k=60)
    w = np.exp(-(d / np.maximum(d[:, 10:11], 2.5)) ** 2) + 1e-12
    near = (D[a][j] * w[..., None]).sum(1) / w.sum(1, keepdims=True)
    k = smooth(.1, .6, h.relax(sure, 1))[:, None]
    return h.relax(near, 4) * (1 - k) + D * k


def unfold(h, V0, V):
    """evens the movement out where a triangle turned over, a little wider each time"""
    for turn_ in range(25):
        n0, n1 = (np.cross(W[h.T[:, 1]] - W[h.T[:, 0]], W[h.T[:, 2]] - W[h.T[:, 0]]) for W in (V0, V))
        bad = np.zeros(h.n)
        bad[h.T[(n0 * n1).sum(1) < .05 * (n0 ** 2).sum(1)]] = 1
        if not bad.any():
            break
        w = np.clip(h.relax(bad, 3 + turn_ // 4) * 3, 0, 1)[:, None]
        V = V0 + (V - V0) * (1 - w) + h.relax(V - V0, 4) * w
    return V


def lids(h, V0, V, eyes):
    """each eyeball goes with its lids; then no lid stands nearer to it than before"""
    by, most, V = [], 0., V.copy()
    for c, r in eyes:
        g = np.linalg.norm(V0 - c, axis=1) - r
        ring = (g < 1.5) & (V0[:, 2] > c[2] + 4)
        b = (V - V0)[ring].mean(0)
        by.append(b)
    across = np.mean([b[0] for b in by])                        # as far apart as before: GNM's eyeballs are, and he chose it
    for (c, r), b in zip(eyes, by):
        g = np.linalg.norm(V0 - c, axis=1) - r
        b[0] = across
        for _ in range(3):
            w = V - c - b
            d = np.linalg.norm(w, axis=1)
            need = r + np.minimum(g, .45)
            bad = (g < 6) & (d < need)
            push = np.where(bad, need - d, 0)
            most = max(most, push.max())
            V = V + h.relax(w / d[:, None] * push[:, None], 0)
    return most, np.array(by), V


# keys made to end on something: they have to end on it on the new face as well
SHUT = ('eyeBlinkLeft', 'eyeBlinkRight')
TOUCH = ('mouthClose', 'lipClosed', 'lipSeal', 'lipTuck', 'lipBite', 'lipCover', 'lipRollUpper', 'lipRollLower', 'mouthRollUpper', 'mouthRollLower', 'viseme_PP', 'viseme_FF')


def keys(h, V0, V, sure, eyes, old, full):
    """every key's movement, turned as the skin under it turned; the ones that end on something end where the face around that place went"""
    from scipy.spatial import cKDTree
    from rebuild import rotations
    a = np.flatnonzero(sure > .5)
    t, D = cKDTree(V0[a]), V - V0

    def field(p):
        d, j = t.query(p, k=24)
        w = np.exp(-(d / 2.5) ** 2) + 1e-9
        return (D[a][j] * w[..., None]).sum(1) / w.sum(1, keepdims=True)
    R, here, out = rotations(V0, V, h.T, h.mean), field(V0), {}
    for k, v in h.K.items():
        m = np.linalg.norm(v, axis=1)
        q = np.einsum('nij,nj->ni', R, v)
        if k in SHUT or (full and k in TOUCH):
            q = v + (field(V0 + v) - here) * smooth(.3, 2, m)[:, None]
        for (c, r), (c0, r0) in zip(eyes, old):                # as far from the eyeball as b20's lid was in this key
            g0 = np.linalg.norm(V0 + v - c0, axis=1) - r0
            w = V + q - c
            d = np.linalg.norm(w, axis=1)
            bad = (m > .05) & (g0 < 3) & (d < r + np.minimum(g0, .45)) & (V0[:, 2] > c0[2])
            q[bad] += w[bad] * ((r + np.minimum(g0, .45))[bad] / d[bad] - 1)[:, None]
        q[m == 0] = 0
        out[k] = q
    return out


def normals(V, T):
    n, f = np.zeros_like(V), np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
    for i in range(3):
        np.add.at(n, T[:, i], f)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


PLAN = [(300, 14, .5), (100, 12, .5), (30, 10, .3), (10, 8, .2), (3, 6, .1), (1, 5, .1), (.5, 4, .05), (.25, 4, .05), (.15, 3, .05), (.15, 3, .03), (.15, 3, .03)]
# mm areas of the report: compare.py's, and what only the full wrap touches
REGIONS = {**C.AREAS, 'under the jaw': (0, 50, -125, -106), 'temples': (50, 75, -20, 30)}


def visible(g):
    """our skin a camera going round would see, hair aside"""
    from dryrun import in_view
    V, F, at = [], [], 0
    for k in ('head', 'eye-L', 'eye-R', 'teeth-upper', 'teeth-lower', 'tongue'):
        V.append(g[k]['P'])
        F.append(g[k]['F'] + at)
        at += len(V[-1])
    h = Head(g['head']['P'], g['head']['F'], g['head']['K'])
    return h, in_view(trimesh.Trimesh(np.concatenate(V), np.concatenate(F), process=False), h.V, h.N, off=.5).astype(float)


def wrap(share):
    D = f'{share}/{OUT}'
    i, m = np.load(f'{D}/marks-in.npz'), np.load(f'{D}/marks.npz')
    model = np.load(f'{share}/source/gnm/out/model.npz')
    g = ours(share, str(i['head']))
    h, use0 = visible(g)
    T = Target(i, model)
    V0, X, Y, Z = h.V, *h.V.T
    A = np.abs(X)
    eyes = [(g[k]['P'].mean(0), float(np.linalg.norm(g[k]['P'] - g[k]['P'].mean(0), axis=1).mean())) for k in ('eye-L', 'eye-R')]
    gap = np.min([np.linalg.norm(V0 - c, axis=1) - r for c, r in eyes], 0)
    use0 = np.clip(h.relax(use0, 2) * 1.6 - .6, 0, 1) * use0 * smooth(.9, 1.6, gap)        # not the wet edge of the lids
    # the nostrils' rims are cut finer than GNM's: they go along with the nose round them
    e = np.concatenate([h.T[:, [0, 1]], h.T[:, [1, 2]], h.T[:, [2, 0]]])
    fine = np.bincount(e[:, 0], np.linalg.norm(V0[e[:, 0]] - V0[e[:, 1]], axis=1), h.n) / np.maximum(np.bincount(e[:, 0], minlength=h.n), 1)
    rim = (fine < 1.3) & (A < 17) & (Y < -32) & (Y > -53) & (Z > 8)
    use0 = use0 * (1 - np.clip(h.relax(rim.astype(float), 2) * 2, 0, 1))
    jaw = -h.K['jawOpen'][:, 1]
    low = smooth(.12, .5, jaw / jaw.max())
    on = np.linalg.norm(h.K['lipClosed'], axis=1) > .2
    up, lo = np.flatnonzero(on & (low < .35)), np.flatnonzero(on & (low >= .35))
    d = np.linalg.norm(V0[up][:, None] - V0[lo][None], axis=2)
    seam = V0[np.r_[up[d.min(1) < 1.3], lo[d.min(0) < 1.3]]]
    ys, xc = float(np.median(seam[:, 1])), float(np.abs(seam[:, 0]).max())
    inside = (use0 < .5) & (A < 40) & (Y < -46) & (Y > -95) & (Z < 20)
    back = np.maximum(smooth(-45, -75, Z), smooth(48, 68, Y))     # ears, skull under the hair: ours
    throat = smooth(-112, -128, Y)
    mouth = (1 - smooth(13, 21, np.hypot(np.maximum(A - 12, 0), (Y - ys - 1) * np.where(Y > ys, 1.25, .9)))) * (Z > -30)
    beard = smooth(-62, -84, Y) * (1 - smooth(22, 48, A)) * smooth(-35, -12, Z)          # chin and the front of the jaw; its sides are no better in b20 than in GNM
    side = np.where((low > .5) & on, 2, np.where(on, 1, 0))
    ids = [k for k in range(468) if np.isfinite(m['ours'][k, 0]) and np.isfinite(m['gnm'][k, 0])]
    from dryrun import OVAL, on_mesh
    F, B, far = on_mesh(trimesh.Trimesh(V0, h.T, process=False), m['ours'][ids])
    res = {}
    for name in ('g1', 'g1-full'):
        full = name == 'g1-full'
        keep = np.zeros(len(V0)) if full else np.maximum(mouth, beard)
        use = use0 * (1 - back) * (1 - throat) * (1 - keep)
        pins = []
        for k, i_ in enumerate(ids):
            at = V0[F[k]].T @ B[k]
            if far[k] > 3 or i_ in OVAL or (at[2] < -25) or (not full and (F[k][0] >= 0) and keep[F[k]].max() > .05):
                continue
            goal = at + m['gnm'][i_] - m['ours'][i_]
            pins.append((F[k], B[k], goal, 3. if i_ in LIPS else 1.))
        hold, place_ = np.maximum(back, throat) * .05, V0.copy()
        if not full:
            t = smooth(ys - 8, ys - 38, Y)[:, None]
            place_ = V0 + (MOUTH * (1 - t) + CHIN * t) * (1 - throat)[:, None] * (1 - back)[:, None]
            hold = np.maximum(hold, keep ** 3 * np.where(mouth > .5, 2., .2))
        V = solve(h, V0, T, use, pins, (hold, place_), side if full else np.zeros(len(V0), int), PLAN)
        sure = np.maximum(use, np.clip(hold * 20, 0, 1))
        V = unfold(h, V0, V0 + follow(h, V0, V - V0, sure))
        shut, by, V = lids(h, V0, V, eyes)
        K = keys(h, V0, V, sure, [(c + b, r) for (c, r), b in zip(eyes, by)], eyes, full)
        lips = (V - V0)[np.r_[up, lo]]
        teeth = np.median(lips, 0) * [0, 1, 1]
        print(f'\n{name}: eyeballs moved {by.round(1).tolist()}, {np.linalg.norm(eyes[0][0] + by[0] - eyes[1][0] - by[1]):.3f} mm apart; teeth and tongue {teeth.round(1).tolist()}; lids pushed out up to {shut:.2f}')
        a, b = V0[up], V0[lo]
        j = np.linalg.norm(a[:, None] - b[None], axis=2)
        k = np.flatnonzero(j.min(1) < 1.3)
        q = j.argmin(1)[k]
        print(f'  lips at their line, lower to upper, mm: was {np.median((a[k] - b[q])[:, 1]):.2f}, is {np.median((V[up][k] - V[lo][q])[:, 1]):.2f} (5 / 95 %: {np.percentile((V[up][k] - V[lo][q])[:, 1] - (a[k] - b[q])[:, 1], [5, 95]).round(2).tolist()})')
        res |= {f'{name}_eyes': by, f'{name}_teeth': teeth, f'{name}_K': np.stack([K[k] for k in K]).astype(np.float32), 'names': np.array(list(K))}
        res[name] = V
        res[name + '_use'] = use
        say(name, h, V0, V, T, use)
    np.savez_compressed(f'{D}/wrap.npz', rest=V0, T=h.T, old_eyes=np.array([c for c, _ in eyes]), **res)


def say(name, h, V0, V, T, use):
    """per area: how far it stands from GNM's surface (+: in front) and how far it moved"""
    f = C.Face(V, h.T)
    # across the surface, from places all over ours to GNM's own triangles
    v = np.flatnonzero(use > .9) if name == 'g1-full' else np.flatnonzero(h.front)
    p, n = V[v], normals(V, h.T)[v]
    m = trimesh.Trimesh(T.V, T.F, process=False)
    q, _, t = trimesh.proximity.closest_point(m, p)
    ok = (m.face_normals[t] * n).sum(1) > .5
    d = np.where(ok, ((p - q) * n).sum(1), np.nan)
    print(f'\n{name}: mm in front of GNM\'s surface, median / 90 % / mean in front; then how far b20\'s skin there moved, median (x, y, z)')
    for a, (x0, x1, y0, y1) in REGIONS.items():
        k = (np.abs(p[:, 0]) >= x0) & (np.abs(p[:, 0]) <= x1) & (p[:, 1] >= y0) & (p[:, 1] <= y1) & np.isfinite(d)
        v = (np.abs(V0[:, 0]) >= x0) & (np.abs(V0[:, 0]) <= x1) & (V0[:, 1] >= y0) & (V0[:, 1] <= y1) & h.front
        m = V[v] - V0[v]
        print(f'  {a:14s} {np.median(np.abs(d[k])):5.2f} /{np.percentile(np.abs(d[k]), 90):5.2f} /{d[k].mean():+5.2f}     {np.median(np.linalg.norm(m, axis=1)):4.1f} ({np.median(m[:, 0] * np.sign(V0[v, 0])):+.1f} {np.median(m[:, 1]):+.1f} {np.median(m[:, 2]):+.1f})')
    n0, n1 = (np.cross(W[h.T[:, 1]] - W[h.T[:, 0]], W[h.T[:, 2]] - W[h.T[:, 0]]) for W in (V0, V))
    flip = (n0 * n1).sum(1) < 0
    c = V0[h.T[flip]].mean(1)
    seen = h.front[h.T[flip]].all(1)
    print(f'  triangles turned over: {flip.sum()}, {seen.sum()} of them in sight (at {c[seen].round(0).tolist()[:8]}); hidden ones at {c[~seen].round(0).tolist()[:5]}; '
          f'stretch of edges, 1 / 99 %: {np.quantile(stretch(V0, V, h.T), [.01, .99]).round(2).tolist()}')


def stretch(V0, V, T):
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]]])
    l = lambda W: np.linalg.norm(W[e[:, 0]] - W[e[:, 1]], axis=1)
    return l(V) / np.maximum(l(V0), 1e-6)


if __name__ == '__main__':
    a = sys.argv[1:]
    if a and a[0] == 'place' and len(a) == 3:
        place(*a[1:])
    elif a and a[0] == 'again' and len(a) == 2:
        D = f'{a[1]}/{OUT}/'
        m, i = np.load(D + 'marks.npz'), np.load(D + 'marks-in.npz')
        back = np.linalg.inv(i['M'])
        x, y = m['gnm'][ANCHORS] @ back[:3, :3].T + back[:3, 3], m['ours'][ANCHORS]
        k = np.isfinite(x[:, 0]) & np.isfinite(y[:, 0])
        place(a[1], str(i['fit']), marks=(x[k], y[k]))
    elif a and a[0] == 'fit' and len(a) == 2:
        wrap(a[1])
    else:
        sys.exit(__doc__)
