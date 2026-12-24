import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import { WorkersAIFluxSTT } from '../src/engines/workers-ai-flux-stt.ts';
import type { SttTurnEvent } from '../src/engines/types.ts';

// a fake Flux: the test scripts its events; ForceEndTurn answers with EndOfTurn for the current transcript
let wss: WebSocketServer | null = null;
afterEach(() => wss?.close());

async function fake(onForce: (ws: WebSocket) => void) {
  wss = new WebSocketServer({ port: 0 });
  await new Promise((r) => wss!.once('listening', r));
  const conn = new Promise<WebSocket>((resolve) =>
    wss!.on('connection', (ws) => {
      ws.on('message', (d, binary) => {
        if (!binary && JSON.parse(String(d)).type === 'ForceEndTurn') onForce(ws);
      });
      resolve(ws);
    }),
  );
  const port = (wss.address() as { port: number }).port;
  const stt = new WorkersAIFluxSTT({ accountId: 'a', apiKey: 'k', model: 'flux', baseUrl: `ws://127.0.0.1:${port}` });
  return { stt, conn };
}
const msg = (ws: WebSocket, event: string, transcript = '') => ws.send(JSON.stringify({ type: 'TurnInfo', event, transcript }));
const tick = () => new Promise((r) => setTimeout(r, 30));

describe('WorkersAIFluxSTT', () => {
  it('hands-free: Flux ends the turn, eager events pass through', async () => {
    const { stt, conn } = await fake(() => {});
    const events: SttTurnEvent[] = [];
    const s = stt.open(16000, (e) => events.push(e));
    s.push(Buffer.alloc(640));
    const ws = await conn;
    msg(ws, 'EagerEndOfTurn', 'Hey Owyn');
    msg(ws, 'EndOfTurn', 'Hey Owyn');
    await tick();
    expect(events).toEqual([
      { type: 'eager', transcript: 'Hey Owyn' },
      { type: 'end', transcript: 'Hey Owyn', forced: false },
    ]);
  });

  it('push-to-talk: a pause while holding ends nothing; the release ends the turn with all of it', async () => {
    const { stt, conn } = await fake((ws) => msg(ws, 'EndOfTurn', 'tell me about your plane'));
    const events: SttTurnEvent[] = [];
    const s = stt.open(16000, (e) => events.push(e), { hold: true });
    s.push(Buffer.alloc(640));
    const ws = await conn;
    msg(ws, 'EagerEndOfTurn', 'Hey Owyn');
    msg(ws, 'EndOfTurn', 'Hey Owyn');
    msg(ws, 'StartOfTurn');
    msg(ws, 'Update', 'tell me');
    await tick();
    expect(events).toEqual([]);
    s.forceEnd();
    await tick();
    expect(events).toEqual([{ type: 'end', transcript: 'Hey Owyn tell me about your plane', forced: true }]);
  });

  it('push-to-talk: released after Flux already ended the turn: answers at once with what it held', async () => {
    let forced = false;
    const { stt, conn } = await fake(() => (forced = true));
    const events: SttTurnEvent[] = [];
    const s = stt.open(16000, (e) => events.push(e), { hold: true });
    s.push(Buffer.alloc(640));
    const ws = await conn;
    msg(ws, 'EndOfTurn', 'Hey Owyn, how are you?');
    await tick();
    s.forceEnd();
    expect(events).toEqual([{ type: 'end', transcript: 'Hey Owyn, how are you?', forced: true }]);
    await tick();
    expect(forced).toBe(false);
  });
});
