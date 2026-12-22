// Generates the filler clips (tools/fillers/fillers.json) in Owyn's ElevenLabs voice: one MP3 per clip plus a viseme
// timeline from ElevenLabs' character timestamps (the server's mapper), into public/fillers/ with manifest.json.
// Run at dev time only, never per visitor; unchanged clips are skipped. The key comes from the environment:
//   ELEVENLABS_API_KEY="$(sops -d --extract '["stringData"]["ELEVENLABS_API_KEY"]' deploy/k8s/overlays/prod/secret.enc.yaml)" \
//     npm run fillers -- [--force] [id...]
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { alignmentToVisemes } from '../../server/src/engines/visemes.ts';
import type { FillerClip, FillerManifest } from '../../shared/fillers.ts';

type Config = { voiceId: string; model: string; format: string; clips: Array<{ id: string; text: string; kind: FillerClip['kind']; early?: boolean; model?: string }> };

const cfg = JSON.parse(readFileSync('tools/fillers/fillers.json', 'utf8')) as Config;
const out = 'public/fillers';
const manifestPath = `${out}/manifest.json`;
const args = process.argv.slice(2);
const force = args.includes('--force');
const only = args.filter((a) => !a.startsWith('--'));
const key = process.env.ELEVENLABS_API_KEY;
if (!key) throw new Error('ELEVENLABS_API_KEY is not set (see the header)');
mkdirSync(out, { recursive: true });
const old: FillerManifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { clips: [] };

const clips: FillerClip[] = [];
for (const c of cfg.clips) {
  const model = c.model ?? cfg.model;
  const hash = createHash('sha256').update(JSON.stringify([cfg.voiceId, model, cfg.format, c.text])).digest('hex').slice(0, 12);
  const prev = old.clips.find((p) => p.id === c.id);
  if (prev && prev.hash === hash && !force && !(only.length && only.includes(c.id)) && existsSync(`${out}/${prev.file}`)) {
    clips.push({ ...prev, kind: c.kind, text: c.text, early: c.early });
    continue;
  }
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${cfg.voiceId}/with-timestamps?output_format=${cfg.format}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'xi-api-key': key },
    body: JSON.stringify({ text: c.text, model_id: model }),
  });
  if (!res.ok) {
    console.error(`${c.id}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    if (prev) clips.push(prev);
    continue;
  }
  const j = (await res.json()) as {
    audio_base64: string;
    alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };
  };
  const audio = Buffer.from(j.audio_base64, 'base64');
  const a = j.alignment;
  const visemes = a && c.kind !== 'breath'
    ? alignmentToVisemes({ characters: a.characters, starts: a.character_start_times_seconds, ends: a.character_end_times_seconds })
    : [];
  const duration = a?.character_end_times_seconds.at(-1) ?? 0;
  const file = `${c.id}.mp3`;
  writeFileSync(`${out}/${file}`, audio);
  clips.push({ id: c.id, text: c.text, kind: c.kind, early: c.early, file, bytes: audio.length, duration: Math.round(duration * 1000) / 1000, visemes, hash });
  console.log(`${c.id}: ${audio.length} B, ${duration.toFixed(2)} s`);
}
const manifest: FillerManifest = { clips };
writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + '\n');
console.log(`${clips.length} clips, ${clips.reduce((s, c) => s + c.bytes, 0)} B total`);
