// End-to-end voice turn against a running session server (real STT/LLM/TTS):
//   npx tsx scripts/smoke-voice.ts <utterance.wav|.pcm (16 kHz mono s16le)> [ws://127.0.0.1:3000/ws]
// Streams the audio in 20 ms frames at real time, sends audio.end, and prints the transcript and latencies measured
// from audio.end (what a visitor waits after they stop talking).
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { INPUT_SAMPLE_RATE, PROTOCOL_VERSION, type ServerMessage } from '../shared/protocol.ts';

const file = process.argv[2];
const url = process.argv[3] ?? 'ws://127.0.0.1:3000/ws';
if (!file) throw new Error('usage: smoke-voice.ts <file> [url]');
let pcm = readFileSync(file);
if (pcm.subarray(0, 4).toString() === 'RIFF') pcm = pcm.subarray(pcm.indexOf('data') + 8);
const ws = new WebSocket(url);
let ended = 0;
const t: Record<string, number> = {};
const mark = (k: string) => (t[k] ??= Math.round(performance.now() - ended));
let transcript = '';
let reply = '';

ws.on('open', () => ws.send(JSON.stringify({ type: 'session.start', protocol: PROTOCOL_VERSION, inputSampleRate: INPUT_SAMPLE_RATE })));
ws.on('message', async (data, isBinary) => {
  if (isBinary) return void mark('firstAudioMs');
  const m = JSON.parse(String(data)) as ServerMessage;
  if (m.type === 'session.ready') {
    const frame = INPUT_SAMPLE_RATE * 2 * 0.02;
    for (let i = 0; i < pcm.length; i += frame) {
      ws.send(pcm.subarray(i, i + frame));
      await new Promise((r) => setTimeout(r, 20));
    }
    ended = performance.now();
    ws.send(JSON.stringify({ type: 'audio.end' }));
  } else if (m.type === 'transcript.final') {
    mark('transcriptMs');
    transcript = m.text;
  } else if (m.type === 'ui.command') {
    console.log('ui.command', m.command);
  } else if (m.type === 'reply.text.delta') {
    mark('firstTextMs');
    reply += m.text;
  } else if (m.type === 'error') console.error('error:', m);
  else if (m.type === 'turn.end') {
    mark('turnEndMs');
    console.log({ transcript, reply, ...t, reason: m.reason });
    console.log(transcript ? 'PASS' : 'FAIL');
    process.exitCode = transcript ? 0 : 1;
    ws.close();
  }
});
