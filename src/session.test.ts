// @vitest-environment jsdom
// The session client against a fake WebSocket: the handshake, what it forwards, and when it reconnects.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSE_CODES, INPUT_SAMPLE_RATE, PROTOCOL_VERSION } from '../shared/protocol';
import { SessionClient, type SessionEvents } from './session';
import { onGuardMessage } from './guard';

vi.mock('./guard', () => ({ sessionStartExtras: vi.fn(async () => ({ turnstileToken: 'tok' })), onGuardMessage: vi.fn() }));

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  binaryType = '';
  sent: unknown[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: unknown }) => void;
  onclose?: (e: { code: number }) => void;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: unknown) {
    this.sent.push(d);
  }
  open() {
    this.readyState = 1;
    this.onopen!();
  }
  message(m: unknown) {
    this.onmessage!({ data: typeof m === 'string' || m instanceof ArrayBuffer ? m : JSON.stringify(m) });
  }
  close(code = 1006) {
    this.readyState = 3;
    this.onclose!({ code });
  }
}

const events = () => ({ onMessage: vi.fn(), onAudio: vi.fn(), onStatus: vi.fn() }) satisfies SessionEvents;
const ws = () => FakeSocket.all.at(-1)!;
const ready = () => ws().message({ type: 'session.ready', protocol: PROTOCOL_VERSION, sessionId: 's' });

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('session client', () => {
  it('says it can send a picture only when asked to', async () => {
    for (const vision of [false, true]) {
      new SessionClient(events(), 'ws://x', vision);
      ws().open();
      await vi.advanceTimersByTimeAsync(0);
      expect(JSON.parse(ws().sent[0] as string).vision).toBe(vision ? true : undefined);
    }
  });

  it('connects to /ws on this host and says hello with the guard extras', async () => {
    const ev = events();
    new SessionClient(ev);
    expect(ws().url).toBe(`ws://${location.host}/ws`);
    expect(ws().binaryType).toBe('arraybuffer');
    expect(ev.onStatus).toHaveBeenCalledWith('connecting');
    ws().open();
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(ws().sent[0] as string)).toEqual({ type: 'session.start', protocol: PROTOCOL_VERSION, inputSampleRate: INPUT_SAMPLE_RATE, turnstileToken: 'tok' });
  });

  it('uses wss on https pages', () => {
    vi.stubGlobal('location', { protocol: 'https:', host: 'owyn.example' });
    new SessionClient(events());
    expect(ws().url).toBe('wss://owyn.example/ws');
  });

  it('does not say hello on a socket that closed while the extras were loading', async () => {
    new SessionClient(events(), 'ws://x/ws');
    ws().open();
    ws().readyState = 3;
    await vi.advanceTimersByTimeAsync(0);
    expect(ws().sent).toEqual([]);
  });

  it('sends only once ready, and forwards messages and audio', () => {
    const ev = events();
    const c = new SessionClient(ev, 'ws://x/ws');
    ws().open();
    expect(c.send({ type: 'interrupt' })).toBe(false);
    expect(c.sendAudio(new ArrayBuffer(2))).toBe(false);
    ready();
    expect(c.isReady).toBe(true);
    expect(ev.onStatus).toHaveBeenLastCalledWith('ready');
    expect(c.send({ type: 'interrupt' })).toBe(true);
    const pcm = new ArrayBuffer(4);
    expect(c.sendAudio(pcm)).toBe(true);
    expect(ws().sent).toEqual(['{"type":"interrupt"}', pcm]);
    ws().message(pcm);
    expect(ev.onAudio).toHaveBeenCalledWith(pcm);
    ws().message('not json');
    ws().message({ type: 'service.status', state: 'closed' });
    expect(onGuardMessage).toHaveBeenLastCalledWith({ type: 'service.status', state: 'closed' });
    expect(ev.onMessage).toHaveBeenCalledTimes(2);
    ws().readyState = 2;
    expect(c.send({ type: 'interrupt' })).toBe(false);
    expect(c.sendAudio(pcm)).toBe(false);
  });

  it('reconnects with a growing delay, capped, and reset by a successful session', () => {
    const ev = events();
    const c = new SessionClient(ev, 'ws://x/ws');
    const drop = (delay: number) => {
      const n = FakeSocket.all.length;
      ws().close();
      vi.advanceTimersByTime(delay - 1);
      expect(FakeSocket.all.length).toBe(n);
      vi.advanceTimersByTime(1);
      expect(FakeSocket.all.length).toBe(n + 1);
    };
    drop(500);
    drop(1000);
    drop(2000);
    for (const d of [4000, 8000, 15000, 15000]) drop(d);
    ready();
    drop(500);
    expect(c.isReady).toBe(false);
    expect(ev.onStatus).toHaveBeenCalledWith('closed');
    c.wake(); // nothing to wake while reconnecting by itself
  });

  it.each([...Object.values(CLOSE_CODES)])('a deliberate close (%i) waits for the visitor', (code) => {
    const c = new SessionClient(events(), 'ws://x/ws');
    ws().close(code);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all.length).toBe(1);
    dispatchEvent(new Event('pointerdown'));
    expect(FakeSocket.all.length).toBe(2);
    dispatchEvent(new Event('keydown'));
    c.wake();
    expect(FakeSocket.all.length).toBe(2);
  });

  it('wake() reconnects a paused session', () => {
    const c = new SessionClient(events(), 'ws://x/ws');
    ws().close(CLOSE_CODES.idle);
    c.wake();
    expect(FakeSocket.all.length).toBe(2);
    dispatchEvent(new Event('keydown'));
    expect(FakeSocket.all.length).toBe(2);
  });
});
