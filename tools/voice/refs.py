import json, subprocess, numpy as np, soundfile as sf, pyloudnorm as pyln, imageio_ffmpeg, librosa
from common import V, CACHE

FF = imageio_ffmpeg.get_ffmpeg_exe()
# gentle: ~8 dB off the steady room hiss, rumble below 60 Hz removed
DENOISE = 'highpass=f=60,afftdn=nr=8:nf=-49'
x, sr = sf.read(f'{V}/owyn-lip-sync-reading.wav', dtype='float32')
raw = f'{V}/owyn-lip-sync-reading.wav'
den = f'{V}/owyn-lip-sync-reading.denoised.wav'
subprocess.run([FF, '-v', 'error', '-y', '-i', raw, '-af', DENOISE, '-c:a', 'pcm_s16le', den], check=True)

def build(src, spans, out, lufs=-23.0):
    x, sr = sf.read(src, dtype='float32')
    f = int(0.02*sr); parts = []
    for a, b in spans:
        p = x[int(a*sr):int(b*sr)].copy()
        p[:f] *= np.linspace(0, 1, f); p[-f:] *= np.linspace(1, 0, f)
        parts += [p, np.zeros(int(0.25*sr), 'float32')]
    y = np.concatenate(parts[:-1])
    y = y * 10**((lufs - pyln.Meter(sr).integrated_loudness(y))/20)
    peak = np.abs(y).max()
    if peak > 0.89: y *= 0.89/peak
    sf.write(out, y, sr, subtype='PCM_16')
    print(out.split('/')[-1], round(len(y)/sr, 2), 's', round(pyln.Meter(sr).integrated_loudness(y), 1), 'LUFS peak', round(float(20*np.log10(np.abs(y).max())), 1))

# intro + pangram, then two conversational lines
build(den, [(1.0, 7.98), (39.45, 42.3)], f'{V}/ref-10s.wav')
build(den, [(1.0, 7.98), (25.6, 32.65), (39.45, 48.15)], f'{V}/ref-23s.wav')
build(raw, [(1.0, 7.98), (25.6, 32.65), (39.45, 48.15)], f'{V}/ref-23s-raw.wav')
# held-out real speech for scoring: never in a reference
build(den, [(9.05, 23.0)], f'{V}/heldout-reading.wav')
a = json.load(open(f'{V}/owyn-facial-expressions.analysis.json'))
subprocess.run([FF, '-v', 'error', '-y', '-i', f'{V}/owyn-facial-expressions.wav', '-af', DENOISE, '-c:a', 'pcm_s16le', f'{V}/owyn-facial-expressions.denoised.wav'], check=True)
build(f'{V}/owyn-facial-expressions.denoised.wav', [(max(0, s-0.05), e+0.05) for s, e in a['segments'] if e-s > 0.5 and e < 85], f'{V}/heldout-expressions.wav')

# room decay: median slope of the energy right after speech pauses (-5 to -15 dB), extrapolated to 60 dB
for name in ['owyn-lip-sync-reading', 'owyn-facial-expressions']:
    x, sr = sf.read(f'{V}/{name}.wav', dtype='float32')
    h = sr//100
    e = 10*np.log10(np.array([np.mean(x[i:i+2*h]**2) for i in range(0, len(x)-2*h, h)])+1e-12)
    out = []
    for s, t in json.load(open(f'{V}/{name}.analysis.json'))['segments']:
        d = e[max(0, int(t*100)-20):int(t*100)+40]
        if len(d) < 30: continue
        p = int(np.argmax(d[:30])); d = d[p:]
        below = d < d[0]-5; low = d < d[0]-15
        if not low.any(): continue
        a_, b_ = int(np.argmax(below)), int(np.argmax(low))
        if b_-a_ < 3: continue
        k = np.arange(b_-a_+1)*0.01
        slope = np.polyfit(k, d[a_:b_+1], 1)[0]
        if slope < -20: out.append(-60/slope)
    print(name, 'decay-based RT60 (upper bound, s): median', round(float(np.median(out)), 2), 'quartiles', np.round(np.percentile(out, [25, 75]), 2), 'n', len(out))
    S = np.abs(librosa.stft(x, n_fft=8192))**2; fr = librosa.fft_frequencies(sr=sr, n_fft=8192)
    q = S[:, S.sum(0) < np.percentile(S.sum(0), 10)].mean(1)
    for lo, hi in [(20, 60), (60, 200), (200, 1000), (1000, 4000), (4000, 8000), (8000, 16000)]:
        print('  noise band', lo, hi, round(float(10*np.log10(q[(fr >= lo) & (fr < hi)].sum()+1e-12)), 1))
