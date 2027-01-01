"""The head v2 pipeline against a face whose shape is known (docs/art/head-v2-dryrun.md). Reads synth.py's truth and what the art PC made of
its photos; prints how far each stage is off, in mm.

  python dryrun.py scan <folder> <name> [<surface.ply> ...]    cameras, scale and surface of one set of photos
  python dryrun.py passes <folder> <name> <name>               how far two scans agree, as a real capture can check it
  python dryrun.py fit <folder> <name>                         our mesh on that scan; writes fit-<name>.npz
  python dryrun.py keys <folder> <name> <expression> [...]     held expressions as key amounts and new keys, starting from fit-<name>.npz
  python dryrun.py --self-test

<folder>: truth.npz, jobs.json, img/<name>/*.jpg, rec/<name>/{sparse/*.bin, *.ply}, lm/<name>.json (landmarks.py; also lm/template.json).
"""
import json, os, sys, time
import numpy as np
import trimesh
from scipy.spatial import cKDTree
from rebuild import *
from depth_fit import Head

LIP = {61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 146, 91, 181, 84, 17, 314, 405, 321, 375, 78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 95, 88, 178, 87, 14, 317, 402, 318, 324}
OVAL = {10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109}


def truths(folder):
    return np.load(os.path.join(folder, 'truth.npz'))


def parts(t, shape):
    get = (lambda n: t[f'{n}_P']) if shape == 'template' else (lambda n: t[f'{shape}/{n}'])
    V, F, at = [], [], 0
    for n in ('head', 'eye-L', 'eye-R', 'teeth-upper', 'teeth-lower', 'tongue'):
        V.append(get(n))
        F.append(t[f'{n}_F'] + at)
        at += len(V[-1])
    return trimesh.Trimesh(np.concatenate(V), np.concatenate(F), process=False)


def in_view(mesh, P, N, least=4, off=.05):
    """which points a camera walking round could see from at least `least` of 60 places"""
    a, e = np.meshgrid(np.radians(np.arange(0, 360, 18)), np.radians([-28, 0, 28]))
    D = np.stack([np.sin(a) * np.cos(e), np.sin(e), np.cos(a) * np.cos(e)], -1).reshape(-1, 3)
    n = np.zeros(len(P))
    for d in D:
        g = np.where(N @ d > .25)[0]
        n[g[~mesh.ray.intersects_any(P[g] + N[g] * off, np.tile(d, (len(g), 1)))]] += 1
    return n >= least


def areas(q, cap):
    """q: places on the head we start from (face mm)"""
    x, y, z = np.abs(q[:, 0]), q[:, 1], q[:, 2]
    lid = np.hypot(x - 30, y) < 17
    lip = (x < 28) & (np.abs(y + 67) < 9) & (z > -10)
    nose = (x < 18) & (y > -50) & (y < -4) & (z > -15) & ~lid
    ear = (x > 64) & (z < -45) & (y > -50) & (y < 40)
    neck = y < -118 + np.clip(-z, 0, 60) * .5
    hat = cap > .5
    skin = ~(lid | lip | nose | ear | neck | hat) & (z > -80)
    return {'bare skin': skin | nose, 'forehead': skin & (y > 14), 'cheeks': skin & (np.abs(y + 28) < 27) & (z > -60), 'nose': nose, 'jaw and chin': skin & (y < -76),
            'lids': lid & (z > -25), 'lips': lip, 'ears': ear, 'cap': hat}


def samples(t, shape, n=120000):
    """points on the true surface: place, normal, place on the start head, cap"""
    F = t['head_F']
    m = trimesh.Trimesh(t[f'{shape}/head'], F, process=False)
    p, f = trimesh.sample.sample_surface(m, n, seed=1)
    b = trimesh.triangles.points_to_barycentric(m.triangles[f], p)
    on = lambda A: np.einsum('ij,ij...->i...', b, A[F[f]])
    N = m.face_normals[f]
    ok = in_view(parts(t, shape), p, N)
    return p[ok], N[ok], on(t['head_P'])[ok], on(t['cap'])[ok]


def gap(P, N, Q, QN, far=5.):
    """how far the surface Q stands in front of (+) or behind the points P, mm; nan where there is none"""
    d, j = cKDTree(Q).query(P, k=6)
    face = (QN[j] * N[:, None]).sum(-1) > .5
    k = np.argmax(face, 1)
    i = np.arange(len(P))
    r = ((Q[j[i, k]] - P) * QN[j[i, k]]).sum(1)
    return np.where(face.any(1) & (d[i, k] < far) & (np.linalg.norm(Q[j[i, k]] - P - r[:, None] * N, axis=1) < 1.5), r, np.nan)


def table(rows, where, title, covered=False):
    print(f'{title:24s}' + ''.join(f'{c:>12s}' for c in rows))
    for a, m in where.items():
        line = ''
        for v in rows.values():
            x = np.abs(v[m])
            g = np.isfinite(x)
            line += f'{np.median(x[g]):6.2f}/{np.percentile(x[g], 95):5.2f}' if g.sum() > 5 else ' ' * 11 + '-'
        got = np.mean([np.isfinite(v[m]).mean() for v in rows.values()])
        print(f'  {a:22s}{line}' + f'   {got * 100:3.0f} % covered' * covered)


def load_scan(folder, name, ply=None):
    """(cameras scaled to mm by the scale bar, corners, points, normals), and what the scale says"""
    r = os.path.join(folder, 'rec', name)
    cams = cameras(os.path.join(r, 'sparse'))
    c = os.path.join(r, 'corners.npz')
    if os.path.exists(c):
        z = np.load(c)
        corners = {tuple(k): (p, e, int(n)) for k, p, e, n in zip(z['k'], z['p'], z['e'], z['n'])}
    else:
        corners = markers(os.path.join(folder, 'img', name), cams)
        np.savez(c, k=[k for k in corners], p=[v[0] for v in corners.values()], e=[v[1] for v in corners.values()], n=[v[2] for v in corners.values()])
    at = dict(zip(truths(folder)['ids'].tolist(), truths(folder)['sheets'][:, 4, 4]))
    sc = scale(corners, (60, 61, np.linalg.norm(at[60] - at[61])))
    s = next(iter(sc.values()))[0]
    cams = {n: (K, k, np.column_stack([M[:, :3], M[:, 3] * s])) for n, (K, k, M) in cams.items()}
    corners = {k: (p * s, e, n) for k, (p, e, n) in corners.items()}
    Q = surface(os.path.join(r, ply or 'fused.ply'))
    return cams, corners, (Q[0] * s, Q[1]), sc


def centres(cams):
    return {n: -M[:, :3].T @ M[:, 3] for n, (_, _, M) in cams.items()}


def printed(t, i, k):
    """where corner k of marker i truly is"""
    G = t['sheets'][t['ids'].tolist().index(i)]
    r, c = 4 + np.array([(-1, -1), (-1, 1), (1, 1), (1, -1)][k]) * MARKER / 28 * 4
    a, b = int(r), int(c)
    return (1 - r + a) * ((1 - c + b) * G[a, b] + (c - b) * G[a, b + 1]) + (r - a) * ((1 - c + b) * G[a + 1, b] + (c - b) * G[a + 1, b + 1])


def scan(folder, name, *plys):
    t = truths(folder)
    job = json.load(open(os.path.join(folder, 'jobs.json')))[name.split('.')[0]]
    P, N, at, cap = samples(t, job['shape'])
    where, rows = areas(at, cap), {}
    for ply in plys or ('fused.ply',):
        cams, corners, (Q, QN), sc = load_scan(folder, name, ply)
        c = centres(cams)
        names = sorted(c)
        true = {f'{i:03d}.jpg': np.array(M) for i, M in enumerate(job['cams'])}
        eyes = np.array([-true[n][:, :3].T @ true[n][:, 3] for n in names])
        M, e = robust(np.array([c[n] for n in names]), eyes)
        ks = list(corners)
        s = np.cbrt(np.linalg.det(similarity(np.array([corners[k][0] for k in ks]), np.array([printed(t, *k) for k in ks]))[:3, :3]))
        if not rows:
            K, k1, _ = cams[names[0]]
            f = job['lens'] / job['sensor'] * job['size'][1]
            print(f'{name}: {len(cams)} of {len(job["cams"])} photos placed; camera places off by {np.median(e):.2f} mm (median); focal length off by {(K[0, 0] / f - 1) * 100:+.2f} %, k1 {k1:+.4f}')
            print('  scale off by', ', '.join(f'{v[0] / sc["bar"][0] / s * 100 - 100:+.2f} % from the {k}' for k, v in sc.items()), f'; corners fit to {np.median([v[1] for v in corners.values()]):.2f} px')
        sub = where['bare skin']
        A = robust(np.array([c[n] for n in names]), eyes, scale=False)[0]          # at the scale the markers gave
        A = np.linalg.inv(settle(P[sub][::7], N[sub][::7], *place_near((Q, QN), A), times=40)) @ A
        Q2, N2 = place_near((Q, QN), A)
        rows[ply] = gap(P, N, Q2, N2)
        print(f'  {ply}: {len(Q)} points')
    table(rows, where, 'surface, mm (50 %/95 %)', True)


def place_near(scan_, M):
    return move(M, scan_[0]), turn_normals(M, scan_[1])


def on_mesh(mesh, q):
    """nearest place on a mesh: (three vertices, weights, distance)"""
    p, d, f = trimesh.proximity.closest_point(mesh, q)
    return mesh.faces[f], trimesh.triangles.points_to_barycentric(mesh.triangles[f], p), d


def marks_3d(folder, name, cams):
    """the face detector's landmarks in space, from the photos within 45 degrees of the front"""
    L = json.load(open(os.path.join(folder, 'lm', name + '.json')))
    seen = {}
    for n, lm in L.items():
        if n in cams:
            for i, p in enumerate(lm):
                seen.setdefault(i, {})[n] = p
    # which photos are frontal: the landmarks' own plane says so
    first = triangulate({i: seen[i] for i in (10, 152, 234, 454, 4) if i in seen}, cams, within=40)
    x, y = first[454][0] - first[234][0], first[10][0] - first[152][0]
    n = np.cross(x, y)
    n /= np.linalg.norm(n)
    good = {k for k, (_, _, M) in cams.items() if k in L and -(M[2, :3] @ n) > .74 and np.linalg.norm(-M[:, :3].T @ M[:, 3] - first[4][0]) > 450}
    return triangulate({i: {k: p for k, p in s.items() if k in good} for i, s in seen.items()}, cams, within=8)


def start_head(folder, t):
    """the head we start from: Head, which vertices a scan can place, its landmarks as places on its triangles"""
    K = dict(np.load(os.path.join(folder, 'keys.npz')))
    h = Head(t['head_P'], t['head_F'], K)
    use = in_view(parts(t, 'template'), h.V, h.N, off=.6).astype(float)
    eyes = np.min([np.linalg.norm(h.V - t[f'{e}_P'].mean(0), axis=1) for e in ('eye-L', 'eye-R')], 0)
    use[(eyes < 14.5)] = 0                            # the wet edge and what lies behind it
    use = np.clip(h.relax(use, 2) * 1.6 - .6, 0, 1) * use
    job = json.load(open(os.path.join(folder, 'jobs.json')))['template']
    f = job['lens'] / job['sensor'] * job['size'][1]
    k = np.array([[f, 0, job['size'][0] / 2], [0, f, job['size'][1] / 2], [0, 0, 1]])
    cams = {f'{i:03d}.jpg': (k, 0., np.array(M)) for i, M in enumerate(job['cams'])}
    lm = marks_3d(folder, 'template', cams)
    return h, use, lm


def pins_of(h, own, his):
    """landmarks as pins: (vertices, weights, his place, weight)"""
    ids = [i for i in range(468) if i in own and i in his and i not in OVAL]
    F, B, d = on_mesh(trimesh.Trimesh(h.V, h.T, process=False), np.array([own[i][0] for i in ids]))
    return ids, [(F[k], B[k], his[i][0], 1. / (1 + (his[i][1] / 3) ** 2) * (.6 if i in LIP else 1)) for k, i in enumerate(ids) if d[k] < 4]


def fit(folder, name):
    t = truths(folder)
    h, use, own = start_head(folder, t)
    cams, corners, S, _ = load_scan(folder, name)
    his = marks_3d(folder, name, cams)
    t0 = time.time()
    _, pins = pins_of(h, own, his)
    a = np.array([(h.V[v] * b[:, None]).sum(0) for v, b, _, _ in pins])
    M, e = robust(a, np.array([p[2] for p in pins]))
    print(f'{name}: {len(pins)} landmarks agree to {np.median(e):.1f} mm (median) after placing')
    V0 = move(M, h.V)
    G = settle(V0[use > .9], turn_normals(M, h.N)[use > .9], *S, scale=True, far=8)
    V0 = move(G, V0)
    V = Fitter(h, use)(V0, S, pins, ROUGH + FINE)
    s0 = np.cbrt(np.linalg.det((G @ M)[:3, :3]))
    print(f'  size found: {(s0 - 1) * 100:+.1f} %; fit took {time.time() - t0:.0f} s')
    eyes = {}
    for e, ring in (('eye-L', range(473, 478)), ('eye-R', range(468, 473))):
        if all(i in his and i in own for i in ring):
            eyes[e] = np.mean([his[i][0] for i in ring], 0) + (G @ M)[:3, :3] @ (t[f'{e}_P'].mean(0) - np.mean([own[i][0] for i in ring], 0))
    np.savez(os.path.join(folder, f'fit-{name}.npz'), V=V, V0=V0, **eyes)
    # against the truth: put the scan's place over the true one by the bare skin
    truth = t['rest/head']
    where = areas(h.V, t['cap'])
    sk = where['bare skin'] & (use > .9)
    P, N, *_ = samples(t, 'rest')
    norm = Fitter(h, use).normals

    def over(V):                                   # laid on the true face by the skin, as a whole
        B = similarity(V[sk], truth[sk], scale=False)
        return settle(move(B, V)[sk], turn_normals(B, norm(V))[sk], P, N, far=8) @ B
    A, A0 = over(V), over(V0)
    d, d0 = move(A, V) - truth, move(A0, V0) - truth
    across = lambda q: np.where(use > .5, gap(truth + q, norm(truth + q), P, N), np.nan)
    whole = lambda q: np.where(use > .5, np.linalg.norm(q, axis=1), np.nan)
    table({'before': across(d0), 'same point': whole(d0), 'fitted': across(d), 'same point ': whole(d)}, where, 'mesh, mm (50 %/95 %)')
    hid = (use < .5) & (h.V[:, 2] > -40)
    print(f'  hidden (mouth, nostrils, behind lids): {np.median(np.linalg.norm(d[hid], axis=1)):.2f}/{np.percentile(np.linalg.norm(d[hid], axis=1), 95):.2f}')
    for e, p in eyes.items():
        print(f'  {e} middle off by', np.round(move(A, p[None])[0] - t[f'rest/{e}'].mean(0), 2))


def passes(folder, a, b):
    t = truths(folder)
    sa, sb = load_scan(folder, a), load_scan(folder, b)
    ks = sorted(set(sa[1]) & set(sb[1]))
    M, e = robust(np.array([sb[1][k][0] for k in ks if k[0] < 60]), np.array([sa[1][k][0] for k in ks if k[0] < 60]), scale=False)
    print(f'{a} and {b}: cap markers agree to {np.median(e):.2f} mm; size differs by {(np.cbrt(np.linalg.det(similarity(np.array([sb[1][k][0] for k in ks]), np.array([sa[1][k][0] for k in ks]))[:3, :3])) - 1) * 100:+.2f} %')
    f = np.load(os.path.join(folder, f'fit-{a}.npz'))['V']
    h = Head(t['head_P'], t['head_F'], {})
    ok = in_view(parts(t, 'template'), h.V, h.N, off=.6)
    N = Fitter(h, np.ones(h.n)).normals(f)
    B = place_near(sb[2], M)
    g = settle(B[0][::9], B[1][::9], *sa[2], times=20, far=2)
    rows = {'by markers': gap(f, N, *B) - gap(f, N, *sa[2]), 'by skin': gap(f, N, *place_near(B, g)) - gap(f, N, *sa[2])}
    table({k: np.where(ok, v, np.nan) for k, v in rows.items()}, areas(h.V, t['cap']), 'between passes, mm')


SPEECH = 'jawOpen mouthPucker mouthFunnel mouthClose mouthSmileLeft mouthSmileRight mouthUpperUpLeft mouthUpperUpRight mouthLowerDownLeft mouthLowerDownRight mouthStretchLeft mouthStretchRight mouthFrownLeft mouthFrownRight mouthPressLeft mouthPressRight mouthShrugUpper mouthShrugLower mouthDimpleLeft mouthDimpleRight cheekSquintLeft cheekSquintRight cheekPuff noseSneerLeft noseSneerRight browInnerUp browOuterUpLeft browOuterUpRight browDownLeft browDownRight eyeWideLeft eyeWideRight eyeSquintLeft eyeSquintRight eyeBlinkLeft eyeBlinkRight jawForward jawLeft jawRight mouthLeft mouthRight'.split()


def keys(folder, name, *names):
    t = truths(folder)
    h, use, own = start_head(folder, t)
    z = np.load(os.path.join(folder, f'fit-{name}.npz'))
    V, V0 = z['V'], z['V0']
    base = load_scan(folder, name)
    lm0 = marks_3d(folder, name, base[0])
    R = rotations(V0, V, h.T, h.mean)
    T0 = similarity(h.V, V0)[:3, :3]
    K = {k: np.einsum('nij,nj->ni', R, v @ T0.T) for k, v in h.K.items()}
    K['_rest'] = V
    ks = [k for k in SPEECH if k in K]
    truth, where = t['rest/head'], areas(h.V, t['cap'])
    sk = where['bare skin'] & (use > .9)
    A = similarity(V[sk], truth[sk], scale=False)
    fitter, seen, got = Fitter(h, use), [], {}
    front = (use > .5) & (h.V[:, 2] > -60) & (t['cap'] < .5) & (h.V[:, 1] > -118)
    for e in names:
        t0 = time.time()
        cams, corners, S, _ = load_scan(folder, 'sweep-' + e)
        kk = [k for k in corners if k in base[1] and k[0] < 60]
        M, er = robust(np.array([corners[k][0] for k in kk]), np.array([base[1][k][0] for k in kk]), scale=False)
        S = place_near(S, M)
        lm = {i: (move(M, p[None])[0], r, n) for i, (p, r, n) in marks_3d(folder, 'sweep-' + e, cams).items()}
        cams = {n: (K_, k1, C @ np.linalg.inv(M)) for n, (K_, k1, C) in cams.items()}
        photos = (os.path.join(folder, 'img', name), base[0], base[2]), (os.path.join(folder, 'img', 'sweep-' + e), cams, S)
        skin = trimesh.Trimesh(V, h.T, process=False)
        # the same detector's landmarks at rest take its habits out of the movement
        ids = [i for i in lm if i in lm0 and i < 468]
        F, B, _ = on_mesh(skin, np.array([lm0[i][0] for i in ids]))
        marks = [(F[k], B[k], (V[F[k]] * B[k][:, None]).sum(0) + lm[i][0] - lm0[i][0], .05 if i in OVAL else .15) for k, i in enumerate(ids)]
        W = None
        for _ in range(3):                                # the second and third time it knows where to look
            def moved(q):
                f, w, _ = on_mesh(skin, q)
                return q + np.einsum('pkc,pk->pc', (W - V)[f], w)
            spots = thin(*tracks(*photos, guess=moved if W is not None else None))
            F, B, far = on_mesh(skin, spots[0])
            pins = [(F[k], B[k], (V[F[k]] * B[k][:, None]).sum(0) + spots[1][k] - spots[0][k], 1.) for k in np.where(far < 1.5)[0]]
            followed = len(pins)
            pins += marks
            ix, bw = np.array([p[0] for p in pins]), np.array([p[1] for p in pins])
            at = lambda D: np.einsum('pkc,pk->pc', D[ix], bw)
            if W is None:                                 # first the keys alone
                a, _ = amounts(np.array([p[2] for p in pins]) - at(V), {**{k: at(K[k]) for k in ks}, '_rest': at(V)}, np.ones(len(pins)), ks, ridge=.05)
            guess = V + sum(v * K[k] for k, v in a.items())
            W = fitter(guess, S, pins, [(30, 5, 2), (10, 4, 2), (3, 3, 1), (1, 2, 1), (.3, 2, 1), (.1, 2, 1), (.1, 1.5, 1)], doubt=1.)
            a, left = amounts(W - V, K, use * (h.V[:, 2] > -70), ks)
            guess = V + sum(v * K[k] for k, v in a.items())
        D = W - V
        true = (t[f'{e}/head'] - truth) @ A[:3, :3]
        seen.append((a, D))
        got[e] = (D, true)
        big = front & (np.linalg.norm(true, axis=1) > 1)
        n = lambda q, m=front: f'{np.median(np.linalg.norm(q[m], axis=1)):.2f}/{np.percentile(np.linalg.norm(q[m], axis=1), 95):.2f}'
        rms = lambda q, m=big: np.sqrt((q[m] ** 2).sum(1).mean())
        lip = where['lips'] & (use > .5)
        print(f'{e}: markers held to {np.median(er):.2f} mm, {followed} spots of skin followed, {time.time() - t0:.0f} s; he moves {rms(true):.1f} mm rms where he moves')
        print(f'  movement off by {n(D - true)} mm on the front, lips {n(D - true, lip)}; {100 * (1 - (rms(D - true) / rms(true)) ** 2):.0f} % of it caught; b19\'s keys alone {100 * (1 - (rms(guess - V - true) / rms(true)) ** 2):.0f} %')
        print('  amounts', {k: round(float(v), 2) for k, v in a.items() if v > .08})
    K2 = learn(K, seen)
    print('with the new keys, at the same amounts:')
    for (a, D), e in zip(seen, names):
        true = got[e][1]
        big = front & (np.linalg.norm(true, axis=1) > 1)
        rms = lambda q: np.sqrt((q[big] ** 2).sum(1).mean())
        P = sum(v * K2[k] for k, v in a.items())
        print(f'  {e}: {100 * (1 - (rms(P - true) / rms(true)) ** 2):.0f} % of his movement, off by {np.median(np.linalg.norm((P - true)[front], axis=1)):.2f}/{np.percentile(np.linalg.norm((P - true)[front], axis=1), 95):.2f} mm')
    np.savez_compressed(os.path.join(folder, 'keys-new.npz'), **{k: v.astype(np.float32) for k, v in K2.items() if k != '_rest'})


def self_test():
    rng = np.random.default_rng(1)
    # points through cameras and back
    X = rng.normal(size=(20, 3)) * 40
    from synth import look, orbit
    k = np.array([[2000., 0, 500], [0, 2000, 700], [0, 0, 1]])
    cams = {str(a): (k, .02, look(orbit(a, 5, 600, np.zeros(3)), np.zeros(3))) for a in range(-40, 41, 20)}
    seen = {}
    for i, x in enumerate(X):
        for n, (K, k1, M) in cams.items():
            u = (M[:, :3] @ x + M[:, 3])
            u = u[:2] / u[2]
            seen.setdefault(i, {})[n] = K[:2, :2] @ (u * (1 + k1 * (u @ u))) + K[:2, 2]
    seen[3]['0'] = seen[3]['0'] + 60                      # one bad view is dropped
    got = triangulate(seen, cams)
    assert max(np.linalg.norm(got[i][0] - X[i]) for i in range(20)) < 1e-3 and got[3][2] == 4
    # a similarity and its inverse
    M = np.eye(4)
    M[:3, :3], M[:3, 3] = 1.1 * cv2.Rodrigues(np.array([.1, .2, -.3]))[0], [3, 4, 5]
    assert np.allclose(robust(X, move(M, X))[0], M)
    # a ball fitted to a bumpy ball
    b = trimesh.creation.icosphere(4, 50)
    h = Head(b.vertices, b.faces, {})
    bump = lambda P: P * (1 + .04 * np.exp(-((P - [0, 0, 50]) ** 2).sum(1) / 400))[:, None]
    q = trimesh.creation.icosphere(6, 50)
    q = trimesh.Trimesh(bump(q.vertices), q.faces, process=False)
    V = Fitter(h, np.ones(h.n))(h.V, (np.asarray(q.vertices), np.asarray(q.vertex_normals)), [], FINE)
    e = np.abs(np.linalg.norm(V, axis=1) - np.linalg.norm(bump(h.V), axis=1))
    assert e.max() < .15, e.max()
    # keys: amounts found, and what they can't make learnt
    K = {'a': rng.normal(size=(h.n, 3)), 'b': rng.normal(size=(h.n, 3)), '_rest': h.V}
    D = .6 * K['a'] + .2 * K['b'] + .3 * np.roll(K['a'], 5, 0)
    a, left = amounts(D, K, np.ones(h.n), ['a', 'b'])
    assert abs(a['a'] - .6) < .05 and abs(a['b'] - .2) < .05
    K2 = learn(K, [(a, D)])
    assert np.linalg.norm(D - sum(v * K2[k] for k, v in a.items())) < .15 * np.linalg.norm(left)
    R = rotations(h.V, move(M, h.V), h.T, h.mean)
    assert np.allclose(R, M[:3, :3] / 1.1, atol=1e-6)
    print('ok')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a == ['--self-test']:
        self_test()
    elif len(a) >= 3 and a[0] in ('scan', 'passes', 'fit', 'keys'):
        {'scan': scan, 'passes': passes, 'fit': fit, 'keys': keys}[a[0]](*a[1:])
    else:
        sys.exit(__doc__)
