"""Puts flowvideo.ts's clay frames side by side over a moving plot of the lip opening and the corners' height.

  python flowvideo.py <dir>    (reads plot.json and one folder of frames per profile, writes all/)
"""
import json, os, sys
import cv2
import numpy as np

d = sys.argv[1]
j = json.load(open(f'{d}/plot.json'))
P = j['profiles']
W, H, PH = 640, 480, 300
COLOR = {P[0]: (80, 80, 235), P[1]: (240, 170, 60), 'owyn_himself': (240, 240, 240)}
NAME = {P[0]: 'before', P[1]: 'after', 'owyn_himself': 'Owyn (video)'}
FONT = cv2.FONT_HERSHEY_SIMPLEX
SPAN = 3.0  # seconds shown
fps = j['fps']
os.makedirs(f'{d}/all')
n = len(next(iter(j['curves']['gap'].values())))
panels = [('gap', 'lip opening, mm', -1, 15), ('corner', 'mouth corners up, mm', -8, 5)]
for i in range(n):
    img = np.zeros((H + PH, 2 * W, 3), np.uint8)
    for k, p in enumerate(P):
        img[:H, k * W:(k + 1) * W] = cv2.imread(f'{d}/{p}/{i:05d}.jpg')
        cv2.putText(img, NAME[p], (k * W + 16, 36), FONT, 1, COLOR[p], 2, cv2.LINE_AA)
    now = i / fps
    for q, (f, title, lo, hi) in enumerate(panels):
        top, h = H + q * PH // 2, PH // 2
        y = lambda v: int(top + h - 8 - (min(hi, max(lo, v)) - lo) / (hi - lo) * (h - 34))
        x = lambda t: int((t - now + SPAN * 0.7) / SPAN * 2 * W)
        cv2.line(img, (0, y(0)), (2 * W, y(0)), (60, 60, 60), 1)
        a, b = max(0, int((now - SPAN * 0.7) * fps)), min(n, int((now + SPAN * 0.3) * fps))
        for name, c in j['curves'][f].items():
            pts = np.array([[x(s / fps), y(c[s])] for s in range(a, b)], np.int32)
            if len(pts) > 1:
                cv2.polylines(img, [pts], False, COLOR[name], 2, cv2.LINE_AA)
        cv2.putText(img, title, (12, top + 20), FONT, 0.55, (170, 170, 170), 1, cv2.LINE_AA)
        if q == 0:
            for m, name in enumerate(j['curves'][f]):
                cv2.putText(img, NAME[name], (220 + 150 * m, top + 20), FONT, 0.55, COLOR[name], 2, cv2.LINE_AA)
    cv2.line(img, (int(1.4 * W), H), (int(1.4 * W), H + PH), (120, 120, 120), 1)
    cv2.imwrite(f'{d}/all/{i:05d}.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 92])
