// The lip-sync test sentences (phonetically rich: bilabials, labiodentals, rounding, TH, stress) in Owyn's voice:
// one MP3 per sentence plus ElevenLabs' word timings, the same data the live reply path maps to visemes. Run only to
// (re)generate (one paid call per sentence; unchanged ones are kept):
//   ELEVENLABS_API_KEY="$(sops -d --extract '["stringData"]["ELEVENLABS_API_KEY"]' deploy/k8s/overlays/prod/secret.enc.yaml)" \
//     npx tsx tools/lipsync/corpus.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { wordsFromAlignment } from '../../server/src/engines/visemes.ts';

export type CorpusClip = { id: string; text: string; file: string; words: Array<{ word: string; start: number; end: number; pause?: boolean }> };

const SENTENCES: Array<[string, string]> = [
  ['peter-piper', 'Peter Piper picked a peck of pickled peppers, and Bob made maple muffins.'],
  ['five-fish', 'Five vivid fish flew over the very first wave. Think about this: three things, then the other thing.'],
  ['blue-shoes', 'Who knew you could choose blue shoes, or go home slowly through the snow?'],
  ['hi-owyn', "Hi, I'm Owyn. Really, I'd rather read a little longer, honestly. Oh, wow, that's great!"],
  ['she-judge', 'She sells sea shells. Judge Charles chose cheese, and she has very few shoes. Five?'],
];
export const CORPUS_DIR = 'tools/lipsync/corpus';
export const CORPUS_JSON = `${CORPUS_DIR}/corpus.json`;

if (process.argv[1]?.endsWith('corpus.ts')) {
  const cfg = JSON.parse(readFileSync('tools/fillers/fillers.json', 'utf8')) as { voiceId: string; model: string; format: string };
  const old: CorpusClip[] = existsSync(CORPUS_JSON) ? JSON.parse(readFileSync(CORPUS_JSON, 'utf8')) : [];
  const key = process.env.ELEVENLABS_API_KEY;
  const out: CorpusClip[] = [];
  for (const [id, text] of SENTENCES) {
    const prev = old.find((c) => c.id === id && c.text === text);
    if (prev) {
      out.push(prev);
      continue;
    }
    if (!key) throw new Error('ELEVENLABS_API_KEY is not set (see the header)');
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${cfg.voiceId}/with-timestamps?output_format=${cfg.format}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'xi-api-key': key },
      body: JSON.stringify({ text, model_id: cfg.model }),
    });
    if (!res.ok) throw new Error(`${id}: HTTP ${res.status}`);
    const j = (await res.json()) as { audio_base64: string; alignment: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } };
    const a = j.alignment;
    writeFileSync(`${CORPUS_DIR}/${id}.mp3`, Buffer.from(j.audio_base64, 'base64'));
    out.push({ id, text, file: `${id}.mp3`, words: wordsFromAlignment({ characters: a.characters, starts: a.character_start_times_seconds, ends: a.character_end_times_seconds }).words });
    console.log(`${id}: done`);
  }
  writeFileSync(CORPUS_JSON, JSON.stringify(out, null, 1) + '\n');
}
