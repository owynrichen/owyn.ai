// WebSocket session client: speaks only shared/protocol.ts, reconnects with backoff, and uses wss on https pages.
import { CLOSE_CODES, PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../shared/protocol';
import { onGuardMessage, sessionStartExtras } from './guard';

export type SessionEvents = {
  onMessage(m: ServerMessage): void;
  onAudio(pcm: ArrayBuffer): void;
  onStatus(status: 'connecting' | 'ready' | 'closed'): void;
};

export class SessionClient {
  private ws: WebSocket | null = null;
  private retry = 0;
  private ready = false;

  constructor(private ev: SessionEvents, private url = defaultUrl()) {
    this.connect();
  }

  get isReady() {
    return this.ready;
  }

  send(m: ClientMessage): boolean {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  private connect() {
    this.ev.onStatus('connecting');
    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () =>
      void sessionStartExtras().then((extra) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'session.start', protocol: PROTOCOL_VERSION, ...extra } satisfies ClientMessage));
      });
    ws.onmessage = (e) => {
      if (e.data instanceof ArrayBuffer) return this.ev.onAudio(e.data);
      let m: ServerMessage;
      try {
        m = JSON.parse(e.data as string);
      } catch {
        return;
      }
      if (m.type === 'session.ready') {
        this.ready = true;
        this.retry = 0;
        this.ev.onStatus('ready');
      }
      onGuardMessage(m);
      this.ev.onMessage(m);
    };
    ws.onclose = (e) => {
      this.ready = false;
      this.ev.onStatus('closed');
      // the server ended the session on purpose (idle, time limit, limits, challenge): wait for the visitor
      if ((Object.values(CLOSE_CODES) as number[]).includes(e.code)) {
        const resume = () => {
          removeEventListener('pointerdown', resume);
          removeEventListener('keydown', resume);
          this.retry = 0;
          this.connect();
        };
        addEventListener('pointerdown', resume);
        addEventListener('keydown', resume);
        return;
      }
      const delay = Math.min(15_000, 500 * 2 ** this.retry++) * (0.75 + Math.random() / 2);
      setTimeout(() => this.connect(), delay);
    };
  }
}

function defaultUrl() {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}
