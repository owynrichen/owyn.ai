// Session server: serves the built client, /api/health, and the session protocol on /ws (shared/protocol.ts).
// The conversation engine (server/src/engines) is chosen by env; each session keeps a short history and runs one turn
// at a time.
import { createServer, type IncomingMessage } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { randomUUID } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import { config } from './config.ts';
import { loadPersona } from './persona.ts';
import { createEngine } from './engines/index.ts';
import type { ChatMessage } from './engines/types.ts';
import { MAX_INPUT_CHARS, PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../../shared/protocol.ts';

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
  // only extensionless paths (client routes) fall back to index.html; a missing asset is a 404
  const candidates = [join(config.staticDir, path)];
  if (!extname(path)) candidates.push(join(config.staticDir, 'index.html'));
  for (const candidate of candidates) {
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

const engine = createEngine();

function runSession(ws: WebSocket) {
  const sessionId = randomUUID();
  const send = (m: ServerMessage) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  };
  const sendAudio = (pcm: Buffer) => {
    if (ws.readyState === ws.OPEN) ws.send(pcm, { binary: true });
  };
  let persona: string | null = null;
  const history: ChatMessage[] = [];
  let turn: AbortController | null = null;
  const turnTimes: number[] = [];

  ws.on('close', () => turn?.abort());
  ws.on('message', (data, isBinary) => {
    if (isBinary) return; // audio input arrives in Phase 2
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return send({ type: 'error', code: 'bad_json', message: 'Invalid message' });
    }
    if (msg.type === 'session.start') {
      if (msg.protocol !== PROTOCOL_VERSION) {
        return send({ type: 'error', code: 'protocol', message: `Protocol ${PROTOCOL_VERSION} required; reload the page` });
      }
      loadPersona()
        .then((p) => {
          persona = p;
          send({ type: 'session.ready', protocol: PROTOCOL_VERSION, sessionId });
        })
        .catch((err) => {
          console.error('persona load failed', err);
          send({ type: 'error', code: 'internal', message: 'Something went wrong' });
        });
    } else if (msg.type === 'interrupt') {
      turn?.abort();
    } else if (msg.type === 'text.input') {
      startTurn(String(msg.text ?? '').trim());
    }
  });

  function startTurn(text: string) {
    if (persona === null) return send({ type: 'error', code: 'bad_request', message: 'Send session.start first' });
    if (!text) return send({ type: 'error', code: 'bad_request', message: 'Empty message' });
    if (text.length > MAX_INPUT_CHARS) return send({ type: 'error', code: 'too_long', message: `Keep it under ${MAX_INPUT_CHARS} characters` });
    if (turn) return send({ type: 'error', code: 'busy', message: 'Still answering the last question' });
    const now = Date.now();
    while (turnTimes.length && now - turnTimes[0]! > 60_000) turnTimes.shift();
    if (turnTimes.length >= config.limits.turnsPerMinute) {
      return send({ type: 'error', code: 'rate_limited', message: 'Slow down a little and try again in a minute' });
    }
    turnTimes.push(now);

    const ctl = new AbortController();
    turn = ctl;
    const started = performance.now();
    let firstAudio = 0;
    engine
      .runTextTurn(text, { persona, history: history.slice(), signal: ctl.signal }, {
        send,
        sendAudio: (pcm) => {
          if (!firstAudio) firstAudio = performance.now() - started;
          sendAudio(pcm);
        },
      })
      .then(({ reply }) => {
        history.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
        history.splice(0, Math.max(0, history.length - config.limits.historyTurns * 2));
        send({ type: 'turn.end', reason: ctl.signal.aborted ? 'interrupted' : 'complete' });
      })
      .catch((err) => {
        if (ctl.signal.aborted) return send({ type: 'turn.end', reason: 'interrupted' });
        console.error(`session ${sessionId} turn failed:`, err instanceof Error ? err.message : err);
        ctl.abort();
        send({ type: 'error', code: 'engine', message: 'Owyn lost his train of thought. Try again?' });
        send({ type: 'turn.end', reason: 'error' });
      })
      .finally(() => {
        if (turn === ctl) turn = null;
        console.log(`session ${sessionId.slice(0, 8)} turn ${Math.round(performance.now() - started)}ms, first audio ${Math.round(firstAudio)}ms`);
      });
  }
}

server.listen(config.port, () => console.log(`owyn-ai listening on :${config.port}`));
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => server.close(() => process.exit(0)));
