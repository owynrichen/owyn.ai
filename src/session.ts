// WebSocket session client: speaks only shared/protocol.ts, reconnects with backoff, and uses wss on https pages.
import { CLOSE_CODES, INPUT_SAMPLE_RATE, PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../shared/protocol';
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

  /** `vision`: this page can ask for consent, cover faces and send one picture (src/vision/look.ts); `device`: what voice commands can do here */
  constructor(private ev: SessionEvents, private url = defaultUrl(), private vision = false, private device?: { camera: boolean; kiosk: boolean; calibrate?: boolean; scenes?: boolean; mirror?: boolean; report?: boolean; remember?: boolean; styles?: boolean }) {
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

  /** Binary PCM16 voice input (see shared/protocol.ts). */
  sendAudio(pcm: ArrayBuffer): boolean {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(pcm);
    return true;
  }

  /** Reconnects now if the server paused the session (idle etc.); hands-free speech counts as the visitor acting. */
  wake() {
    this.resume?.();
  }
  private resume: (() => void) | null = null;

  private connect() {
    this.ev.onStatus('connecting');
    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () =>
      void sessionStartExtras().then((extra) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'session.start', protocol: PROTOCOL_VERSION, inputSampleRate: INPUT_SAMPLE_RATE, ...(this.vision ? { vision: true } : {}), ...(this.device ? { device: this.device } : {}), ...extra } satisfies ClientMessage));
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
          this.resume = null;
          removeEventListener('pointerdown', resume);
          removeEventListener('keydown', resume);
          this.retry = 0;
          this.connect();
        };
        this.resume = resume;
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
