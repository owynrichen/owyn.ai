import json, random, html, soundfile as sf, pyloudnorm as pyln, numpy as np
from common import *
R = REVIEW
os.makedirs(R, exist_ok=True)
# letters already handed out stay; engines added later get the next one
KEY = f'{V}/voice-clone-key.json'
key = json.load(open(KEY)) if os.path.exists(KEY) else {}
new = [e for e in ['elevenlabs', 'chatterbox', 'turbo', 'pocket-ref-23s'] if e not in key.values()]
random.SystemRandom().shuffle(new)
key.update(zip('ABCDEFGH'[len(key):], new))
def norm(src, dst):
    x, sr = sf.read(src, dtype='float32')
    y = x * 10**((-23 - pyln.Meter(sr).integrated_loudness(x))/20)
    p = np.abs(y).max()
    if p > 0.89: y *= 0.89/p
    sf.write(dst, y, sr, subtype='PCM_16')
for letter, e in key.items():
    for i in range(1, 6):
        norm(f'{OUT}/{e}-{i}.wav', f'{R}/{letter}-{i}.wav')
norm(f'{V}/ref-23s.wav', f'{R}/real-you.wav')
json.dump(key, open(KEY, 'w'))
audio = lambda f: f'<audio controls preload="none" src="{f}"></audio>'
rows = ''.join(f'<h3>{i}. {html.escape(s)}</h3>' + ''.join(f'<p><b>{l}</b> {audio(f"{l}-{i}.wav")}</p>' for l in key) for i, s in enumerate(SENTENCES, 1))
names = dict(elevenlabs='ElevenLabs (the site voice today)', chatterbox='Chatterbox (local)', turbo='Chatterbox Turbo (local)',
             **{'pocket-ref-23s': 'Pocket TTS (local, CPU: the backup candidate)'})
answer = ', '.join(f'{l} = {names[e]}' for l, e in key.items())
open(f'{R}/index.html', 'w').write(f'''<!doctype html><meta charset="utf-8"><title>Voice clones</title>
<style>body{{max-width:700px;margin:auto;padding:16px;background:#161616;color:#ddd;font:15px system-ui}}audio{{vertical-align:middle;width:560px}}</style>
<h1>Which sounds most like you?</h1>
<p>Your real voice (the reference the local clones were made from): {audio('real-you.wav')}</p>
<p>{', '.join(key)} are cloned voices, the same letter throughout. Listen before opening the answer at the bottom.</p>
{rows}
<details><summary>Answer (open after ranking)</summary><p>{answer}</p></details>''')
json.dump({
  'title': 'Voice clones: which sounds most like you?', 'bead': sys.argv[1],
  'questions': [
    'Open index.html. Play your real voice, A, then D (new). You preferred A in the first round.',
    'D vs A: is D good enough as the backup voice?',
    'Anything off: your name, pacing, accent, room echo, hiss, odd endings?',
  ], 'files': ['index.html']}, open(f'{R}/review.json', 'w'), indent=1)
