// Main-thread side of the neural VAD: starts the Silero worker, forwards the mic's 16 kHz frames and hands the
// probabilities to VoiceInput (the SpeechScorer interface in src/voice.ts). Any failure (load, a crash, a stall)
// flips `failed`, and the voice input carries on with the energy VAD.
import type { SpeechScorer } from './voice';
import type { SileroIn, SileroOut } from './silero.worker';

export class SileroScorer implements SpeechScorer {
  ready = false;
  failed = false;
  onScore: ((prob: number, endSample: number) => void) | null = null;
  /** load time, and inference ms per 32 ms window (moving average and worst) for the debug overlay */
  loadMs = 0;
  inferMs = 0;
  worstMs = 0;
  /** ms from a frame being posted to its window's probability arriving (moving average) */
  lagMs = 0;
  error = '';
  private worker: Worker | null = null;
  private fed = 0;
  private sentAt: { end: number; t: number }[] = [];

  constructor(base = '/vad/', timeoutMs = 15000) {
    try {
      this.worker = new Worker(new URL('./silero.worker.ts', import.meta.url), { type: 'module' });
    } catch (err) {
      this.fail(String(err));
      return;
    }
    this.worker.onmessage = (e: MessageEvent<SileroOut>) => this.message(e.data);
    this.worker.onerror = (e) => this.fail(e.message || 'worker error');
    this.post({ type: 'init', base });
    setTimeout(() => !this.ready && this.fail('load timeout'), timeoutMs);
  }

  private post(m: SileroIn, transfer: Transferable[] = []) {
    this.worker?.postMessage(m, transfer);
  }

  private message(m: SileroOut) {
    if (m.type === 'ready') {
      this.ready = true;
      this.loadMs = m.loadMs;
    } else if (m.type === 'error') this.fail(m.message);
    else {
      this.inferMs += (m.ms - this.inferMs) * 0.05;
      this.worstMs = Math.max(this.worstMs, m.ms);
      while (this.sentAt.length && this.sentAt[0]!.end <= m.end) {
        const s = this.sentAt.shift()!;
        this.lagMs += (performance.now() - s.t - this.lagMs) * 0.05;
      }
      this.onScore?.(m.prob, m.end);
    }
  }

  private fail(message: string) {
    if (this.failed) return;
    this.failed = true;
    this.error = message;
    console.info('neural VAD unavailable, using the energy VAD:', message);
    this.worker?.terminate();
    this.worker = null;
  }

  feed(pcm: Int16Array) {
    if (!this.worker) return;
    this.fed += pcm.length;
    this.sentAt.push({ end: this.fed, t: performance.now() });
    if (this.sentAt.length > 64) this.sentAt.shift();
    const copy = pcm.slice();
    this.post({ type: 'pcm', pcm: copy.buffer }, [copy.buffer]);
  }

  reset() {
    this.fed = 0;
    this.sentAt = [];
    this.post({ type: 'reset' });
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
  }
}
