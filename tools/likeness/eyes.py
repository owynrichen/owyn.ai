"""His eyes beside a head's: placement, lids, corners, iris (offline; owyn-9ah.147).

  ~/.cache/owyn-ai/likeness-py/bin/python tools/likeness/eyes.py <head id> [<head id> ...]
  ... eyes.py sides <head id> [...]                                  the same for each eye by itself
  ... eyes.py colour <states folder on the share> <head id>          iris, limbal ring, white and lid crease from the States pictures

First: npm run overlay:states -- --heads <heads> --measure, which draws each head at his pose and lens in his quiet video moments and photos and
keeps both faces' landmarks. The same detector reads both, so what it gets wrong in both cancels; mm are the head's own (60 between its eyeballs).
Every source gives one median; +- is half the spread between sources, so it holds lens, pose and light. Depth: tools/mirror/depth_rest.py.
Turned more than 20 degrees, a face is left out. PRIVACY: prints numbers only.
"""
import json, os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '../overlay'))
from shape import EYES, lift

KEEP = os.path.expanduser('~/.cache/owyn-ai/overlay/eyes.json')
# centre, then its edge: his left eye, his right
IRIS = [(473, (474, 475, 476, 477)), (468, (469, 470, 471, 472))]


def measures(P, p, sides=False):
    """P: 478 landmarks, px. Lengths in mm on the head, both eyes averaged unless it says otherwise; sides: each eye by itself, and their difference."""
    z = np.array(p['z'])
    f = lift(P, p['pose'], p['fy'], p['w'], p['h'], z)
    eyes = list(p['eyes'].values())[0]
    # the iris lies on the front of the eyeball
    zi = z.copy()
    for (c, ring), e in zip(IRIS, eyes):
        zi[[c, *ring]] = e['c'][2] + .95 * e['r']
    g = lift(P, p['pose'], p['fy'], p['w'], p['h'], zi)
    r = {}
    r['between the pupils'] = g[473, 0] - g[468, 0]
    r['between the inner corners'] = f[362, 0] - f[133, 0]
    r['between the outer corners'] = f[263, 0] - f[33, 0]
    rows = {}
    for e, s, (c, ring) in zip(EYES, (1, -1), IRIS):
        a, b = f[e['inn']], f[e['out']]
        w = np.linalg.norm(b - a)
        ax = (b - a) / w                                        # inner to outer corner
        up = np.array([-ax[1], ax[0]]) * s
        over = lambda q: float((q - a) @ up)
        along = lambda q: float((q - a) @ ax) / w
        U, L = f[e['up'][::-1]], f[e['low'][::-1]]               # inner to outer
        hu, hl = np.array([over(q) for q in U]), np.array([over(q) for q in L])
        d = np.mean([np.linalg.norm(g[ring[0]] - g[ring[2]]), np.linalg.norm(g[ring[1]] - g[ring[3]])])
        q = {'eye width': w, 'eye opening, middle': hu[3] - hl[3], 'tilt of the eye, deg (outer corner higher)': np.degrees(np.arctan2(ax[1], ax[0] * s)),
             'upper lid over the corners, inner / 4': hu[1], 'upper lid, middle': hu[3], 'upper lid, outer / 4': hu[5],
             'lower lid under the corners, inner / 4': -hl[1], 'lower lid, middle': -hl[3], 'lower lid, outer / 4': -hl[5],
             'upper lid highest at (0 inner, 1 outer)': along(U[int(np.argmax(hu))]), 'inner corner angle, deg': corner(a, U[0], L[0]), 'outer corner angle, deg': corner(b, U[-1], L[-1]),
             'iris across': d, 'iris / eye width': d / w, 'pupil over the corner line': over(g[c]), 'pupil along the eye (0 inner, 1 outer)': along(g[c]),
             'iris hidden by the upper lid': over(g[c]) + d / 2 - np.interp(along(g[c]), [along(q) for q in U], hu),
             'white under the iris (minus: hidden)': over(g[c]) - d / 2 - np.interp(along(g[c]), [along(q) for q in L], hl),
             'brow over the upper lid, middle': f[e['brow'][2], 1] - U[3][1], 'brow over the eye line, inner end': over(f[e['brow'][4]]), 'brow over the eye line, arch': over(f[e['brow'][2]])}
        for k, v in q.items():
            rows.setdefault(k, []).append(float(v))
    r.update({k: float(np.mean(v)) for k, v in rows.items()})
    r['left eye wider open than right'] = rows['eye opening, middle'][0] - rows['eye opening, middle'][1]
    if sides:
        return {f'{s}: {k}': v[i] for i, s in enumerate(('left', 'right')) for k, v in rows.items()} | {f'left - right: {k}': v[0] - v[1] for k, v in rows.items()}
    return r


def corner(c, u, l):
    a, b = u - c, l - c
    return np.degrees(np.arccos(np.clip(a @ b / np.linalg.norm(a) / np.linalg.norm(b), -1, 1)))


def turned(p):
    R = np.array(p['pose']['R'])
    return abs(np.degrees(np.arctan2(R[0, 2], -R[2, 2])))


def table(heads, sides=False):
    pairs = [p for p in json.load(open(KEEP)) if turned(p) < 20 and all(p['ours'].get(h) for h in heads)]
    by = {}
    for p in pairs:
        by.setdefault(p['source'].split('-')[0] if not p['source'].startswith('photo') else p['source'], []).append(p)
    names = list(by)
    med = lambda who: {s: (lambda m: {k: float(np.median([x[k] for x in m])) for k in m[0]})([measures(np.array(who(p)), p, sides) for p in by[s]]) for s in names}
    his = med(lambda p: p['his'])
    ours = {h: med(lambda p, h=h: p['ours'][h]) for h in heads}
    print(f'{len(pairs)} pictures: ' + ', '.join(f'{s} {len(v)}' for s, v in by.items()))
    print(f'{"":44s}{"his":>7s}   ' + ''.join(f'{h.replace("head-owyn-", ""):>7s} {"ours - his":>15s}  ' for h in heads) + '   per source, last head')
    for k in his[names[0]]:
        line = f'{k:44s}{np.median([his[s][k] for s in names]):7.2f}   '
        for h in heads:
            d = np.array([ours[h][s][k] - his[s][k] for s in names])
            line += f'{np.median([ours[h][s][k] for s in names]):7.2f} {np.median(d):+7.2f} +-{(np.quantile(d, .84) - np.quantile(d, .16)) / 2:5.2f}  '
        print(line + '   ' + ' '.join(f'{x:+.1f}' for x in d))


def colour(folder, head):
    import cv2
    data = json.loads(open(os.path.join(folder, 'states/states.js')).read()[9:-2])
    pairs = {(p['source'], p['k']): p for p in json.load(open(KEEP))}
    lin = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    out = {'his': [], 'ours': []}
    for s in next(x for x in data['states'] if x['id'] == 'eyes')['shots']:
        k = int(s['his'].split('-')[-2])
        p = pairs.get((s['source'], k)) or next((q for q in pairs.values() if q['source'] == s['source'] and s['source'].startswith('photo')), None)
        if p is None:                                            # another quiet moment of the clip: its own landmarks aren't kept
            continue
        if turned(p) > 20:
            continue
        lm = np.array(p['his'])
        tall = np.ptp(lm[:, 1])
        w = .92 * tall
        scale = s['size'][0] / w
        c = (lm[33] + lm[263]) / 2 - [0, .02 * tall]
        off = c - [w / 2, w * s['size'][1] / s['size'][0] / 2]
        h = next(x for x in s['heads'] if x['head'] == head)
        for who, f in (('his', s['his']), ('ours', h['skin'])):
            im = cv2.imread(os.path.join(folder, 'states', f), cv2.IMREAD_UNCHANGED)[..., :3][..., ::-1] / 255.
            q = ((lm if who == 'his' else np.array(p['ours'][head])) - off) * scale
            out[who].append(iris(im, q) | {'source': s['source']})
    for who, r in out.items():
        print(who, len(r), 'pictures')
        for k in r[0]:
            if k != 'source':
                v = np.array([x[k] for x in r])
                print(f'  {k:46s}' + ' '.join(f'{x:6.2f}' for x in np.atleast_1d(np.nanmedian(v, 0))) + ('   +- ' + f'{np.nanstd(v):.2f}' if v.ndim == 1 else ''))


def iris(im, q):
    """profiles along the iris' free sides (left and right, where no lid is), over the skin beside it for the light"""
    lin = np.where(im <= .04045, im / 12.92, ((im + .055) / 1.055) ** 2.4)
    Y = lin @ [.2126, .7152, .0722]
    rows = {'iris / cheek, linear rgb': [], 'ring': [], 'white / cheek, linear rgb': [], 'limbus width, share of the radius': [], 'outer iris / middle iris, brightness': [], 'pupil / iris radius': []}
    cheek = np.median(np.concatenate([patch(lin, q[i], 14) for i in (118, 347, 119, 348)]), 0)
    for c, ring in IRIS:
        r = np.mean([np.linalg.norm(q[ring[0]] - q[ring[2]]), np.linalg.norm(q[ring[1]] - q[ring[3]])]) / 2
        t = np.linspace(0, 1.45, 88)
        prof, col = [], []
        for a in np.radians([-25, -12, 0, 12, 155, 168, 180, 192]):      # y down: a little below the middle, away from the upper lid
            x, y = q[c][0] + r * t * np.cos(a), q[c][1] + r * t * np.sin(a) + 0
            i, j = np.clip(y.round().astype(int), 0, im.shape[0] - 1), np.clip(x.round().astype(int), 0, im.shape[1] - 1)
            prof.append(Y[i, j])
            col.append(lin[i, j])
        P, C = np.median(prof, 0), np.median(col, 0)
        mid = (t > .5) & (t < .8)
        white = np.quantile(P[t > 1.12], .7)
        inner = np.median(P[mid])
        e = (P - inner) / max(white - inner, 1e-6)
        edge = lambda v: t[np.where((e > v) & (t > .8))[0][0]] if ((e > v) & (t > .8)).any() else np.nan
        rows['iris / cheek, linear rgb'].append(np.median(C[mid], 0) / cheek)
        rows['white / cheek, linear rgb'].append(np.median(C[(t > 1.15) & (t < 1.35)], 0) / cheek)
        rows['limbus width, share of the radius'].append(edge(.8) - edge(.2))
        rows['ring'].append(edge(.5))
        rows['outer iris / middle iris, brightness'].append(np.median(P[(t > .85) & (t < .95)]) / inner)
        rows['pupil / iris radius'].append(np.median(P[t < .2]) / max(inner, 1e-6))
    names = {'ring': 'edge at, share of the detected radius', 'pupil / iris radius': 'pupil / middle iris, brightness'}
    return {names.get(k, k): np.nanmean(v, 0) for k, v in rows.items()}


def patch(im, at, r):
    x, y = np.round(at).astype(int)
    return im[max(0, y - r):y + r, max(0, x - r):x + r].reshape(-1, 3)


if __name__ == '__main__':
    a = sys.argv[1:]
    if a[:1] == ['colour'] and len(a) == 3:
        colour(*a[1:])
    elif a and a[0] != 'colour':
        table([h for h in a if h != 'sides'], a[0] == 'sides')
    else:
        sys.exit(__doc__)
