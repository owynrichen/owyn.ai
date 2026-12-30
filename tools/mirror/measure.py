"""How each part of a face moves in a video, per side, for tools/mirror/run.ts (offline).

  python measure.py <video> <out.json>                  a take, as filmed
  python measure.py <video> <out.json> --half 0|1       one half of a recording made by scripts/check-mirror-take.ts
  python measure.py --self-test

Per frame: distances in mm for a face with 34 mm between the inner eye corners, in the head's own frame (the head's turning is taken
off with the points that expressions don't move), L and R being the person's own sides, and MediaPipe's blendshapes. A recording
carries the take's time in a strip of black and white squares under the picture, so both halves stay on the take's clock.

PRIVACY: a take is likeness. Input and output stay on the share or in a private temporary folder; no frame is shown or saved.
"""
import json, os, sys
import numpy as np

MODEL = os.path.expanduser('~/.cache/owyn-ai/face_landmarker.task')
EYE_MM = 34
RIGID = [168, 6, 197, 195, 5, 4, 33, 133, 362, 263, 127, 356]
STRIP, BITS = 16, 20
# his left, his right
PAIRS = dict(corner=(291, 61), upperLip=(270, 40), lowerLip=(405, 181), browIn=(336, 107), browOut=(334, 105), cheek=(425, 205), nostril=(358, 129), lid=(386, 159), lidLow=(374, 145))


def read_strip(frame):
    """the take's time (s) from the squares along the bottom edge, None if they can't be read"""
    y = frame.shape[0] - STRIP // 2
    v = [float(frame[y - 2:y + 3, STRIP * i + 5:STRIP * i + 11].mean()) for i in range(BITS + 2)]
    if v[0] < 170 or v[1] > 85 or any(85 <= x <= 170 for x in v):  # a white and a black square lead
        return None
    return sum((x > 127) << i for i, x in enumerate(v[2:])) / 1000


def measures(p, ref=None):
    """p: 478 x 3 px, y down. Returns the measures and the rigid points to align the next frames on."""
    q = (p - p[RIGID].mean(0)) / np.linalg.norm(p[133] - p[362])
    if ref is not None:
        u, _, vt = np.linalg.svd(q[RIGID].T @ ref)
        q = q @ (u @ np.diag([1, 1, np.sign(np.linalg.det(u @ vt))]) @ vt)
    q = q * EYE_MM
    m = dict(gap=q[14, 1] - q[13, 1], width=np.hypot(*(q[291, :2] - q[61, :2])), upperMid=-q[0, 1], lowerMid=-q[17, 1], chinUp=-q[152, 1], chinSide=q[152, 0], mouthSide=(q[13, 0] + q[14, 0]) / 2)
    for n, (l, r) in PAIRS.items():
        for side, i, s in (('L', l, 1), ('R', r, -1)):
            m[f'{n}Up{side}'] = -q[i, 1]
            if n in ('corner', 'cheek', 'nostril'):
                m[f'{n}Out{side}'] = s * q[i, 0]
    for side in 'LR':
        m[f'lids{side}'] = m.pop(f'lidUp{side}') - m.pop(f'lidLowUp{side}')
    return {k: round(float(v), 3) for k, v in m.items()}, q[RIGID] / EYE_MM


def main(src, out, half=None):
    import cv2
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
    det = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=MODEL), num_faces=1, output_face_blendshapes=True))
    cap, rows, ref = cv2.VideoCapture(src), [], None
    lost = unread = 0
    while True:
        ok, f = cap.read()
        if not ok:
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
        if half is not None:
            t = read_strip(f)
            if t is None:
                unread += 1
                continue
            w = f.shape[1] // 2
            f = np.ascontiguousarray(f[:-STRIP, half * w:(half + 1) * w])
        gray = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)
        r = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(f, cv2.COLOR_BGR2RGB)))
        if not r.face_landmarks:
            lost += 1
            continue
        h, w = f.shape[:2]
        p = np.array([[a.x * w, a.y * h, a.z * w] for a in r.face_landmarks[0]])
        m, rigid = measures(p, ref)
        ref = rigid if ref is None else ref
        (x0, y0), (x1, y1) = np.clip(p[:, :2].min(0), 0, None).astype(int), p[:, :2].max(0).astype(int)
        mouth = gray[int(p[0, 1]) - 10:int(p[17, 1]) + 10, int(p[61, 0]):int(p[291, 0])]
        face = gray[y0:y1, x0:x1]
        mid = (x1 - x0) // 2
        look = dict(face=round((x1 - x0) / w, 3), top=round(float(p[:, 1].min() / h), 3), bottom=round(float(p[:, 1].max() / h), 3), side=round(float(p[1, 0] / w), 3), eyesPx=round(float(np.linalg.norm(p[133, :2] - p[362, :2])), 1), light=round(float(face.mean()), 1),
                    burnt=round(float((face > 250).mean()), 4), dark=round(float((face < 12).mean()), 4), sides=round(float(face[:, :mid].mean() / max(1, face[:, mid:].mean())), 3),
                    sharp=round(float(cv2.Laplacian(mouth, cv2.CV_64F).var()), 1) if mouth.size else None)
        rows.append(dict(t=round(t, 4), m=m, look=look, bs={c.category_name: round(c.score, 4) for c in r.face_blendshapes[0] if c.category_name != '_neutral'}))
    json.dump(rows, open(out, 'w'))
    print(f'{len(rows)} frames measured, {lost} without a face, {unread} without a time')


def self_test():
    f = np.zeros((100, STRIP * 30, 3), np.uint8)
    n = 81234
    for i, b in enumerate([1, 0] + [n >> i & 1 for i in range(BITS)]):
        f[-STRIP:, STRIP * i:STRIP * (i + 1)] = 255 * b
    assert read_strip(f) == 81.234 and read_strip(np.zeros_like(f)) is None
    rng = np.random.default_rng(1)
    p = rng.normal(0, 50, (478, 3))
    m, ref = measures(p)
    a = 0.3
    turn = np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])
    m2, _ = measures(p @ turn * 1.7 + 9, ref)
    assert all(abs(m[k] - m2[k]) < 0.01 for k in m), 'turning and distance must not count'
    print('ok')


if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']:
        self_test()
    else:
        main(sys.argv[1], sys.argv[2], int(sys.argv[4]) if len(sys.argv) > 4 else None)
