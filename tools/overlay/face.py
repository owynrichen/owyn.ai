"""The Python side of the video overlay (tools/overlay/run.ts): face landmarks, the camera and head pose, compositing.

  python face.py track <video | dir of renders> <out.json>     landmarks (px) and blendshapes per frame
  python face.py solve <in.json> <out.json>                    focal length and one head pose per frame
  python face.py compose <job.json>                            the player's video
  python face.py check <job.json>                              landmarks on that video again: how well the heads sit, px

PRIVACY: everything here reads or writes Owyn's face. Input and output stay in ~/.cache/owyn-ai/overlay and on the share;
only the numbers `solve` and `check` print may be shown to an agent. No frame is ever printed or displayed.
"""
import glob, json, os, subprocess, sys
import cv2
import numpy as np

MODEL = os.path.expanduser('~/.cache/owyn-ai/face_landmarker.task')
# forehead, nose, eye corners, the sides of the face: what neither speech nor a smile moves (no brows, mouth or jaw)
RIGID = [10, 151, 9, 8, 168, 6, 197, 195, 5, 4, 1, 33, 133, 362, 263, 234, 454, 127, 356, 109, 338, 67, 297]


def detector():
    from mediapipe.tasks.python import BaseOptions, vision
    return vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=MODEL), num_faces=1, output_face_blendshapes=True))


def detect(det, bgr):
    import mediapipe as mp
    h, w = bgr.shape[:2]
    r = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)))
    if not r.face_landmarks:
        return None, None
    return np.array([[p.x * w, p.y * h] for p in r.face_landmarks[0]]), {c.category_name: round(c.score, 4) for c in r.face_blendshapes[0] if c.category_name != '_neutral'}


def frames(src):
    if os.path.isdir(src):
        for i, p in enumerate(sorted(glob.glob(os.path.join(src, '*.png')))):
            yield i / 30, cv2.imread(p)
        return
    cap = cv2.VideoCapture(src)
    while True:
        ok, f = cap.read()
        if not ok:
            return
        yield cap.get(cv2.CAP_PROP_POS_MSEC) / 1000, f


def track(src, out):
    det, t, lm, bs, size = detector(), [], [], [], None
    for s, f in frames(src):
        size = f.shape[1::-1]
        p, b = detect(det, f)
        t.append(round(s, 4))
        lm.append(None if p is None else p.round(2).tolist())
        bs.append(b)
    json.dump({'w': size[0], 'h': size[1], 't': t, 'lm': lm, 'bs': bs}, open(out, 'w'))
    print(f'{len(t)} frames, face in {sum(x is not None for x in lm)}')


def pnp(O, I, K, guess=None):
    if guess is None:
        _, r, t = cv2.solvePnP(O, I, K, None, flags=cv2.SOLVEPNP_EPNP)
    else:
        r, t = guess
    _, r, t = cv2.solvePnP(O, I, K, None, r.copy(), t.copy(), useExtrinsicGuess=True, flags=cv2.SOLVEPNP_ITERATIVE)
    e = np.linalg.norm(cv2.projectPoints(O, r, t, K, None)[0].reshape(-1, 2) - I, axis=1)
    return r, t, e


def smooth(y, sigma):
    if sigma <= 0:
        return y
    n = int(np.ceil(3 * sigma))
    k = np.exp(-np.arange(-n, n + 1) ** 2 / (2 * sigma ** 2))
    pad = np.pad(y, ((n, n), (0, 0)), mode='edge')
    return np.stack([np.convolve(c, k / k.sum(), 'valid') for c in pad.T], 1)


def solve(inp, out):
    d = json.load(open(inp))
    W, H, model, lms = d['w'], d['h'], d['model'], d['lm']
    ids = [i for i in RIGID if model[i] is not None]
    O = np.array([model[i] for i in ids], np.float64)
    pts = [None if p is None else np.array([p[i] for i in ids], np.float64) for p in lms]
    seen = [i for i, p in enumerate(pts) if p is not None]
    cam = lambda f: np.array([[f, 0, W / 2], [0, f, H / 2], [0, 0, 1]], np.float64)
    some = seen[::max(1, len(seen) // 100)]
    rms = lambda es: float(np.sqrt(np.mean(np.concatenate(es) ** 2)))

    def own_shape(f, passes=5):
        """The points moved to where they are on his face: how our head differs from him then can't tilt or shift the pose."""
        K, P, errs = cam(f), O.copy(), []
        for _ in range(passes):
            es, off = [], []
            for i in some:
                r, t, e = pnp(P, pts[i], K)
                R, _ = cv2.Rodrigues(r)
                d = pts[i] - cv2.projectPoints(P, r, t, K, None)[0].reshape(-1, 2)
                z = (P @ R.T + t.T)[:, 2:]
                off.append(np.hstack([d * z / f, np.zeros((len(P), 1))]) @ R)
                es.append(e)
            errs.append(rms(es))
            last, P = P, P + np.mean(off, 0)
        return last, errs[0], errs[-1]

    # the lens: how his own points move as he turns rules out the short ones; among the rest, the one our head fits best
    grid = {f: own_shape(f)[1:] for f in np.geomspace(0.6 * H, 5 * H, 18)}
    fits = lambda: [f for f in grid if grid[f][1] <= 1.01 * min(g[1] for g in grid.values())]
    best = min(fits(), key=lambda f: grid[f][0])
    for step in (0.06, 0.03, 0.015):
        for f in (best * (1 - step), best * (1 + step)):
            grid[f] = own_shape(f)[1:]
        best = min(fits(), key=lambda f: grid[f][0])
    focal = d.get('focal') or best
    K = cam(focal)
    his, _, _ = own_shape(focal)
    poses, guess = {}, None
    for i in seen:
        r, t, _ = pnp(his, pts[i], K, guess)
        guess = (r, t)
        poses[i] = np.concatenate([r.ravel(), t.ravel()])
    # frames without a face: between their neighbours. A light smoothing takes the landmarks' jitter off the head.
    n = len(lms)
    y = np.stack([np.interp(np.arange(n), seen, [poses[i][k] for i in seen]) for k in range(6)], 1)
    y = smooth(y, d.get('smooth', 1.0))
    err, follow, dist = [], [], []
    res = []
    for i in range(n):
        R, _ = cv2.Rodrigues(y[i, :3])
        res.append({'R': R.tolist(), 't': y[i, 3:].tolist()})
        if pts[i] is not None:
            err.append(np.linalg.norm(cv2.projectPoints(O, y[i, :3], y[i, 3:], K, None)[0].reshape(-1, 2) - pts[i], axis=1))
            follow.append(np.linalg.norm(cv2.projectPoints(his, y[i, :3], y[i, 3:], K, None)[0].reshape(-1, 2) - pts[i], axis=1))
            dist.append(y[i, 5])
    err = np.array(err)
    per = lambda e: np.sqrt((np.array(e) ** 2).mean(1))
    stat = lambda v: {'median': round(float(np.median(v)), 2), 'p95': round(float(np.quantile(v, .95)), 2), 'max': round(float(v.max()), 2)}
    placed, followed = per(err), per(follow)
    mm = 1000 * np.median(dist) / focal
    info = {'focalPx': round(float(focal), 1), 'fovDeg': round(float(np.degrees(2 * np.arctan(H / 2 / focal))), 1), 'distanceM': round(float(np.median(dist)), 3), 'mmPerPx': round(float(mm), 3),
            # follow: against his own points (pose and landmark noise); place: against our head's (that plus how its shape differs)
            'followPx': stat(followed), 'followMm': round(float(np.median(followed) * mm), 2), 'placePx': stat(placed), 'placeMm': round(float(np.median(placed) * mm), 2),
            'perPointMm': {str(i): round(float(m * mm), 1) for i, m in zip(ids, err.mean(0))},
            'focalCurve': {str(round(float(f))): [round(c, 2) for c in e] for f, e in sorted(grid.items())}}
    json.dump({'fy': float(focal), 'poses': res, 'info': info}, open(out, 'w'))
    print(json.dumps(info))


def edges(bgr):
    g = cv2.GaussianBlur(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY), (0, 0), 1.2).astype(np.float32)
    m = np.hypot(cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1))
    return np.clip(m * 2.2, 0, 255).astype(np.uint8)


def compose(job):
    """Tiles of the player (player.ts TILES): his frame, spare, then per way of driving the head: alone, over him, edges."""
    j = json.load(open(job))
    x, y, w, h = j['crop']
    cols, rows = j['grid']
    cmd = [j['ffmpeg'], '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{cols * w}x{rows * h}', '-r', str(j['fps']), '-i', '-', '-i', j['video'],
           '-map', '0:v', '-map', '1:a?', '-af', 'aresample=async=1:first_pts=0', '-t', str(j['n'] / j['fps']), '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264', '-preset', 'medium',
           '-crf', '25', '-g', '10', '-bf', '0', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', j['out']]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    src, at, his = frames(j['video']), -1, None
    for k in range(j['n']):
        while at < j['src'][k]:
            _, f = next(src)
            at += 1
            his = f[y:y + h, x:x + w]
        sheet = np.zeros((rows * h, cols * w, 3), np.uint8)
        def put(i, img):
            r, c = divmod(i, cols)
            sheet[r * h:(r + 1) * h, c * w:(c + 1) * w] = img
        put(0, his)
        e = edges(his)
        for m, d in enumerate(j['renders']):
            im = cv2.imread(f'{d}/{k:05d}.png', cv2.IMREAD_UNCHANGED).astype(np.float32)
            a = im[..., 3:] / 255
            alone = (im[..., :3] * a + 58 * (1 - a)).round().astype(np.uint8)
            put(2 + 3 * m, alone)
            put(3 + 3 * m, (im[..., :3] * a + his * (1 - a)).round().astype(np.uint8))
            o = edges(alone)
            put(4 + 3 * m, np.dstack([o, o, e]))
        p.stdin.write(sheet.tobytes())
    p.stdin.close()
    if p.wait():
        sys.exit('ffmpeg failed')


def check(job):
    j = json.load(open(job))
    _, _, w, h = j['crop']
    cols = j['grid'][0]
    det = detector()
    err = {m: [] for m in range(len(j['renders']))}
    cap = cv2.VideoCapture(j['out'])
    n = 0
    while True:
        ok, f = cap.read()
        if not ok:
            break
        n += 1
        if n % 15:
            continue
        tile = lambda i: f[i // cols * h:(i // cols + 1) * h, i % cols * w:(i % cols + 1) * w]
        his, _ = detect(det, np.ascontiguousarray(tile(0)))
        for m in err:
            ours, _ = detect(det, np.ascontiguousarray(tile(2 + 3 * m)))
            if his is not None and ours is not None:
                e = ours[RIGID] - his[RIGID]
                err[m].append([np.sqrt((e ** 2).sum(1).mean()), *e.mean(0)])
    out = {}
    for m, e in err.items():
        e = np.array(e)
        out[j['modes'][m]] = {'sampled': len(e), 'rmsPx': round(float(np.median(e[:, 0])), 2), 'p95Px': round(float(np.quantile(e[:, 0], .95)), 2), 'shiftPx': [round(float(v), 2) for v in np.median(e[:, 1:], 0)]} if len(e) else None
    print(json.dumps({'frames': n, 'expected': j['n'], 'modes': out}))


if __name__ == '__main__':
    {'track': track, 'solve': solve, 'compose': compose, 'check': check}[sys.argv[1]](*sys.argv[2:])
