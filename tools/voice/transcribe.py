import json, sys
from faster_whisper import WhisperModel
m = WhisperModel('large-v3-turbo', compute_type='int8', cpu_threads=6)
for p in sys.argv[1:]:
    segs, _ = m.transcribe(p, language='en', word_timestamps=True, vad_filter=True, condition_on_previous_text=False)
    segs = list(segs)
    r = dict(text=[[round(g.start,2), round(g.end,2), g.text.strip()] for g in segs],
             words=[[round(w.start,2), round(w.end,2), w.word.strip(), round(w.probability,2)] for g in segs for w in g.words])
    json.dump(r, open(p.rsplit('.',1)[0] + '.transcript.json', 'w'), indent=1)
    print(p.split('/')[-1], json.dumps(r['text']))
