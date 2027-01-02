import { afterEach, describe, expect, it, vi } from 'vitest';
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
/** once the client has read everything sent so far: it answers a ping in turn, after its own earlier messages */
const roundTrip = (ws: WebSocket) =>
  new Promise((r) => {
    ws.once('pong', r);
    ws.ping();
  });

describe('WorkersAIFluxSTT', () => {
  it('hands-free: Flux ends the turn, eager events pass through', async () => {
    const { stt, conn } = await fake(() => {});
    const events: SttTurnEvent[] = [];
    const s = stt.open(16000, (e) => events.push(e));
    s.push(Buffer.alloc(640));
    const ws = await conn;
    msg(ws, 'EagerEndOfTurn', 'Hey Owyn');
    msg(ws, 'EndOfTurn', 'Hey Owyn');
    await roundTrip(ws);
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
    await roundTrip(ws);
    expect(events).toEqual([]);
    s.forceEnd();
    await vi.waitFor(() => expect(events).toHaveLength(1));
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
    await roundTrip(ws);
    s.forceEnd();
    expect(events).toEqual([{ type: 'end', transcript: 'Hey Owyn, how are you?', forced: true }]);
    await roundTrip(ws);
    expect(forced).toBe(false);
  });

  it('reports Flux errors, an HTTP refusal and an early close once, with what was heard', async () => {
    const { stt, conn } = await fake(() => {});
    const events: SttTurnEvent[] = [];
    stt.open(16000, (e) => events.push(e));
    const ws = await conn;
    ws.send('junk');
    msg(ws, 'Update', 'so far');
    ws.send(JSON.stringify({ type: 'Error', description: 'bad audio' }));
    ws.close();
    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events).toEqual([{ type: 'error', transcript: 'so far', error: 'bad audio' }]);
  });

  it('reports a close before the end of turn, and a refused handshake', async () => {
    const { stt, conn } = await fake(() => {});
    const events: SttTurnEvent[] = [];
    stt.open(16000, (e) => events.push(e));
    (await conn).close();
    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events).toMatchObject([{ type: 'error', error: 'flux closed before end of turn' }]);
    wss!.options.verifyClient = (_info: unknown, done: (ok: boolean, code: number) => void) => done(false, 401);
    events.length = 0;
    stt.open(16000, (e) => events.push(e));
    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events).toMatchObject([{ type: 'error', error: expect.stringContaining('401') }]);
  });

  it('queues audio and the forced end until the socket opens', async () => {
    const { stt, conn } = await fake((ws) => msg(ws, 'EndOfTurn', 'quick one'));
    const events: SttTurnEvent[] = [];
    const s = stt.open(16000, (e) => events.push(e));
    expect(s.connected).toBe(false);
    s.push(Buffer.alloc(640));
    s.forceEnd();
    await conn;
    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events).toEqual([{ type: 'end', transcript: 'quick one', forced: true }]);
  });

  it('push-to-talk: released after Flux already ended the turn, with nothing said since', async () => {
    const { stt, conn } = await fake(() => {});
    const events: SttTurnEvent[] = [];
    const s = stt.open(16000, (e) => events.push(e), { hold: true });
    const ws = await conn;
    msg(ws, 'EndOfTurn', 'all of it');
    await roundTrip(ws);
    s.forceEnd();
    s.push(Buffer.alloc(2));
    expect(events).toEqual([{ type: 'end', transcript: 'all of it', forced: true }]);
  });

  it('close() ends the stream without events', async () => {
    const { stt, conn } = await fake(() => {});
    const events: SttTurnEvent[] = [];
    const s = stt.open(16000, (e) => events.push(e));
    const ws = await conn;
    const got = new Promise((r) => ws.on('message', (d) => r(String(d))));
    await vi.waitFor(() => expect(s.connected).toBe(true));
    expect(s.connected).toBe(true);
    s.close();
    s.close();
    s.forceEnd();
    expect(await got).toBe(JSON.stringify({ type: 'CloseStream' }));
    expect(events).toEqual([]);
  });

  it('ignores messages that are not objects or have odd fields', async () => {
    const { stt, conn } = await fake(() => {});
    const events: SttTurnEvent[] = [];
    stt.open(16000, (e) => events.push(e));
    const ws = await conn;
    for (const m of ['null', '5', 'junk', '{"event":"Update","transcript":5}']) ws.send(m);
    msg(ws, 'EndOfTurn', 'hi');
    await roundTrip(ws);
    expect(events).toEqual([{ type: 'end', transcript: 'hi', forced: false }]);
  });

  it('puts the thresholds and keyterms in the URL', () => {
    const url = new URL(new WorkersAIFluxSTT({ accountId: 'acc', apiKey: 'k', model: '@cf/deepgram/flux', eotThreshold: 0.7, eagerEotThreshold: 0.5, eotTimeoutMs: 3000, keyterms: ['Owyn'] }).url(16000));
    expect(url.host).toBe('api.cloudflare.com');
    expect(Object.fromEntries(url.searchParams)).toEqual({ encoding: 'linear16', sample_rate: '16000', eot_threshold: '0.7', eager_eot_threshold: '0.5', eot_timeout_ms: '3000', keyterm: 'Owyn' });
  });
});
