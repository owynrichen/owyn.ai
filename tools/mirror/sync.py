"""How far a recording's sound runs behind its picture, from his own p's and b's (offline): the lips part and the burst is heard at the
same moment. Phones and apps are off by up to 0.1 s, which would otherwise be read as his timing.

  python sync.py <measures.json> <16 kHz mono wav> <MFA alignment.json> [seconds the wav starts into the video]
  python sync.py --self-test

measures.json: measure.py (`m.gap`) or tools/lipsync/reference.py (`gap`, in eye-corner units). Prints one line per sound and the median.
"""
import json, sys, wave
import numpy as np

EYE_MM = 34


def bursts(t, gap, pcm, phones, rate=16000):
    """[phone, start, burst, lips start to part], seconds on the sound's clock"""
    a = np.diff(pcm, prepend=pcm[:1])  # a burst is mostly high frequencies
    step = rate // 1000
    level = np.log(np.sqrt(np.convolve(a ** 2, np.ones(4 * step) / (4 * step), 'same'))[::step] + 1e-4)
    out = []
    for start, end, p in phones:
        if p not in ('P', 'B'):
            continue
        i0, i1 = int(start * 1000), int((end + 0.02) * 1000)
        q = level[i0:i1]
        near = np.flatnonzero((t > start - 0.25) & (t < end + 0.2))
        if len(q) < 30 or len(near) < 6:
            continue
        burst = (i0 + int(np.argmax(q[12:] - q[:-12])) + 6) / 1000
        near = near[(t[near] > burst - 0.25) & (t[near] < burst + 0.2)]
        v = np.diff(gap[near])
        i = int(v.argmax())
        if v[i] < 0.5:  # mm in a frame: they didn't visibly part
            continue
        lo = i
        while lo and v[lo - 1] > 0.25 * v[i]:
            lo -= 1
        out.append((p, start, burst, float(t[near][lo])))
    return out


def offset(found):
    d = np.array([1000 * (b - l) for *_, b, l in found])
    return float(np.median(d)), float(np.median(abs(d - np.median(d)))) if len(d) else np.nan


def main(measures, wav, alignment, start=0):
    rows = [r for r in json.load(open(measures)) if r]
    t = np.array([r['t'] for r in rows]) - float(start)
    gap = np.array([r['m']['gap'] if 'm' in r else r['gap'] * EYE_MM for r in rows])
    w = wave.open(wav)
    pcm = np.frombuffer(w.readframes(w.getnframes()), np.int16) / 32768
    found = bursts(t, gap, pcm, json.load(open(alignment))['tiers']['phones']['entries'], w.getframerate())
    for p, s, b, l in found:
        print(f'{p} at {s:.2f}: burst {b:.3f}, lips part {l:.3f}, sound {1000 * (b - l):+.0f} ms')
    m, spread = offset(found)
    print(f'sound runs {m:+.0f} ms behind the picture (median of {len(found)}, typical spread {spread:.0f} ms)')


def self_test():
    rng = np.random.default_rng(0)
    t = np.arange(0, 6, 1 / 60)
    gap, pcm, phones = np.zeros_like(t), rng.normal(0, 1e-4, 6 * 16000), []
    for k in range(1, 6):  # shut until k, open for 0.3 s; heard 80 ms later
        gap += 6 * np.clip((t - k) / 0.05, 0, 1) * (t < k + 0.3)
        b = int((k + 0.08) * 16000)
        pcm[b:b + 800] += rng.normal(0, 0.1, 800)
        phones.append([k, k + 0.15, 'P'])
    m, _ = offset(bursts(t, gap, pcm, phones))
    assert abs(m - 80) < 20, m
    print('ok')


if __name__ == '__main__':
    self_test() if sys.argv[1:] == ['--self-test'] else main(*sys.argv[1:])
