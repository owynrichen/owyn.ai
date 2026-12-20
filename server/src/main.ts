// Session server: serves the built client, /api/health, and the session protocol on /ws (shared/protocol.ts).
// Engines (STT/LLM/TTS or speech-to-speech) plug in behind the session; for now text turns are echoed.
import { createServer, type IncomingMessage } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { randomUUID } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import { config } from './config.ts';
import { loadPersona } from './persona.ts';
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../../shared/protocol.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

async function serveStatic(url: string): Promise<{ body: Buffer; type: string } | null> {
  const path = normalize(decodeURIComponent(url.split('?')[0]!)).replace(/^(\.\.[/\\])+/, '');
  for (const candidate of [join(config.staticDir, path), join(config.staticDir, 'index.html')]) {
    if (!candidate.startsWith(config.staticDir)) continue;
    const s = await stat(candidate).catch(() => null);
    if (s?.isFile()) return { body: await readFile(candidate), type: TYPES[extname(candidate)] ?? 'application/octet-stream' };
  }
  return null;
}

const server = createServer(async (req, res) => {
  if (req.url === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    return;
  }
  const file = req.method === 'GET' ? await serveStatic(req.url ?? '/') : null;
  if (!file) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': file.type }).end(file.body);
});

function originAllowed(req: IncomingMessage) {
  return config.allowedOrigins.length === 0 || config.allowedOrigins.includes(req.headers.origin ?? '');
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws' || !originAllowed(req)) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => runSession(ws));
});

function runSession(ws: WebSocket) {
  const send = (m: ServerMessage) => ws.send(JSON.stringify(m));
  let persona = '';
  // handle messages strictly in order, even when a handler awaits
  let queue = Promise.resolve();
  ws.on('message', (data, isBinary) => {
    queue = queue.then(() => handle(data, isBinary)).catch((err) => {
      console.error('session error', err);
      send({ type: 'error', code: 'internal', message: 'Something went wrong' });
    });
  });
  async function handle(data: unknown, isBinary: boolean) {
    if (isBinary) return; // audio input arrives in Phase 2
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return send({ type: 'error', code: 'bad_json', message: 'Invalid message' });
    }
    if (msg.type === 'session.start') {
      persona = await loadPersona();
      send({ type: 'session.ready', protocol: PROTOCOL_VERSION, sessionId: randomUUID() });
    } else if (msg.type === 'text.input') {
      void persona; // consumed by the LLM adapter in Phase 1
      send({ type: 'reply.text.done', text: `Echo: ${msg.text}` });
      send({ type: 'turn.end' });
    }
  }
}

server.listen(config.port, () => console.log(`owyn-ai listening on :${config.port}`));
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => server.close(() => process.exit(0)));
