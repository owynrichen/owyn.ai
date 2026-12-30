"""Reads the depth of a Live Link Face take (MetaHuman Animator mode) and measures the face in mm with it (offline).

  python depth.py <take folder> <landmarks.json> <out.json>     landmarks.json: tools/overlay/face.py track <take>.mov
  python depth.py --self-test

depth_data.bin is not documented; worked out from one take (app 1.7.3, docs/art/face-capture-plan.md#the-depth-file):
records of <type u8> <15 ASCII digits> <time u64> <timescale u32> <length u32> <payload>. Type 2 is the calibration (JSON, as
depth_metadata.mhaical), type 5 a frame: Oodle Kraken, then per pixel, row by row, the zigzag-coded difference from the
pixel before it (u16). The sum is the distance in about 0.1 mm, 0 = nothing measured. Same field of view as the video. The scale is not certain:
read as 0.1 mm his inner eye corners come out 25 mm apart, so everything is scaled to the 34 mm the other tools use (measure.py).

Needs pyooz (GPL-3.0, a local tool only; nothing of it ships) and numpy, scipy.
PRIVACY: a take is likeness. Input and output stay on the share or in a private temporary folder.
"""
import csv, json, os, struct, sys
import numpy as np

UNIT_MM = 0.1
EYE_MM = 34
# what neither speech nor a smile moves: nose bridge, forehead, the eyes' outer corners' surroundings
RIGID = [10, 151, 9, 8, 168, 6, 197, 195, 5, 4, 109, 338, 67, 297, 127, 356]
UPPER, LOWER = [37, 0, 267], [84, 17, 314]
# his left first
CORNER, CHEEK, NOSTRIL = (291, 61), (425, 205), (358, 129)


def records(b):
    i = 0
    while i + 32 <= len(b):
        t, scale, n = struct.unpack_from('<QII', b, i + 16)
        yield b[i], t / scale, b[i + 32:i + 32 + n]
        i += 32 + n


def undelta(raw, h, w):
    u = np.frombuffer(raw, '<u2').astype(np.int32)
    return np.cumsum((u >> 1) ^ -(u & 1)).reshape(h, w) * UNIT_MM


def delta(mm):
    d = np.diff(np.round(np.asarray(mm).ravel() / UNIT_MM).astype(np.int32), prepend=0)
    return ((d << 1) ^ (d >> 31)).astype('<u2').tobytes()


def at(depth, p):
    """median distance of the 3 x 3 pixels around p, holes left out"""
    x, y = int(round(p[0])), int(round(p[1]))
    a = depth[max(0, y - 1):y + 2, max(0, x - 1):x + 2]
    a = a[a > 0]
    return float(np.median(a)) if a.size else np.nan


def align(p, ref):
    """p (n x 3) turned and moved so that its rigid points lie on ref's"""
    ok = np.isfinite(p[RIGID]).all(1) & np.isfinite(ref[RIGID]).all(1)
    if ok.sum() < 6:
        return np.full_like(p, np.nan)
    a, b = p[RIGID][ok], ref[RIGID][ok]
    for _ in range(2):
        ma, mb = a.mean(0), b.mean(0)
        u, _, vt = np.linalg.svd((a - ma).T @ (b - mb))
        r = u @ np.diag([1, 1, np.sign(np.linalg.det(u @ vt))]) @ vt
        e = np.linalg.norm((a - ma) @ r + mb - b, axis=1)
        keep = e <= max(3 * np.median(e), 1)
        a, b = a[keep], b[keep]
    return (p - ma) @ r + mb


def measures(q):
    """mm in the head's frame: x to his left, y down, z away from the camera"""
    out = dict(upperFwd=-q[UPPER, 2].mean(), lowerFwd=-q[LOWER, 2].mean(), upperUp=-q[0, 1], lowerUp=-q[17, 1], chinUp=-q[152, 1], chinFwd=-q[152, 2],
               gap=q[14, 1] - q[13, 1], width=np.hypot(*(q[291, :2] - q[61, :2])), nostrils=q[358, 0] - q[129, 0])
    for n, (l, r) in dict(corner=CORNER, cheek=CHEEK, nostril=NOSTRIL).items():
        for side, i, s in (('L', l, 1), ('R', r, -1)):
            out |= {f'{n}Out{side}': s * q[i, 0], f'{n}Up{side}': -q[i, 1], f'{n}Fwd{side}': -q[i, 2]}
    return {k: round(float(v), 3) if np.isfinite(v) else None for k, v in out.items()}


def main(folder, landmarks, out):
    import ooz
    c = json.load(open(os.path.join(folder, 'depth_metadata.mhaical')))
    w, h = c['DepthDimensions']['Width'], c['DepthDimensions']['Height']
    k = w / c['IntrinsicMatrixReferenceDimensions']['Width']
    f, cx, cy = c['IntrinsicMatrix'][0] * k, c['IntrinsicMatrix'][2] * k, c['IntrinsicMatrix'][5] * k
    L = json.load(open(landmarks))
    log = [r for r in csv.reader(open(os.path.join(folder, 'frame_log.csv')))]
    tv = np.array([int(r[2]) / int(r[3]) for r in log if r[0] == 'V'])
    rows, points = [], []
    for kind, t, raw in records(open(os.path.join(folder, 'depth_data.bin'), 'rb').read()):
        if kind != 5:
            continue
        i = min(int(np.abs(tv - t).argmin()), len(L['lm']) - 1)
        rows.append(dict(t=round(L['t'][i], 4)))
        lm = L['lm'][i]
        if lm is None:
            points.append(None)
            continue
        d = undelta(ooz.decompress(raw, w * h * 2), h, w)
        p = np.array(lm) * w / L['w']
        z = np.array([at(d, q) for q in p])
        points.append(np.stack([(p[:, 0] - cx) / f * z, (p[:, 1] - cy) / f * z, z], 1))
        rows[-1].update(mm=round(float(np.nanmedian(z)), 1), eyes=round(float(np.linalg.norm(points[-1][133] - points[-1][362])), 2), holes=int(np.isnan(z).sum()), filled=round(float((d > 0).mean()), 3))
    scale = EYE_MM / np.nanmedian([r['eyes'] for r in rows if 'eyes' in r])
    points = [None if p is None else p * scale for p in points]
    first = next(p for p in points if p is not None)
    ref = first
    for _ in range(2):  # the mean shape of the whole take, from its first frame
        ref = np.nanmedian(np.stack([align(p, ref) for p in points[::10] if p is not None]), 0)
    for r, p in zip(rows, points):
        if p is not None:
            r.update(measures(align(p, ref)))
            r['fit'] = round(float(np.nanmedian(np.linalg.norm(align(p, ref)[RIGID] - ref[RIGID], axis=1))), 2)
    json.dump(rows, open(out, 'w'))
    g = lambda n: np.array([r.get(n) if r.get(n) is not None else np.nan for r in rows], float)
    print(f"{len(rows)} depth frames, face at {np.nanpercentile(g('mm'), [5, 50, 95]).round()} mm, inner eye corners {np.nanmedian(g('eyes')):.1f} mm (both as read; then x {scale:.2f}), holes per face {np.nanmean(g('holes')):.1f} of 478, "
          f"picture filled {np.nanmean(g('filled')):.0%}, rigid fit {np.nanmedian(g('fit')):.2f} mm")


def self_test():
    d = np.zeros((4, 6)); d[1:3, 1:5] = np.arange(8).reshape(2, 4) + 250.3
    assert np.allclose(undelta(delta(d), 4, 6), d)
    rec = b'\x05' + b'0' * 15 + struct.pack('<QII', 25 * 10 ** 8, 10 ** 9, 3) + b'abc'
    assert list(records(rec * 2)) == [(5, 2.5, b'abc')] * 2
    assert at(d, (0, 0)) == 250.3 and np.isnan(at(np.zeros((4, 6)), (2, 2)))
    rng = np.random.default_rng(0)
    p = rng.normal(0, 40, (478, 3)); a = 0.2
    r = np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])
    assert np.allclose(align(p @ r + 5, p), p, atol=1e-6)
    print('ok')


if __name__ == '__main__':
    self_test() if sys.argv[1:] == ['--self-test'] else main(*sys.argv[1:4])
