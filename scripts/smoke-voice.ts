// End-to-end voice turns against a running session server (real STT/LLM/TTS):
//   npx tsx scripts/smoke-voice.ts <utterance.wav|.pcm (16 kHz mono s16le)>[,more.wav...] [ws://127.0.0.1:3000/ws] [runs]
// Streams the audio in 20 ms frames at real time, sends audio.end, and prints the transcript and latencies measured
// from audio.end (what a visitor waits after they stop talking, minus the client's VAD wait and player lead), plus the
// server's stage times from turn.end. With several files or runs, the turns go one after another in one session and a
// p50 summary is printed at the end. HANGOVER=<ms> simulates the client's VAD: after the clip, silence frames are
// streamed for that long (or until the server's input.endpoint, with STT_MODE=stream) before audio.end, and all
// times are from the end of speech, i.e. perceived TTFA minus the player lead. Spend: each turn is one STT, one LLM, 1-3 guard and 1-3 TTS calls.
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { INPUT_SAMPLE_RATE, PROTOCOL_VERSION, type ServerMessage, type TurnTimings } from '../shared/protocol.ts';

const [files, url = 'ws://127.0.0.1:3000/ws', runsArg = '1'] = process.argv.slice(2);
if (!files) throw new Error('usage: smoke-voice.ts <file[,file...]> [url] [runs]');
const clips = files.split(',').map((f) => {
  const b = readFileSync(f);
  return b.subarray(0, 4).toString() === 'RIFF' ? b.subarray(b.indexOf('data') + 8) : b;
});
const runs = Number(runsArg);
const ws = new WebSocket(url);
const results: Array<Record<string, number>> = [];
let failed = false;

let ended = 0;
let t: Record<string, number> = {};
let transcript = '';
let reply = '';
let turn = 0;
const mark = (k: string) => (t[k] ??= Math.round(performance.now() - ended));

const hangover = Number(process.env.HANGOVER ?? 0);
let endpointed = false;

async function sendTurn() {
  const pcm = clips[turn % clips.length]!;
  t = {};
  transcript = reply = '';
  const frame = INPUT_SAMPLE_RATE * 2 * 0.02;
  for (let i = 0; i < pcm.length; i += frame) {
    ws.send(pcm.subarray(i, i + frame));
    await new Promise((r) => setTimeout(r, 20));
  }
  ended = performance.now();
  endpointed = false;
  const silence = Buffer.alloc(frame);
  for (let ms = 0; ms < hangover && !endpointed; ms += 20) {
    ws.send(silence);
    await new Promise((r) => setTimeout(r, 20));
  }
  if (!endpointed) mark('audioEndMs');
  ws.send(JSON.stringify({ type: 'audio.end' }));
}

const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];

ws.on('open', () => ws.send(JSON.stringify({ type: 'session.start', protocol: PROTOCOL_VERSION, inputSampleRate: INPUT_SAMPLE_RATE })));
ws.on('message', async (data, isBinary) => {
  if (isBinary) return void mark('firstAudioMs');
  const m = JSON.parse(String(data)) as ServerMessage;
  if (m.type === 'session.ready') void sendTurn();
  else if (m.type === 'input.endpoint') {
    endpointed = true;
    mark('endpointMs');
  }
  else if (m.type === 'transcript.final') {
    mark('transcriptMs');
    transcript = m.text;
  } else if (m.type === 'ui.command') console.log('ui.command', m.command);
  else if (m.type === 'reply.text.delta') {
    mark('firstTextMs');
    reply += m.text;
  } else if (m.type === 'error') console.error('error:', m);
  else if (m.type === 'turn.end') {
    mark('turnEndMs');
    const { models, ...server } = (m.timings ?? {}) as TurnTimings;
    console.log({ transcript, reply, ...t, reason: m.reason, server, models });
    if (!transcript) failed = true;
    results.push({ ...t, ...(server as Record<string, number>) });
    turn++;
    if (turn < runs * clips.length) {
      await new Promise((r) => setTimeout(r, 1500));
      return void sendTurn();
    }
    if (results.length > 1) {
      const keys = [...new Set(results.flatMap((r) => Object.keys(r)))];
      for (const p of [0.5, 0.9]) {
        console.log(`p${p * 100} over ${results.length} turns:`, Object.fromEntries(keys.map((k) => [k, q(results.map((r) => r[k]!).filter((v) => v !== undefined), p)])));
      }
    }
    console.log(failed ? 'FAIL' : 'PASS');
    process.exitCode = failed ? 1 : 0;
    ws.close();
  }
});
