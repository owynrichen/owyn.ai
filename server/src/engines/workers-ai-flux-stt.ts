// Streaming STT adapter for Deepgram Flux on Workers AI (@cf/deepgram/flux) over WebSocket: the visitor's PCM is
// forwarded while they talk, and Flux decides the end of the turn semantically (EndOfTurn, with EagerEndOfTurn /
// TurnResumed when an eager threshold is set). Verified against the live API 2026-12-23: query options encoding,
// sample_rate, eot_threshold, eager_eot_threshold, eot_timeout_ms, keyterm (repeatable); bearer auth header; control
// messages CloseStream, ForceEndTurn, Configure. The handshake takes 0.5-1.3 s, so audio is queued until it opens; an
// idle socket is closed after ~5 s (the proxy's KeepAlive is rejected by Flux), so streams can't be pre-opened.
import WebSocket from 'ws';
import type { SttTurnEvent, StreamingSTT, StreamingSTTSession } from './types.ts';

export type FluxOptions = {
  accountId: string;
  apiKey: string;
  model: string;
  keyterms?: string[];
  /** 0.5-0.9; Flux default 0.7 */
  eotThreshold?: number;
  /** 0.3-0.9; empty = no EagerEndOfTurn/TurnResumed events */
  eagerEotThreshold?: number;
  /** a turn ends this long after speech regardless of confidence; Flux default 5000 */
  eotTimeoutMs?: number;
  /** tests: another endpoint than Workers AI */
  baseUrl?: string;
};

type FluxMessage = { type?: string; event?: string; transcript?: string; end_of_turn_confidence?: number; description?: string };

export class WorkersAIFluxSTT implements StreamingSTT {
  constructor(private o: FluxOptions) {}

  get model() {
    return this.o.model;
  }

  url(sampleRate: number) {
    const q = new URLSearchParams({ encoding: 'linear16', sample_rate: String(sampleRate) });
    if (this.o.eotThreshold) q.set('eot_threshold', String(this.o.eotThreshold));
    if (this.o.eagerEotThreshold) q.set('eager_eot_threshold', String(this.o.eagerEotThreshold));
    if (this.o.eotTimeoutMs) q.set('eot_timeout_ms', String(this.o.eotTimeoutMs));
    for (const k of this.o.keyterms ?? []) q.append('keyterm', k);
    return `${this.o.baseUrl ?? `wss://api.cloudflare.com/client/v4/accounts/${this.o.accountId}/ai/run`}/${this.o.model}?${q}`;
  }

  open(sampleRate: number, onEvent: (e: SttTurnEvent) => void, opts: { hold?: boolean } = {}): StreamingSTTSession {
    const ws = new WebSocket(this.url(sampleRate), { headers: { authorization: `Bearer ${this.o.apiKey}` } });
    const queue: Buffer[] = [];
    let closed = false;
    let ended = false;
    let forced = false;
    let last = '';
    // hold: the transcripts of the turns Flux ended on its own, joined into one at forceEnd()
    let held = '';
    let inTurn = false;
    const join = (t: string) => [held, t].filter(Boolean).join(' ');
    const emit = (e: SttTurnEvent) => {
      if (ended) return;
      if (e.type === 'end' || e.type === 'error') ended = true;
      onEvent(e);
    };
    const sendOrQueue = (d: Buffer | string) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(d);
      else if (ws.readyState === WebSocket.CONNECTING) queue.push(typeof d === 'string' ? Buffer.from(d) : d);
    };
    ws.on('open', () => {
      for (const b of queue.splice(0)) {
        // queued control messages are JSON text, audio is binary
        if (b[0] === 0x7b && b.at(-1) === 0x7d) ws.send(b.toString());
        else ws.send(b);
      }
    });
    ws.on('message', (data) => {
      let m: FluxMessage;
      try {
        m = JSON.parse(String(data));
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;
      if (m.type === 'Error') return emit({ type: 'error', transcript: join(last), error: String(m.description ?? 'flux error') });
      const t = typeof m.transcript === 'string' ? m.transcript.trim() : '';
      if (t) last = t;
      if (m.event === 'StartOfTurn' || t) inTurn = true;
      if (m.event === 'EndOfTurn') {
        inTurn = false;
        if (opts.hold && !forced) {
          held = join(t);
          last = '';
          return;
        }
        emit({ type: 'end', transcript: join(t), forced });
        close();
      } else if (opts.hold) return;
      else if (m.event === 'EagerEndOfTurn') emit({ type: 'eager', transcript: t });
      else if (m.event === 'TurnResumed') emit({ type: 'resumed', transcript: t });
    });
    ws.on('unexpected-response', (_req, res) => {
      emit({ type: 'error', transcript: join(last), error: `flux HTTP ${res.statusCode}` });
      res.resume();
    });
    ws.on('error', (err) => emit({ type: 'error', transcript: join(last), error: err.message }));
    ws.on('close', () => {
      closed = true;
      emit({ type: 'error', transcript: join(last), error: 'flux closed before end of turn' });
    });
    const close = () => {
      if (closed) return;
      closed = true;
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'CloseStream' }));
        setTimeout(() => ws.terminate(), 1000).unref();
      } else ws.terminate();
    };
    return {
      get connected() {
        return ws.readyState === WebSocket.OPEN;
      },
      push(pcm) {
        if (!closed && !ended) sendOrQueue(pcm);
      },
      forceEnd() {
        if (closed || ended) return;
        forced = true;
        if (held && !inTurn) {
          // held, and nothing said since Flux's last end of turn: there is no turn left to force
          emit({ type: 'end', transcript: held, forced });
          return close();
        }
        sendOrQueue(JSON.stringify({ type: 'ForceEndTurn' }));
      },
      close() {
        ended = true;
        close();
      },
    };
  }
}
