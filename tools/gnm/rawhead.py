"""The fit itself as a head the client can load (head-owyn-gnm): GNM's own mesh, untouched, with everything else of head-owyn-g1-full
carried over to it, so that the two differ in nothing but mesh and wrap (owyn-9ah.179). For comparison only, never published.

  ~/.cache/owyn-ai/capture-py/bin/python tools/gnm/rawhead.py <share root>
  ... rawhead.py poses <share root> <out.json>     the fit's lens and pose of every photo, for `npm run overlay:states -- --poses`

Each GNM vertex takes skin image place, beard maps and the movement of all keys from the nearest place on g1-full. Eyes, teeth, hair and beard are g1-full's.
GNM's shoulders are cut off. Writes export/models/head-owyn-gnm.raw.glb on the share. PRIVACY: his shape and skin; share only.
"""
import json, os, sys
import numpy as np
import trimesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE] + [os.path.join(HERE, d) for d in ('../realism', '../mirror', '../likeness', '../blender')]
import texture as tx  # noqa: E402
from depth_fit import load_glb  # noqa: E402

EYES, SRC, NAME = 57.601, 'head-owyn-g1-full', 'head-owyn-gnm'


def poses(share, out):
    """cameras of marks-in.npz (face mm, GNM's size in them) for a head in metres at b20's eyes; profiles also get GNM's own landmarks"""
    jb, _ = tx.split(open(f'{share}/export/models/head-owyn-b20.raw.glb', 'rb').read())
    e = np.array([next(n['translation'] for n in jb['nodes'] if n['name'].startswith(k)) for k in ('eye-L', 'eye-R')])
    mid, mm = e.mean(0), np.linalg.norm(e[0] - e[1]) / EYES
    D = f'{share}/source/head-owyn-g1'
    i, lm = np.load(f'{D}/marks-in.npz'), np.load(f'{D}/marks.npz')['gnm'][:468]
    job = json.load(open(f'{share}/source/gnm/jobs/{i["fit"]}.json'))
    lm = np.where(np.isfinite(lm), lm, lm[1])
    res = {}
    for name, path, M, K in zip(job['names'], job['images'], i['cams_all'], i['lens_all']):
        s = np.cbrt(np.linalg.det(M[:, :3]))
        R = M[:, :3] / s
        t = M[:, 3] / s * mm - R @ mid
        q = lm @ M[:, :3].T + M[:, 3]
        px = q[:, :2] / q[:, 2:] * [K[0, 0], K[1, 1]] + K[:2, 2]
        res[path.split('/')[-1]] = {'R': R.tolist(), 't': t.tolist(), 'fy': float(K[1, 1])} | ({'lm': np.r_[px, px[:10]].round(2).tolist()} if name.startswith('side') else {})
    json.dump(res, open(out, 'w'))
    print(len(res), 'photos', {k[:4]: [round(x, 3) for x in v['t']] for k, v in res.items()})


def near(V, xy):
    """the frontmost vertex at a place seen from the front"""
    k = np.flatnonzero(np.hypot(V[:, 0] - xy[0], V[:, 1] - xy[1]) < 3)
    return k[V[k, 2].argmax()]


def main(share):
    path = f'{share}/export/models/{SRC}.raw.glb'
    j, B = tx.split(open(path, 'rb').read())
    h = load_glb(path)['head']                                 # keys, sparse or not
    base = load_glb(f'{share}/export/models/head-owyn-b20.raw.glb')
    jb, _ = tx.split(open(f'{share}/export/models/head-owyn-b20.raw.glb', 'rb').read())
    at = lambda j: np.array([next(n['translation'] for n in j['nodes'] if n['name'].startswith(k)) for k in ('eye-L', 'eye-R')])
    eb, en = at(jb), at(j)
    mid, mm = eb.mean(0), np.linalg.norm(eb[0] - eb[1]) / EYES            # wrap.py's place and size: b20's eyes
    unit = np.linalg.norm(en[0] - en[1]) / 60
    i = np.load(f'{share}/source/head-owyn-g1/marks-in.npz')
    model = np.load(f'{share}/source/gnm/out/model.npz')
    skin = (model['group_skin_exterior'] > .5) & ~(model['group_mouth_sock'] > .5)                   # the inside of its mouth would hide our teeth: g1-full's goes in
    V = i['gnm_V']
    F = model['faces'][skin[model['faces']].all(1)]
    F = F[(V[F][:, :, 1] > -128).all(1)]
    ids, F = np.unique(F, return_inverse=True)
    F, V = F.reshape(-1, 3), V[ids]
    P = V * mm + mid
    m = next(m for m in j['meshes'] if m['name'].endswith('-head'))
    p = m['primitives'][0]
    att = {k: tx.accessor(j, B, a).astype(float) for k, a in p['attributes'].items()}
    T = tx.accessor(j, B, p['indices']).reshape(-1, 3).astype(int)
    full = trimesh.Trimesh(att['POSITION'], T, process=False)
    N = np.asarray(trimesh.Trimesh(P, F, process=False).vertex_normals)

    def nearest(q, n):
        """(triangle, weights) of the nearest place facing the same way"""
        at_, d, t = trimesh.proximity.closest_point(full, q)
        bad = (full.face_normals[t] * n).sum(1) < .2
        if bad.any():
            near2, d2, t2 = trimesh.proximity.closest_point(full, q[bad] + n[bad] * 2 * mm)
            t[bad], at_[bad] = t2, near2
        return t, trimesh.triangles.points_to_barycentric(full.triangles[t], at_), d
    t, w, d = nearest(P, N)
    # a lip moves with its own side of the mouth, not with the one it touches
    jaw = -h['K']['jawOpen'][:, 1]
    low = (jaw / jaw.max())[T]
    for name, side in (('upper', (low < .3).all(1)), ('lower', (low > .4).all(1))):
        lip = np.flatnonzero((model[f'group_{name}_lip'] > .5)[ids])
        sub = np.flatnonzero(side & (np.abs(full.triangles_center[:, 1] - P[lip, 1].mean()) < 25 * mm))
        at_, _, tt = trimesh.proximity.closest_point(trimesh.Trimesh(full.vertices, T[sub], process=False), P[lip])
        t[lip], w[lip] = sub[tt], trimesh.triangles.points_to_barycentric(full.triangles[sub[tt]], at_)
    face = (V[:, 2] > -35) & (V[:, 1] < 46) & (V[:, 1] > -105)
    print(f'GNM {len(V)} vertices, {len(F)} triangles; to g1-full on the face, mm: median {np.median(d[face]) / mm:.3f}, 99 % {np.percentile(d[face], 99) / mm:.2f}; behind it up to {d.max() / mm:.1f}')
    # the skin image: every triangle inside one piece of it. Pieces of the image, by shared vertices
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]]])
    piece = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (len(full.vertices),) * 2), False)[1][T[:, 0]]
    c, cn = P[F].mean(1), N[F].mean(1)
    home = piece[nearest(c, cn)[0]]
    corners = np.unique(np.c_[F.ravel(), np.repeat(home, 3)], axis=0, return_inverse=True)
    vid, pid = corners[0].T
    F2 = corners[1].reshape(-1, 3)
    uv = np.zeros((len(vid), 2))
    for k in np.unique(pid):
        a = pid == k
        sub = np.flatnonzero(piece == k)
        s = trimesh.Trimesh(full.vertices, T[sub], process=False)
        at_, _, tt = trimesh.proximity.closest_point(s, P[vid[a]])
        b = trimesh.triangles.points_to_barycentric(s.triangles[tt], at_)
        uv[a] = np.einsum('ij,ijk->ik', b, att['TEXCOORD_0'][T[sub][tt]])
    on = lambda A: np.einsum('ij,ijk->ik', w, A.reshape(len(A), -1)[T[t]])
    new = {k: on(v)[vid] for k, v in att.items() if k not in ('POSITION', 'NORMAL', 'TEXCOORD_0')}
    new |= {'POSITION': P[vid], 'NORMAL': N[vid], 'TEXCOORD_0': uv}
    wr = np.load(f'{share}/source/head-owyn-g1/wrap.npz')
    Q = (att['POSITION'] - mid) / mm
    from scipy.spatial import cKDTree
    d_, near_ = cKDTree(wr['g1-full']).query(Q)
    x, y, z = Q.T
    seam = (P[near(V, (0, -72))] - mid)[2] / mm
    inner = (wr['g1-full_use'][near_] < .05) & (np.abs(x) < 40) & (y > -110) & (y < -46) & (z < seam - 7) & (z > -60)
    TI = T[inner[T].all(1)]
    li, TI = np.unique(TI, return_inverse=True)
    print(f'mouth lining of g1-full: {len(li)} vertices')
    F2 = np.r_[F2, TI.reshape(-1, 3) + len(vid)]
    for k in new:
        v = att[k][li].reshape(len(li), -1)
        new[k] = np.r_[new[k].reshape(len(vid), -1), v]
    out = bytearray(B) + b'\0' * (-len(B) % 4)

    def add(a, kind, bounds=False):
        a = np.ascontiguousarray(a)
        j['bufferViews'].append({'buffer': 0, 'byteOffset': len(out), 'byteLength': a.nbytes})
        out.extend(a.tobytes() + b'\0' * (-a.nbytes % 4))
        q = a.reshape(len(a), -1)
        j['accessors'].append({'bufferView': len(j['bufferViews']) - 1, 'componentType': {'f': 5126, 'u': 5125}[a.dtype.kind], 'count': len(a), 'type': kind, **({'min': q.min(0).tolist(), 'max': q.max(0).tolist()} if bounds else {})})
        return len(j['accessors']) - 1
    kind = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3'}
    p['attributes'] = {k: add(v.astype(np.float32), kind[v.shape[1]], k == 'POSITION') for k, v in new.items()}
    p['indices'] = add(F2.ravel().astype(np.uint32), 'SCALAR')
    names = m['extras']['targetNames']
    p['targets'] = [{'POSITION': add(np.r_[on(h['K'][k])[vid], h['K'][k][li]].__mul__(unit).astype(np.float32), 'VEC3', True)} for k in names]
    j['buffers'][0]['byteLength'] = len(out)
    open(f'{share}/export/models/{NAME}.raw.glb', 'wb').write(tx.join(j, bytes(out)))
    print(f'wrote {NAME}.raw.glb: {len(vid)} vertices with seams, {len(names)} keys')


if __name__ == '__main__':
    if len(sys.argv) == 4 and sys.argv[1] == 'poses':
        poses(*sys.argv[2:])
    elif len(sys.argv) == 2:
        main(sys.argv[1])
    else:
        sys.exit(__doc__)
