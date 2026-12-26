import os, time, urllib.request, json, numpy as np, soundfile as sf
from common import *
VOICE, MODEL = '8OT1EcWoITI08lc3Hyhd', 'eleven_flash_v2_5'
runs = []
for i, s in enumerate(SENTENCES):
    req = urllib.request.Request(f'https://api.elevenlabs.io/v1/text-to-speech/{VOICE}/stream?output_format=pcm_24000',
        data=json.dumps(dict(text=s, model_id=MODEL)).encode(), headers={'xi-api-key': os.environ['ELEVENLABS_API_KEY'], 'content-type': 'application/json'})
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=60) as r:
        first = r.read(4800); t1 = time.time() - t0; buf = first + r.read()
    dt = time.time() - t0
    a = np.frombuffer(buf[:len(buf)//2*2], '<i2')
    sf.write(f'{OUT}/elevenlabs-{i+1}.wav', a, 24000, subtype='PCM_16')
    runs.append(dict(gen_s=round(dt, 2), audio_s=round(len(a)/24000, 2), first_audio_s=round(t1, 2)))
save_stats('elevenlabs', dict(runs=runs))
