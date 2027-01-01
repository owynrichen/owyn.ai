"""A GNM fit as one more head in a States page (npm run overlay:states), in clay, at his pose and lens (docs/art/research-google-gnm.md).

  ~/.cache/owyn-ai/likeness-py/bin/python tools/gnm/states.py page <share root> <page to start from> <new page> <photo fit> [<video fit> ...]
  ... states.py sizes <share root> <head id> <fit> [<fit> ...]       his eyes, mouth and nose, the head's and GNM's, read by one detector

Copies the pictures of the first page's last head and of him, and draws GNM beside them wherever a fit saw that photo or moment.
PRIVACY: reads his landmarks and the fits, never opens his pictures (they are copied as files). Share only.
"""
import json, os, shutil, sys
import cv2
import numpy as np

KEEP = os.path.expanduser('~/.cache/owyn-ai/overlay')
NAME = 'gnm-fit'


def crop_of(f, close=None):
    """states-run.ts, cropOf"""
    lo, hi = f.min(0), f.max(0)
    tall = hi[1] - lo[1]
    size = (1200, 720) if close == 'eyes' else (720, 900)
    if close == 'nose':
        w = .5 * tall
        return (*((f[168] + f[2]) / 2 - [w / 2, .6 * w]), w), size
    c = (f[33] + f[263]) / 2 - [0, .02 * tall] if close else np.array([(lo[0] + hi[0]) / 2, lo[1] + .44 * tall])
    w = (.92 if close else 1.36) * tall
    return (c[0] - w / 2, c[1] - w * size[1] / size[0] / 2, w), size


def clay(V, parts, E, K, crop, size, over=2):
    """RGBA picture of triangles lit from the upper left; parts: [(triangles, colour)]"""
    w, h = size[0] * over, size[1] * over
    z = w / crop[2]
    q = V @ E[:3, :3].T + E[:3, 3]
    px = np.c_[q[:, 0] * K[0, 0] / q[:, 2] + K[0, 2] - crop[0], q[:, 1] * K[1, 1] / q[:, 2] + K[1, 2] - crop[1]] * z
    D, C = np.full((h, w), np.inf, np.float32), np.zeros((h, w, 4), np.float32)
    for F, colour in parts:
        n = np.zeros_like(q)
        fn = np.cross(q[F[:, 1]] - q[F[:, 0]], q[F[:, 2]] - q[F[:, 0]])
        for i in range(3):
            np.add.at(n, F[:, i], fn)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        light = lambda d: np.clip(-(n @ (np.array(d) / np.linalg.norm(d))), 0, 1)
        shade = np.clip(.22 + .62 * light((.5, .6, 1)) + .22 * light((-.8, .1, .6)), 0, 1)
        for t in F[fn[:, 2] < 0]:
            a, b, c = px[t]
            x0, y0 = np.floor(np.minimum(np.minimum(a, b), c)).astype(int)
            x1, y1 = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int)
            x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, w - 1), min(y1, h - 1)
            if x1 < x0 or y1 < y0:
                continue
            gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
            d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
            if abs(d) < 1e-9:
                continue
            u = ((gx - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (gy - a[1])) / d
            v = ((b[0] - a[0]) * (gy - a[1]) - (gx - a[0]) * (b[1] - a[1])) / d
            m = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6)
            g = [1 - u - v, u, v]
            dz = sum(g[i] * q[t[i], 2] for i in range(3))
            m &= dz < D[y0:y1 + 1, x0:x1 + 1]
            s = sum(g[i] * shade[t[i]] for i in range(3))
            D[y0:y1 + 1, x0:x1 + 1][m] = dz[m]
            C[y0:y1 + 1, x0:x1 + 1][m] = np.r_[np.array(colour), 1.] * np.stack([s, s, s, np.ones_like(s)], -1)[m]
    C = cv2.resize(C, size, interpolation=cv2.INTER_AREA)
    C[..., :3] /= np.maximum(C[..., 3:], 1e-3)
    return (np.clip(C, 0, 1) * 255).astype(np.uint8)


def looks(share, fits):
    """parts to draw, and (clip, frame) or photo -> (vertices, camera, lens)"""
    out = f'{share}/source/gnm/out'
    M = np.load(f'{out}/model.npz')
    g = lambda k: M[f'group_{k}'] > .5
    tri = lambda m: M['faces'][m[M['faces']].all(1)]
    rest = lambda F, m: F[~m[F].all(1)]
    eye = g('left_eye') | g('right_eye')
    parts = [(tri(g('skin')), (.72, .70, .68)), (rest(tri(eye & g('eye_interiors')), g('irises') | g('pupils')), (.85, .85, .85)), (rest(tri(g('irises')), g('pupils')), (.3, .28, .26)), (tri(g('pupils')), (.06, .06, .06)),
             (tri(g('upper_teeth_and_gums')), (.8, .8, .78)), (tri(g('lower_teeth_and_gums')), (.8, .8, .78)), (tri(g('tongue')), (.45, .42, .42))]
    seen = {}
    for f in fits:
        d, j = np.load(f'{out}/{f}.npz'), json.load(open(f'{share}/source/gnm/jobs/{f}.json'))
        for i, key in enumerate(j['names'] if 'names' in j else [(j['clip'], k) for k in j['frames']]):
            seen.setdefault(key, (d['posed'][i].astype(float), d['E'][i].astype(float), d['K'][i].astype(float)))
    return parts, seen


def sizes(share, head, *fits):
    """the same detector on him and on both clays, in the same picture; mm with 60 between the head's eyeballs (shape.py, eyes.py)"""
    HERE = os.path.dirname(os.path.abspath(__file__))
    sys.path[:0] = [os.path.join(HERE, d) for d in ('../overlay', '../likeness')]
    import face, shape
    from eyes import measures, turned
    parts, seen = looks(share, fits)
    rows, det = {}, face.detector()
    for p in json.load(open(f'{KEEP}/eyes.json')):
        key = p['source'] if p['source'].startswith('photo') else (p['source'], p['k'])
        if key not in seen or turned(p) > 20:
            continue
        lm = np.array(p['his'])
        crop, size = crop_of(lm)
        im = clay(*seen[key][:1], parts, *seen[key][1:], crop, size)
        a = im[..., 3:] / 255
        q, _ = face.detect(det, (im[..., 2::-1] * a + 60 * (1 - a)).astype(np.uint8))
        if q is None:
            continue
        q = q * crop[2] / size[0] + crop[:2]
        both = lambda P: {**shape.sizes(shape.lift(P, p['pose'], p['fy'], p['w'], p['h'], np.array(p['z']))), **measures(P, p)}
        rows[p['source'] + str(p['k'])] = [both(np.array(P)) for P in (lm, p['ours'][head], q)]
    R = list(rows.values())
    print(f'{len(R)} pictures: {", ".join(rows)}')
    for k in R[0][0]:
        v = np.array([[x[k] for x in r] for r in R])
        d = v[:, 1:] - v[:, :1]
        print(f'{k:44s} his {np.median(v[:, 0]):6.1f}   {head[-3:]} {np.median(d[:, 0]):+5.1f} +-{d[:, 0].std():4.1f}   GNM {np.median(d[:, 1]):+5.1f} +-{d[:, 1].std():4.1f}')


def main(share, old, new, *fits):
    R = f'{share}/review'
    page = json.loads(open(f'{R}/{old}/states/states.js').read()[len('STATES = '):].rstrip().rstrip(';'))
    parts, seen = looks(share, fits)
    photo = {p['source']: np.array(p['his']) for p in json.load(open(f'{KEEP}/eyes.json')) if p['source'].startswith('photo')}
    T = {}
    head = page['heads'][-1]
    os.makedirs(f'{R}/{new}/states', exist_ok=True)
    for s in page['states']:
        keep = []
        for x in s['shots']:
            clip = x.get('clip')
            if clip:
                t = T.setdefault(clip, json.load(open(f'{KEEP}/{clip}/track.json')))
                k = int(np.abs(np.array(t['t']) - x['t']).argmin())
                near = [q for q in seen if isinstance(q, tuple) and q[0] == clip and abs(q[1] - k) <= 1]
                key, lm = (min(near, key=lambda q: abs(q[1] - k)) if near else None), np.array(t['lm'][k])
            else:
                key, lm = (x['source'] if x['source'] in seen else None), photo[x['source']]
            if key is None:
                continue
            V, E, K = seen[key]
            crop, size = crop_of(lm, {'eyes': 'eyes', 'nose': 'nose'}.get(s['id']))
            name = x['his'].replace('-his.jpg', f'-{NAME}-clay.webp')
            im = clay(V, parts, E, K, crop, size)
            cv2.imwrite(f'{R}/{new}/states/{name}', im[..., [2, 1, 0, 3]], [cv2.IMWRITE_WEBP_QUALITY, 90])
            h = next(h for h in x['heads'] if h['head'] == head)
            for f in (x['his'], h['clay'], h.get('skin')):
                if f:
                    shutil.copyfile(f'{R}/{old}/states/{f}', f'{R}/{new}/states/{f}')
            keep.append({**x, 'heads': [{'head': NAME, 'clay': name, 'strength': None, 'jaw': 0}, h], 'mm': []})
        s['shots'] = keep
    page['heads'] = [NAME, head]
    open(f'{R}/{new}/states/states.js', 'w').write(f'STATES = {json.dumps(page)};\n')
    for f in ('player.js', 'index.html'):
        shutil.copyfile(f'{R}/{old}/{f}', f'{R}/{new}/{f}')
    h = open(f'{R}/{new}/index.html').read()
    print({s['id']: len(s['shots']) for s in page['states'] if s['shots']}, 'clips in the page' if 'media/' in h else '')


if __name__ == '__main__':
    a = sys.argv[1:]
    if len(a) < 4 or a[0] not in ('page', 'sizes'):
        sys.exit(__doc__)
    {'page': main, 'sizes': sizes}[a[0]](*a[1:])
