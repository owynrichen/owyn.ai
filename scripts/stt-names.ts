// Name-accuracy harness: how often the STT engines hear "Owyn" in short greetings. Clips are made on the fly into a
// local cache dir (never git): a few in Owyn's ElevenLabs voice (one TTS call each, cached) and macOS `say` voices.
// Each clip goes through Flux (streaming, ForceEndTurn after the clip, like push-to-talk) and Nova-3 (batch) with each
// keyterm variant, and through the name post-correction (server/src/engines/name-fix.ts).
//   CF_ACCOUNT_ID=... CF_API_TOKEN=... [ELEVENLABS_API_KEY=...] npx tsx scripts/stt-names.ts [cacheDir] [real.wav ...]
// Spend: per clip and variant, one Flux stream and one Nova-3 call (a few seconds of audio each).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkersAIFluxSTT } from '../server/src/engines/workers-ai-flux-stt.ts';
import { WorkersAIDeepgramSTT } from '../server/src/engines/workers-ai-deepgram-stt.ts';
import { fixName } from '../server/src/engines/name-fix.ts';

const [dirArg, ...real] = process.argv.slice(2);
const dir = dirArg ?? join(tmpdir(), 'owyn-stt-names');
mkdirSync(dir, { recursive: true });
const accountId = process.env.CF_ACCOUNT_ID!;
const apiKey = process.env.CF_API_TOKEN!;
const RATE = 16000;
const LINES = ['Hey Owyn, how are you?', "Owyn, what's up?", 'Hi Owyn, tell me about your plane.', 'Hey Owyn.', 'Hello Owyn, where do you live?'];
const SAY_VOICES = ['Samantha', 'Daniel', 'Karen', 'Fred'];

async function eleven(text: string, file: string) {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return false;
  const voiceId = JSON.parse(readFileSync('tools/fillers/fillers.json', 'utf8')).voiceId;
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=pcm_16000`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'xi-api-key': key },
    body: JSON.stringify({ text, model_id: 'eleven_flash_v2_5' }),
  });
  if (!res.ok) throw new Error(`elevenlabs ${res.status}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return true;
}

function say(text: string, voice: string, file: string) {
  const wav = file.replace(/\.pcm$/, '.wav');
  execFileSync('say', ['-v', voice, '-o', wav, '--file-format=WAVE', '--data-format=LEI16@16000', text]);
  const b = readFileSync(wav);
  writeFileSync(file, b.subarray(b.indexOf('data') + 8));
}

type Clip = { id: string; text: string; pcm: Buffer };
const clips: Clip[] = [];
for (const [i, text] of LINES.entries()) {
  const f = join(dir, `eleven-${i}.pcm`);
  if (existsSync(f) || (await eleven(text, f))) clips.push({ id: `owyn-${i}`, text, pcm: readFileSync(f) });
  for (const v of SAY_VOICES) {
    const g = join(dir, `say-${v}-${i}.pcm`);
    if (!existsSync(g)) say(text, v, g);
    clips.push({ id: `${v}-${i}`, text, pcm: readFileSync(g) });
  }
}
for (const r of real) {
  const b = readFileSync(r);
  clips.push({ id: r, text: '(real)', pcm: b.subarray(0, 4).toString() === 'RIFF' ? b.subarray(b.indexOf('data') + 8) : b });
}

function flux(keyterms: string[], pcm: Buffer): Promise<{ text: string; ms: number }> {
  const stt = new WorkersAIFluxSTT({ accountId, apiKey, model: '@cf/deepgram/flux', keyterms });
  return new Promise((resolve) => {
    let t0 = 0;
    const s = stt.open(RATE, (e) => {
      s.close();
      resolve({ text: e.type === 'error' ? `ERR ${e.error}` : e.transcript, ms: Math.round(performance.now() - t0) });
    });
    const frame = RATE * 2 * 0.02;
    pcm = Buffer.concat([pcm, Buffer.alloc(RATE * 2 * 0.3)]); // a push-to-talk release ~300 ms after the last word
    let i = 0;
    const tick = setInterval(() => {
      if (i < pcm.length) {
        s.push(pcm.subarray(i, i + frame));
        i += frame;
        return;
      }
      clearInterval(tick);
      t0 = performance.now();
      s.forceEnd();
    }, 20); // real time
  });
}

async function nova(keyterms: string[], pcm: Buffer) {
  const t0 = performance.now();
  const text = await new WorkersAIDeepgramSTT({ accountId, apiKey, model: '@cf/deepgram/nova-3', language: 'en', keyterms }).transcribe(pcm, RATE, AbortSignal.timeout(10_000));
  return { text, ms: Math.round(performance.now() - t0) };
}

const VARIANTS: Record<string, string[]> = JSON.parse(process.env.VARIANTS ?? '{"none":[],"Owyn":["Owyn"],"Owyn+Hey Owyn":["Owyn","Hey Owyn"]}');
const hit = (t: string) => /\bowyn\b/i.test(t);
const score: Record<string, { ok: number; fixed: number; n: number; ms: number[] }> = {};
for (const c of clips) {
  for (const [name, kt] of Object.entries(VARIANTS)) {
    for (const [engine, run] of [['flux', flux], ['nova-3', nova]] as const) {
      const r = await run(kt, c.pcm).catch((e: Error) => ({ text: `ERR ${e.message}`, ms: 0 }));
      const fixed = fixName(r.text).text;
      const k = `${engine} [${name}]`;
      const s = (score[k] ??= { ok: 0, fixed: 0, n: 0, ms: [] });
      s.n++;
      s.ok += +hit(r.text);
      s.fixed += +hit(fixed);
      s.ms.push(r.ms);
      if (!hit(r.text)) console.log(`${c.id.padEnd(12)} ${k.padEnd(24)} ${hit(r.text) ? 'ok ' : hit(fixed) ? 'FIX' : 'MISS'} ${r.text}`);
    }
  }
}
console.log('\nengine [keyterms]           heard  after-fix  p50 ms');
for (const [k, s] of Object.entries(score)) {
  const ms = s.ms.sort((a, b) => a - b)[s.ms.length >> 1];
  console.log(`${k.padEnd(28)} ${s.ok}/${s.n}  ${s.fixed}/${s.n}  ${ms}`);
}
