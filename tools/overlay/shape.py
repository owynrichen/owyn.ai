"""Eyes and mouth close up, his beside ours, from what tools/overlay/run.ts has already measured (offline; owyn-9ah.143).

  ~/.cache/owyn-ai/likeness-py/bin/python tools/overlay/shape.py <clip> <head id> [<head id> ...]     e.g. reading head-owyn-b16
  ... shape.py blinks <clip> [...]

shape: at the quiet moments of the clip, both faces' landmarks at the same pose, laid on the head's own depth (measure.ts, lift): sizes in
mm between points a few mm apart, so the uncertain lens hardly matters. blinks: how long his lids take, from the clip's frames.
PRIVACY: reads his landmarks from ~/.cache/owyn-ai/overlay; prints averages only.
"""
import json, os, sys
import numpy as np

KEEP = os.path.expanduser('~/.cache/owyn-ai/overlay')
# his left eye, then the right: outer corner, inner corner, lids from outer to inner
EYES = [dict(out=263, inn=362, up=[466, 388, 387, 386, 385, 384, 398], low=[249, 390, 373, 374, 380, 381, 382], brow=[276, 283, 282, 295, 285], top=[300, 293, 334, 296, 336]),
        dict(out=33, inn=133, up=[246, 161, 160, 159, 158, 157, 173], low=[7, 163, 144, 145, 153, 154, 155], brow=[46, 53, 52, 65, 55], top=[70, 63, 105, 66, 107])]


def lift(P, pose, fy, w, h, z):
    R, t = np.array(pose['R']), np.array(pose['t'])
    d = np.c_[(P - [w / 2, h / 2]) / fy, np.ones(len(P))] @ R
    c = -R.T @ t
    return 1000 * (c + ((z - c[2]) / d[:, 2])[:, None] * d)[:, :2]


def sizes(f):
    """f: 478 x 2, mm, x to his left, y up"""
    r = {}
    both = lambda k, g: r.__setitem__(k, float(np.mean([g(e, s) for e, s in zip(EYES, (1, -1))])))
    both('eye width', lambda e, s: np.linalg.norm(f[e['out']] - f[e['inn']]))
    both('eye opening', lambda e, s: f[e['up'][3], 1] - f[e['low'][3], 1])
    both('outer corner over inner', lambda e, s: f[e['out'], 1] - f[e['inn'], 1])

    def over(e, i):                                            # height over the line between the corners
        a, b = f[e['out']], f[e['inn']]
        return f[i, 1] - (a[1] + (b[1] - a[1]) * (f[i, 0] - a[0]) / (b[0] - a[0]))
    for n, k in (('outer', 1), ('middle', 3), ('inner', 5)):
        both(f'upper lid, {n}', lambda e, s: over(e, e['up'][k]))
        both(f'lower lid, {n}', lambda e, s: over(e, e['low'][k]))
    for n, k in (('outer', 0), ('arch', 2), ('inner', 4)):
        both(f'brow over the eye, {n}', lambda e, s: over(e, e['brow'][k]))
    both('brow thickness', lambda e, s: np.mean([f[a, 1] - f[b, 1] for a, b in zip(e['top'], e['brow'])]))
    r['between the inner corners'] = float(f[362, 0] - f[133, 0])
    r['between the brows'] = float(f[285, 0] - f[55, 0])
    r['mouth width'] = float(np.linalg.norm(f[291] - f[61]))
    r['upper lip, red'] = float(f[0, 1] - f[13, 1])
    r['lower lip, red'] = float(f[14, 1] - f[17, 1])
    r["cupid's bow, depth"] = float((f[37, 1] + f[267, 1]) / 2 - f[0, 1])
    r["cupid's bow, width"] = float(f[267, 0] - f[37, 0])
    r['nose to upper lip'] = float(f[2, 1] - f[0, 1])
    r['corners over the lip line'] = float((f[61, 1] + f[291, 1] - f[13, 1] - f[14, 1]) / 2)
    r['lip opening'] = float(f[13, 1] - f[14, 1])
    r['lower lip to chin'] = float(f[17, 1] - f[152, 1])
    r['nose width'] = float(f[358, 0] - f[129, 0])
    return r


def quiet(bs, share=.12):
    """measure.ts restFrames, but eyes open"""
    keys = [k for k in next(b for b in bs if b) if not k.startswith('eyeLook')]
    A = np.array([[b[k] for k in keys] if b else [np.nan] * len(keys) for b in bs])
    act = np.abs(A - np.nanquantile(A, .2, axis=0)).sum(1)
    return np.sort(np.argsort(np.where(np.isfinite(act), act, 1e9))[:max(5, int(len(act) * share))])


def shape(clip, heads):
    d = f'{KEEP}/{clip}/'
    his = json.load(open(d + 'track.json'))
    cols = {}
    for h in heads:
        s = json.load(open(d + h + '-solve.json'))
        z = np.array([p[2] if p else 0 for p in json.load(open(d + h + '-model3d.json'))])
        ours = json.load(open(d + h + '-lips-clay.json'))
        t = np.array(his['t'])
        src = [int(np.abs(t - k / 30).argmin()) for k in range(len(ours['lm']))]
        ks = quiet([his['bs'][i] for i in src])[::3]
        off = [max(0, min(his['w'] - ours['w'], 0)), 0]
        lm = [np.array(his['lm'][i])[:, 0] for i in src if his['lm'][i]]
        off[0] = max(0, min(his['w'] - ours['w'], round((min(q.min() for q in lm) + max(q.max() for q in lm)) / 2 / 2 - ours['w'] / 4) * 2))      # run.ts, crop
        get = lambda faces, o: {k: np.array([q[k] for q in faces]) for k in faces[0]} if o is None else None
        a = get([sizes(lift(np.array(his['lm'][src[k]]), s['poses'][k], s['fy'], his['w'], his['h'], z)) for k in ks if his['lm'][src[k]] and ours['lm'][k]], None)
        b = get([sizes(lift(np.array(ours['lm'][k]) + off, s['poses'][k], s['fy'], his['w'], his['h'], z)) for k in ks if his['lm'][src[k]] and ours['lm'][k]], None)
        cols.setdefault('his', a)
        cols[h] = b
    print(f'{clip}, {len(ks)} quiet frames, median mm (spread, 16-84 %, of his)')
    for k in cols['his']:
        v = cols['his'][k]
        print(f'{k:28s} his {np.median(v):6.1f} ({(np.quantile(v, .84) - np.quantile(v, .16)) / 2:3.1f})  ' + '  '.join(f'{h.replace("head-owyn-", "")} {np.median(c[k]):6.1f}' for h, c in cols.items() if h != 'his'))


def blinks(clip):
    T = json.load(open(f'{KEEP}/{clip}/track.json'))
    t, E = np.array(T['t']), []
    for f in T['lm']:
        f = np.array(f) if f else np.full((478, 2), np.nan)
        E.append(np.mean([np.linalg.norm(f[e['up'][3]] - f[e['low'][3]]) / np.linalg.norm(f[e['out']] - f[e['inn']]) for e in EYES]))
    E = np.array(E)
    n = int(1 / np.median(np.diff(t)))
    base = np.array([np.nanquantile(E[max(0, i - n):i + n], .8) for i in range(len(E))])
    shut = 1 - E / base
    rows, i = [], 0
    while i < len(E):
        if not shut[i] > .35:
            i += 1
            continue
        a = i
        while i < len(E) and shut[i] > .1:
            i += 1
        while a > 0 and shut[a - 1] > .1:
            a -= 1
        p = a + int(np.argmax(shut[a:i]))
        top = shut[p]
        near = np.where(shut[a:i] > .8 * top)[0] + a
        rows.append((t[a], top, t[near[0]] - t[a], t[near[-1]] - t[near[0]], t[min(i, len(t) - 1)] - t[near[-1]]))
    q = np.array([r for r in rows if r[2] + r[3] + r[4] < .6])
    gap = np.diff(q[:, 0])
    print(f'{clip}: {len(q)} blinks in {t[-1]:.0f} s ({len(rows) - len(q)} longer ones left out), {n} fps; ms, median (16-84 %): ' + ', '.join(
        f'{nm} {1000 * np.median(q[:, k]):.0f} ({1000 * np.quantile(q[:, k], .16):.0f}-{1000 * np.quantile(q[:, k], .84):.0f})' for nm, k in (('closing', 2), ('shut', 3), ('opening', 4)))
        + f'; lids close by {100 * np.median(q[:, 1]):.0f} %; {np.median(gap):.1f} s apart ({np.quantile(gap, .16):.1f}-{np.quantile(gap, .84):.1f})')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a[:1] == ['blinks'] and len(a) > 1:
        for c in a[1:]:
            blinks(c)
    elif len(a) > 1:
        shape(a[0], a[1:])
    else:
        sys.exit(__doc__)
