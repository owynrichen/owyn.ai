import json, random, html, soundfile as sf, pyloudnorm as pyln, numpy as np
from common import *
R = REVIEW
os.makedirs(R, exist_ok=True)
engines = ['elevenlabs', 'chatterbox', 'turbo']
random.SystemRandom().shuffle(engines)
key = dict(zip('ABC', engines))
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
json.dump(key, open(f'{V}/voice-clone-key.json', 'w'))
audio = lambda f: f'<audio controls preload="none" src="{f}"></audio>'
rows = ''.join(f'<h3>{i}. {html.escape(s)}</h3>' + ''.join(f'<p><b>{l}</b> {audio(f"{l}-{i}.wav")}</p>' for l in 'ABC') for i, s in enumerate(SENTENCES, 1))
names = dict(elevenlabs='ElevenLabs (the site voice today)', chatterbox='Chatterbox (local)', turbo='Chatterbox Turbo (local)')
answer = ', '.join(f'{l} = {names[e]}' for l, e in key.items())
open(f'{R}/index.html', 'w').write(f'''<!doctype html><meta charset="utf-8"><title>Voice clones</title>
<style>body{{max-width:700px;margin:auto;padding:16px;background:#161616;color:#ddd;font:15px system-ui}}audio{{vertical-align:middle;width:560px}}</style>
<h1>Which sounds most like you?</h1>
<p>Your real voice (the reference the local clones were made from): {audio('real-you.wav')}</p>
<p>A, B and C are three cloned voices, the same letter throughout. Rank them before opening the answer at the bottom.</p>
{rows}
<details><summary>Answer (open after ranking)</summary><p>{answer}</p></details>''')
json.dump({
  'title': 'Voice clones: which sounds most like you?', 'bead': sys.argv[1],
  'questions': [
    'Open index.html. Play your real voice, then A, B and C. Which sounds most like you? Rank them before opening the answer.',
    'Is either local voice (not ElevenLabs) good enough to speak for you when ElevenLabs is down or over budget?',
    'Anything off: your name, pacing, accent, room echo, hiss, odd endings?',
  ], 'files': ['index.html']}, open(f'{R}/review.json', 'w'), indent=1)
