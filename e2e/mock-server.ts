// A stand-in session server for the browser smoke tests: /api/config, /api/models and a scripted text turn over
// shared/protocol.ts. No providers, no secrets.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage, type Viseme } from '../shared/protocol.ts';

export const REPLY = 'Hello from the mock server.';
const RATE = 16000;
const SECONDS = 4;

/** A quiet 180 Hz tone, so the lip sync has an envelope to follow. */
function tone(): Buffer {
  const pcm = Buffer.alloc(RATE * SECONDS * 2);
  for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(6000 * Math.sin((2 * Math.PI * 180 * i) / RATE)), i * 2);
  return pcm;
}

const VISEMES: Viseme[] = Array.from({ length: SECONDS * 4 }, (_, i) => ({ t: i / 4, viseme: ['viseme_aa', 'viseme_O', 'viseme_PP', 'viseme_E'][i % 4]!, weight: 1 }));

export async function startMockServer() {
  const received: ClientMessage[] = [];
  const http = createServer((req, res) => {
    const body = req.url === '/api/config' ? { voice: {} } : req.url === '/api/models' ? { models: [] } : null;
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body ?? {}));
  });
  const wss = new WebSocketServer({ server: http, path: '/ws' });
  wss.on('connection', (ws) => {
    const send = (m: ServerMessage) => ws.send(JSON.stringify(m));
    ws.on('message', (data, binary) => {
      if (binary) return;
      const m = JSON.parse(data.toString()) as ClientMessage;
      received.push(m);
      if (m.type === 'session.start') send({ type: 'session.ready', protocol: PROTOCOL_VERSION, sessionId: 'smoke' });
      if (m.type === 'text.input') {
        send({ type: 'reply.text.delta', text: REPLY });
        send({ type: 'reply.text.done', text: REPLY });
        send({ type: 'audio.start', mimeType: 'audio/pcm', sampleRate: RATE });
        send({ type: 'visemes', items: VISEMES });
        ws.send(tone());
        send({ type: 'turn.end', reason: 'complete' });
      }
    });
  });
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  return {
    port: (http.address() as AddressInfo).port,
    received,
    close: () =>
      new Promise<void>((done) => {
        for (const c of wss.clients) c.terminate();
        http.close(() => done());
      }),
  };
}
