// Generates the filler clips (tools/fillers/fillers.json) in Owyn's ElevenLabs voice: one MP3 per clip plus a viseme
// timeline from ElevenLabs' character timestamps (the server's mapper), into public/fillers/ with manifest.json.
// Run at dev time only, never per visitor; unchanged clips are skipped. The key comes from the environment:
//   ELEVENLABS_API_KEY="$(sops -d --extract '["stringData"]["ELEVENLABS_API_KEY"]' deploy/k8s/overlays/prod/secret.enc.yaml)" \
//     npm run fillers -- [--force] [id...]
// After a mapper change, `npm run fillers -- --revisemes` re-derives every clip's visemes from its stored word timings
// (or, for clips made before those were stored, recovers them from the old grapheme track) without any API call.
// After generating new audio, run `npx tsx tools/lipsync/align.ts` and then --revisemes to time it from the forced
// alignment.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { phonesToVisemes, wordsFromAlignment, wordsToVisemes } from '../../server/src/engines/visemes.ts';
import { wordsFromLegacyTrack } from './legacy.ts';
import type { FillerClip, FillerManifest, GreetingClip } from '../../shared/fillers.ts';

type Config = {
  voiceId: string;
  model: string;
  format: string;
  clips: Array<{ id: string; text: string; kind: FillerClip['kind']; early?: boolean; model?: string }>;
  greetings?: Array<{ id: string; text: string; audience: GreetingClip['audience']; time?: GreetingClip['time']; model?: string }>;
};

const cfg = JSON.parse(readFileSync('tools/fillers/fillers.json', 'utf8')) as Config;
const out = 'public/fillers';
const manifestPath = `${out}/manifest.json`;
const args = process.argv.slice(2);
const force = args.includes('--force');
const only = args.filter((a) => !a.startsWith('--'));
mkdirSync(out, { recursive: true });
const old: FillerManifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { clips: [] };
if (args.includes('--revisemes')) {
  // forced-aligned phone timings (npx tsx tools/lipsync/align.ts) beat ElevenLabs' word timings where present
  const aligned: Record<string, Array<[string, number, number]>> = existsSync('tools/lipsync/alignments.json') ? JSON.parse(readFileSync('tools/lipsync/alignments.json', 'utf8')) : {};
  const visemes = (id: string, words: NonNullable<FillerClip['words']>) =>
    aligned[id] ? phonesToVisemes(aligned[id].map(([phoneme, start, end]) => ({ phoneme, start, end })), words) : wordsToVisemes(words);
  for (const c of old.clips) {
    if (c.kind === 'breath') continue;
    c.words ??= wordsFromLegacyTrack(c.text, c.visemes);
    c.visemes = visemes(c.id, c.words);
    console.log(`${c.id}: ${c.visemes.length} visemes`);
  }
  for (const g of old.greetings ?? []) if (g.words) g.visemes = visemes(g.id, g.words);
  writeFileSync(manifestPath, JSON.stringify(old, null, 1) + '\n');
  process.exit(0);
}
const key = process.env.ELEVENLABS_API_KEY;
if (!key) throw new Error('ELEVENLABS_API_KEY is not set (see the header)');

type Entry = { id: string; text: string; kind?: FillerClip['kind']; model?: string };
type Made = Omit<FillerClip, 'kind' | 'early'>;

/** One clip: reused when its hash is unchanged, otherwise one ElevenLabs call. */
async function make(c: Entry, prev: Made | undefined): Promise<Made | undefined> {
  const model = c.model ?? cfg.model;
  const hash = createHash('sha256').update(JSON.stringify([cfg.voiceId, model, cfg.format, c.text])).digest('hex').slice(0, 12);
  if (prev && prev.hash === hash && !force && !(only.length && only.includes(c.id)) && existsSync(`${out}/${prev.file}`)) return { ...prev, text: c.text };
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${cfg.voiceId}/with-timestamps?output_format=${cfg.format}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'xi-api-key': key! },
    body: JSON.stringify({ text: c.text, model_id: model }),
  });
  if (!res.ok) {
    console.error(`${c.id}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return prev;
  }
  const j = (await res.json()) as {
    audio_base64: string;
    alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };
  };
  const audio = Buffer.from(j.audio_base64, 'base64');
  const a = j.alignment;
  const words = a && c.kind !== 'breath'
    ? wordsFromAlignment({ characters: a.characters, starts: a.character_start_times_seconds, ends: a.character_end_times_seconds }).words
    : undefined;
  const visemes = words ? wordsToVisemes(words) : [];
  const duration = a?.character_end_times_seconds.at(-1) ?? 0;
  const file = `${c.id}.mp3`;
  writeFileSync(`${out}/${file}`, audio);
  console.log(`${c.id}: ${audio.length} B, ${duration.toFixed(2)} s`);
  return { id: c.id, text: c.text, file, bytes: audio.length, duration: Math.round(duration * 1000) / 1000, visemes, words, hash };
}

const clips: FillerClip[] = [];
for (const c of cfg.clips) {
  const m = await make(c, old.clips.find((p) => p.id === c.id));
  if (m) clips.push({ ...m, kind: c.kind, early: c.early });
}
const greetings: GreetingClip[] = [];
for (const g of cfg.greetings ?? []) {
  const m = await make(g, old.greetings?.find((p) => p.id === g.id));
  if (m) greetings.push({ ...m, audience: g.audience, ...(g.time ? { time: g.time } : {}) });
}
const manifest: FillerManifest = { clips, greetings };
writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + '\n');
console.log(`${clips.length} clips, ${clips.reduce((s, c) => s + c.bytes, 0)} B; ${greetings.length} greetings, ${greetings.reduce((s, c) => s + c.bytes, 0)} B`);
