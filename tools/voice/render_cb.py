import sys, time, torch, soundfile as sf
from common import *
torch.set_num_threads(6)
torch.manual_seed(1)
kind = sys.argv[1]
t0 = time.time()
if kind == 'chatterbox':
    from chatterbox.tts import ChatterboxTTS as M
else:
    from chatterbox.tts_turbo import ChatterboxTurboTTS as M
m = M.from_pretrained(device='cpu')
load = time.time() - t0
t0 = time.time(); m.prepare_conditionals(f'{V}/ref-23s.wav'); prep = time.time() - t0
m.generate("Warm up.")
runs = []
for i, s in enumerate(SENTENCES):
    torch.manual_seed(100 + i)
    t0 = time.time(); w = m.generate(s); dt = time.time() - t0
    a = w.squeeze().numpy(); sf.write(f'{OUT}/{kind}-{i+1}.wav', a, m.sr, subtype='PCM_16')
    runs.append(dict(gen_s=round(dt, 2), audio_s=round(len(a)/m.sr, 2), first_audio_s=round(dt, 2)))
    print(runs[-1], flush=True)
save_stats(kind, dict(load_s=round(load, 1), prepare_s=round(prep, 2), runs=runs))
