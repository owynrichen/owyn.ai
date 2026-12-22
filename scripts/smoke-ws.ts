// End-to-end smoke test against a running session server (real engines):
//   npx tsx scripts/smoke-ws.ts [ws://127.0.0.1:3000/ws] ["question"]
// Checks the event order (deltas -> audio.start -> audio/visemes -> turn.end) and prints latency to first audio.
import WebSocket from 'ws';
import { PROTOCOL_VERSION, type ServerMessage } from '../shared/protocol.ts';

const url = process.argv[2] ?? 'ws://127.0.0.1:3000/ws';
const question = process.argv[3] ?? 'In two short sentences, what are you working on right now?';
const ws = new WebSocket(url);
const seen: string[] = [];
let sent = 0;
let firstDelta = 0;
let firstAudio = 0;
let audioBytes = 0;
let sampleRate = 0;
let visemes = 0;
let reply = '';

ws.on('open', () => ws.send(JSON.stringify({ type: 'session.start', protocol: PROTOCOL_VERSION })));
ws.on('message', (data, isBinary) => {
  if (isBinary) {
    if (!firstAudio) firstAudio = performance.now() - sent;
    audioBytes += (data as Buffer).length;
    if (seen.at(-1) !== 'audio') seen.push('audio');
    return;
  }
  const m = JSON.parse(String(data)) as ServerMessage;
  if (seen.at(-1) !== m.type) seen.push(m.type);
  if (m.type === 'session.ready') {
    sent = performance.now();
    ws.send(JSON.stringify({ type: 'text.input', text: question }));
  } else if (m.type === 'reply.text.delta') {
    if (!firstDelta) firstDelta = performance.now() - sent;
    reply += m.text;
  } else if (m.type === 'audio.start') sampleRate = m.sampleRate;
  else if (m.type === 'visemes') visemes += m.items.length;
  else if (m.type === 'error') console.error('error:', m);
  else if (m.type === 'turn.end') {
    const order = seen.join(' > ');
    console.log({ reply, firstDeltaMs: Math.round(firstDelta), firstAudioMs: Math.round(firstAudio), audioSeconds: audioBytes / 2 / sampleRate, visemes, reason: m.reason, totalMs: Math.round(performance.now() - sent) });
    console.log('order:', order);
    const ok = m.reason === 'complete' && reply && audioBytes > 0 && visemes > 0 && seen.indexOf('reply.text.delta') < seen.indexOf('audio.start') && seen.indexOf('audio.start') < seen.indexOf('audio');
    console.log(ok ? 'PASS' : 'FAIL');
    ws.close();
    process.exitCode = ok ? 0 : 1;
  }
});
