// Per-stage latency probe for the voice cascade (docs/architecture/latency.md). Calls each provider directly, a few
// times, and prints min/p50/max in ms. Needs the prod env without writing secrets to disk, e.g.:
//   sops exec-env deploy/k8s/overlays/prod/secret.enc.yaml 'CF_ACCOUNT_ID=... LLM_MODEL=... ELEVENLABS_VOICE_ID=... \
//     npx tsx scripts/latency-probe.ts utterance.wav [runs]'
// Spend: about (runs x 7) small paid calls; keep runs low.
import { readFileSync } from 'node:fs';

const [file, runsArg] = process.argv.slice(2);
if (!file) throw new Error('usage: latency-probe.ts <16 kHz mono wav> [runs]');
const runs = Number(runsArg ?? 5);
const e = (k: string) => process.env[k] ?? '';
const acct = e('CF_ACCOUNT_ID');
const cfToken = e('CF_API_TOKEN') || e('LLM_API_KEY');
const cf = (model: string) => `https://api.cloudflare.com/client/v4/accounts/${acct}/ai/run/${model}`;
const wav = readFileSync(file);
const persona = readFileSync(e('PERSONA_FILE') || 'deploy/k8s/overlays/prod/persona.md', 'utf8');

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
  return `n=${s.length} min ${Math.round(s[0]!)} p50 ${Math.round(q(0.5))} p90 ${Math.round(q(0.9))} max ${Math.round(s.at(-1)!)}`;
};

async function time(label: string, fn: () => Promise<unknown>, n = runs) {
  const xs: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    try {
      const r = await fn();
      xs.push(typeof r === 'number' ? r : performance.now() - t);
    } catch (err) {
      console.log(`${label}: error ${String(err).slice(0, 200)}`);
      return;
    }
  }
  console.log(`${label.padEnd(44)} ${stats(xs)}`);
}

async function cfRun(model: string, body: unknown) {
  const r = await fetch(cf(model), { method: 'POST', headers: { authorization: `Bearer ${cfToken}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = (await r.json()) as { success?: boolean; errors?: unknown };
  if (!r.ok || j.success === false) throw new Error(`${r.status} ${JSON.stringify(j.errors)}`);
  return j;
}

/** ms to first content token and to the first complete sentence (>= 20 chars). */
async function llm(model: string, extra: Record<string, unknown>, mark: 'token' | 'sentence') {
  const t = performance.now();
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/ai/v1/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${cfToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...extra, model, stream: true, max_tokens: 120, messages: [{ role: 'system', content: persona }, { role: 'user', content: 'Hey Owyn, what are you working on these days?' }] }),
  });
  if (!r.ok || !r.body) throw new Error(`LLM ${r.status} ${await r.text()}`);
  let text = '';
  const dec = new TextDecoder();
  for await (const chunk of r.body) {
    for (const line of dec.decode(chunk as Uint8Array, { stream: true }).split('\n')) {
      if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
      try {
        const d = JSON.parse(line.slice(5)).choices?.[0]?.delta?.content;
        if (d) text += d;
      } catch {}
    }
    if (mark === 'token' && text) break;
    if (mark === 'sentence' && /[.!?]\s/.test(text) && text.length >= 20) break;
  }
  const ms = performance.now() - t;
  await r.body.cancel().catch(() => {});
  return ms;
}

/** ms to the first audio bytes from ElevenLabs. */
async function tts(model: string, query = '') {
  const t = performance.now();
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${e('ELEVENLABS_VOICE_ID')}/stream/with-timestamps?output_format=pcm_24000${query}`, {
    method: 'POST',
    headers: { 'xi-api-key': e('ELEVENLABS_API_KEY'), 'content-type': 'application/json' },
    body: JSON.stringify({ text: "Honestly, mostly this: a talking version of me.", model_id: model }),
  });
  if (!r.ok || !r.body) throw new Error(`TTS ${r.status} ${await r.text()}`);
  const reader = r.body.getReader();
  await reader.read();
  const ms = performance.now() - t;
  await reader.cancel().catch(() => {});
  return ms;
}

const b64 = wav.toString('base64');
const sentence = [{ role: 'user', content: 'what are you working on?' }, { role: 'assistant', content: 'Honestly, mostly this: a talking version of me.' }];
const model = e('LLM_MODEL');
const extra = JSON.parse(e('LLM_EXTRA_BODY') || '{}');

await time('stt whisper-large-v3-turbo', () => cfRun('@cf/openai/whisper-large-v3-turbo', { audio: b64, task: 'transcribe', language: 'en', vad_filter: true }));
await time('stt deepgram nova-3 (Workers AI)', () => cfRun('@cf/deepgram/nova-3', { audio: { body: b64, contentType: 'audio/wav' } }), 3);
await time('guard llama-guard-3-8b (input)', () => cfRun('@cf/meta/llama-guard-3-8b', { messages: [sentence[0]], max_tokens: 20, temperature: 0 }));
await time('guard llama-guard-3-8b (sentence)', () => cfRun('@cf/meta/llama-guard-3-8b', { messages: sentence, max_tokens: 20, temperature: 0 }));
await time(`llm ${model} first token`, () => llm(model, extra, 'token'));
await time(`llm ${model} first sentence`, () => llm(model, extra, 'sentence'));
const fallback = e('LLM_FALLBACK_MODEL');
if (fallback) {
  const fbExtra = JSON.parse(e('LLM_FALLBACK_EXTRA_BODY') || e('LLM_EXTRA_BODY') || '{}');
  await time(`llm fallback ${fallback} first token`, () => llm(fallback, fbExtra, 'token'));
  await time(`llm fallback ${fallback} first sentence`, () => llm(fallback, fbExtra, 'sentence'));
}
await time('llm llama-3.1-8b-instruct-fast first sentence', () => llm('@cf/meta/llama-3.1-8b-instruct-fast', {}, 'sentence'), 3);
await time('tts eleven_flash_v2_5 first bytes', () => tts('eleven_flash_v2_5'));
await time('tts eleven_flash_v2_5 osl=3 first bytes', () => tts('eleven_flash_v2_5', '&optimize_streaming_latency=3'), 3);
await time('tts eleven_turbo_v2_5 first bytes', () => tts('eleven_turbo_v2_5'), 3);
