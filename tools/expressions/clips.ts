// Clay clips of the scripted conversations in the real client, in headless Chrome: a stand-in session server, and the
// visitor's speech as a tone through a fake microphone (so he hears, thinks and talks as with a person).
// Usage: npx tsx tools/expressions/clips.ts <outDir> [--root <checkout>] [--label after] [--only joke,serious]
//   --root: film another checkout (the version before a change); it needs node_modules. Silent video.
//   --textured: with his skin, for Owyn's review on the share only (an agent never opens these). Else clay.
//   --plain: only the scenario's name on the picture, so versions can be compared blind.
import { createServer as createHttp } from 'node:http';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { WebSocketServer } from 'ws';
import { PROTOCOL_VERSION, type ServerMessage } from '../../shared/protocol.ts';
import { findChrome } from '../lipsync/audio.ts';
import { SCENARIOS, trackOf, type Scenario } from './scenarios.ts';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const out = resolve(args[0] ?? 'expression-clips');
const root = resolve(opt('root', '.'));
const label = opt('label', 'after');
const only = opt('only', '').split(',').filter(Boolean);
const RATE = 16000;
const PORT = 4300;
const [W, H] = [420, 520];

function wav(pcm: Int16Array): Buffer {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + pcm.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(pcm.length * 2, 40);
  pcm.forEach((v, i) => b.writeInt16LE(v, 44 + i * 2));
  return b;
}
/** a wavering tone in the given stretches, silence between */
function tone(seconds: number, on: (t: number) => boolean, level: number) {
  return Int16Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const t = i / RATE;
    return on(t) ? Math.round(level * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) * Math.sin(2 * Math.PI * 180 * t)) : 0;
  });
}

const after = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The stand-in server for one scenario. `done` resolves when his reply has been sent, with the seconds it takes to say. */
async function mock(s: Scenario) {
  const { track, seconds } = trackOf(s.reply);
  let finished: (s: number) => void;
  const done = new Promise<number>((r) => (finished = r));
  const http = createHttp((req, res) => {
    const body = req.url === '/api/config' ? { voice: {} } : req.url === '/api/models' ? { models: [] } : null;
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body ?? {}));
  });
  const wss = new WebSocketServer({ server: http, path: '/ws' });
  wss.on('connection', (ws) => {
    const send = (m: ServerMessage) => ws.send(JSON.stringify(m));
    // the partial transcripts follow the script's clock from the first audio frame
    let heard = false;
    let answered = false;
    const timers: NodeJS.Timeout[] = [];
    ws.on('message', async (data, binary) => {
      if (binary) {
        if (heard) return;
        heard = true;
        const from = s.bursts[0]![0];
        for (const [start, length, text] of s.bursts) timers.push(setTimeout(() => send({ type: 'transcript.partial', text }), (start - from + length * 0.8) * 1000));
        return;
      }
      const m = JSON.parse(String(data)) as { type: string };
      if (m.type === 'session.start') send({ type: 'session.ready', protocol: PROTOCOL_VERSION, sessionId: 'clips' });
      // the client ends the utterance at each long pause: answer after the last burst only
      const last = s.bursts.at(-1)!;
      if (m.type !== 'audio.end' || answered) return;
      answered = true;
      timers.forEach(clearTimeout);
      send({ type: 'transcript.final', text: last[2] });
      send({ type: 'mood', mood: s.mood });
      await after(900);
      send({ type: 'reply.text.delta', text: s.reply });
      send({ type: 'reply.text.done', text: s.reply });
      send({ type: 'audio.start', mimeType: 'audio/pcm', sampleRate: RATE });
      send({ type: 'visemes', items: track });
      const pcm = tone(seconds, (t) => track.findLast((v) => v.t <= t)?.viseme !== 'viseme_sil', 7000);
      ws.send(Buffer.from(pcm.buffer));
      send({ type: 'turn.end', reason: 'complete', ...(s.joke ? { joke: true } : {}) });
      finished(seconds);
    });
  });
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  return {
    port: (http.address() as AddressInfo).port,
    done,
    close: () => new Promise<void>((r) => {
      for (const c of wss.clients) c.terminate();
      http.close(() => r());
    }),
  };
}

mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'owyn-expr-'));
try {
  for (const s of SCENARIOS.filter((x) => !only.length || only.includes(x.id))) {
    // the utterance as one piece with short gaps, so the client hears one turn with pauses in it
    const first = s.bursts[0]![0];
    const end = s.bursts.at(-1)![0] + s.bursts.at(-1)![1];
    const gaps = s.bursts.slice(1).map(([start], i) => [s.bursts[i]![0] + s.bursts[i]![1], start]);
    const lead = 3;
    const speaking = (t: number) => {
      const u = t - lead + first;
      // pauses long enough to see him react, short enough not to end the turn
      return u >= first && u < end && !gaps.some(([a, b]) => u >= a! && u < Math.min(b!, a! + 0.3));
    };
    const mic = join(tmp, `${s.id}.wav`);
    writeFileSync(mic, wav(tone(60, speaking, 12000)));

    const server = await mock(s);
    process.env.API_PORT = String(server.port);
    const vite = await createServer({ root, configFile: join(root, 'vite.config.ts'), cacheDir: join(tmp, 'vite'), logLevel: 'silent', server: { port: PORT, host: '127.0.0.1' } });
    await vite.listen();
    const browser = await chromium.launch({ executablePath: findChrome(), args: ['--use-angle=metal', '--enable-gpu', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${mic}%noloop`] });
    try {
      const context = await browser.newContext({ viewport: { width: W, height: H }, permissions: ['microphone'], recordVideo: { dir: tmp, size: { width: W, height: H } } });
      const page = await context.newPage();
      const logged: string[] = [];
      page.on('console', (m) => logged.push(m.text()));
      await page.goto(`${vite.resolvedUrls!.local[0]}?${args.includes('--textured') ? '' : 'clay=skin&'}body=0&tier=high&renderer=webgl&vad=energy&fillers=0&hangover=700`);
      for (let i = 0; i < 300 && !logged.some((l) => l.includes('head.glb loaded')); i++) await page.waitForTimeout(100);
      await page.addStyleTag({ content: '#app > :not(:has(canvas.avatar-canvas)), .intro, .toast, .ai-label, .caption, #ai-disclosure { visibility: hidden !important } #clip-label { position: fixed; left: 8px; top: 6px; font: 15px sans-serif; color: #fff; z-index: 99 }' });
      await page.evaluate((t) => document.body.appendChild(Object.assign(document.createElement('div'), { id: 'clip-label', textContent: t })), args.includes('--plain') ? s.id : `${s.id} · ${label}`);
      await page.evaluate(() => (document.getElementById('start-btn') as HTMLButtonElement).click());
      const seconds = await Promise.race([server.done, after(60_000).then(() => 0)]);
      if (!seconds) throw new Error(`${s.id}: no reply was asked for\n${logged.slice(-20).join('\n')}`);
      await page.waitForTimeout((seconds + 3) * 1000);
      const video = page.video()!;
      await context.close();
      renameSync(await video.path(), join(out, `${s.id}-${label}.webm`));
      console.log(`${s.id}-${label}.webm`);
    } finally {
      await browser.close();
      await vite.close();
      await server.close();
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
