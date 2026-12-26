// A primary TTS with a fallback voice. A turn that fails on the primary (error, no audio in time, a stall) or starts
// while the circuit breaker is open or the spend soft cap is reached is spoken by the fallback, and stays on it until
// the turn ends. A sentence that failed after some audio is not repeated. If the fallback fails too, the reply stays
// text only: a voice problem never fails a turn. Nothing here logs or counts text.
import type { SpeechChunk, SpeechStream, TTS, VoiceSettings } from './types.ts';

export type FallbackReason = 'spend' | 'breaker' | 'error' | 'timeout';
export type FailureReason = 'error' | 'timeout';

export type FailoverOptions = {
  firstAudioTimeoutMs: number;
  stallTimeoutMs: number;
  fallbackTimeoutMs: number;
  breaker: { failures: number; cooldownMs: number };
  onFailure?: (engine: 'primary' | 'fallback', reason: FailureReason) => void;
  onBreaker?: (open: boolean) => void;
  now?: () => number;
};

export type TurnVoiceOptions = {
  /** start on the fallback (spend soft cap) */
  preferFallback?: boolean;
  /** once per turn, when it first uses the fallback */
  onFallback?: (reason: FallbackReason) => void;
};

/** Opens after `failures` consecutive failures; after `cooldownMs` one request at a time tries again. */
export class Breaker {
  private count = 0;
  private openedAt: number | null = null;
  private probing = false;

  constructor(private o: { failures: number; cooldownMs: number }, private now: () => number, private onChange?: (open: boolean) => void) {}

  get open() {
    return this.openedAt !== null;
  }

  /** whether a request may be sent now, without taking the retry */
  get ready() {
    return this.openedAt === null || (!this.probing && this.now() - this.openedAt >= this.o.cooldownMs);
  }

  acquire() {
    if (!this.ready) return false;
    if (this.openedAt !== null) this.probing = true;
    return true;
  }

  /** the request ended without telling us anything (the visitor interrupted) */
  release() {
    this.probing = false;
  }

  success() {
    this.count = 0;
    this.probing = false;
    if (this.openedAt === null) return;
    this.openedAt = null;
    this.onChange?.(false);
  }

  failure() {
    this.count++;
    this.probing = false;
    if (this.openedAt === null && this.count < this.o.failures) return;
    const was = this.openedAt !== null;
    this.openedAt = this.now();
    if (!was) this.onChange?.(true);
  }
}

class Timeout extends Error {}

/** `source`'s items, aborting it (and throwing Timeout) when the first or a later one takes too long. */
async function* withTimeouts(
  source: (signal: AbortSignal) => AsyncIterable<SpeechChunk>,
  signal: AbortSignal,
  firstMs: number,
  stallMs: number,
): AsyncIterable<SpeechChunk> {
  const ctl = new AbortController();
  const abort = () => ctl.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const it = source(ctl.signal)[Symbol.asyncIterator]();
  let heard = false;
  let done = false;
  try {
    for (;;) {
      let timer: NodeJS.Timeout | undefined;
      const next = it.next();
      next.catch(() => {});
      const r = await Promise.race([
        next,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Timeout()), heard ? stallMs : firstMs);
        }),
      ]).finally(() => clearTimeout(timer));
      if (r.done) break;
      heard ||= r.value.audio.length > 0;
      yield r.value;
    }
    done = true;
  } finally {
    signal.removeEventListener('abort', abort);
    if (!done) abort();
  }
}

export class FailoverTTS implements TTS {
  readonly breaker: Breaker;

  constructor(readonly primary: TTS, readonly fallback: TTS, readonly o: FailoverOptions) {
    if (primary.sampleRate !== fallback.sampleRate) throw new Error('TTS fallback must use the primary sample rate');
    this.breaker = new Breaker(o.breaker, o.now ?? Date.now, o.onBreaker);
  }

  get sampleRate() {
    return this.primary.sampleRate;
  }
  get model() {
    return this.primary.model;
  }

  speak(text: string, signal: AbortSignal, previousText?: string, settings?: VoiceSettings) {
    return this.forTurn().speak(text, signal, previousText, settings);
  }

  voiceSettings() {
    return this.primary.voiceSettings?.() ?? Promise.resolve(null);
  }

  prewarm() {
    if (this.breaker.ready) this.primary.prewarm?.();
  }

  /** The voice for one turn. */
  forTurn(o: TurnVoiceOptions = {}): TTS {
    const { primary, fallback, breaker } = this;
    let down = false;
    const fail = (reason: FallbackReason) => {
      if (down) return;
      down = true;
      o.onFallback?.(reason);
    };
    const onPrimary = () => !down && !o.preferFallback && breaker.ready;
    const reasonOf = (err: unknown): FailureReason => (err instanceof Timeout ? 'timeout' : 'error');
    const failed = (err: unknown) => {
      breaker.failure();
      this.o.onFailure?.('primary', reasonOf(err));
      fail(reasonOf(err));
    };

    const speakFallback = async function* (this: FailoverTTS, text: string, signal: AbortSignal, previousText?: string) {
      try {
        yield* withTimeouts((s) => fallback.speak(text, s, previousText), signal, this.o.fallbackTimeoutMs, this.o.fallbackTimeoutMs);
      } catch (err) {
        if (signal.aborted) return;
        this.o.onFailure?.('fallback', reasonOf(err));
      }
    }.bind(this);

    const speak = async function* (this: FailoverTTS, text: string, signal: AbortSignal, previousText?: string, settings?: VoiceSettings): AsyncIterable<SpeechChunk> {
      if (!down && !o.preferFallback && breaker.acquire()) {
        let heard = false;
        let settled = false;
        try {
          for await (const c of withTimeouts((s) => primary.speak(text, s, previousText, settings), signal, this.o.firstAudioTimeoutMs, this.o.stallTimeoutMs)) {
            heard ||= c.audio.length > 0;
            yield c;
          }
          if (!signal.aborted) {
            breaker.success();
            settled = true;
          }
          return;
        } catch (err) {
          if (signal.aborted) return;
          failed(err);
          settled = true;
          if (heard) return;
        } finally {
          if (!settled) breaker.release();
        }
      } else fail(o.preferFallback ? 'spend' : 'breaker');
      yield* speakFallback(text, signal, previousText);
    }.bind(this);

    const turn: TTS = {
      sampleRate: this.sampleRate,
      get model() {
        return onPrimary() ? primary.model : fallback.model;
      },
      speak,
      voiceSettings: () => this.voiceSettings(),
    };

    if (primary.openStream) {
      // one stream for the reply: what the primary didn't say is synthesized piece by piece by the fallback
      turn.openStream = (signal, settings): SpeechStream => {
        const pieces: string[] = [];
        let ended = false;
        let wake: (() => void) | null = null;
        const use = !o.preferFallback && !down && breaker.acquire();
        const ctl = new AbortController();
        signal.addEventListener('abort', () => (ctl.abort(), wake?.()), { once: true });
        const stream = use ? primary.openStream!(ctl.signal, settings) : null;
        if (!use) fail(o.preferFallback ? 'spend' : 'breaker');
        const sr = this.sampleRate;
        const options = this.o;
        return {
          push(text) {
            pieces.push(text);
            stream?.push(text);
            wake?.();
          },
          end() {
            ended = true;
            stream?.end();
            wake?.();
          },
          async *[Symbol.asyncIterator]() {
            let samples = 0;
            let from = 0;
            if (stream) {
              let settled = false;
              try {
                while (!pieces.length && !ended && !signal.aborted) await new Promise<void>((r) => (wake = r));
                // later pieces wait for the reply to be written (a tool call), so only the first audio is timed tightly
                for await (const c of withTimeouts(() => stream, signal, options.firstAudioTimeoutMs, 30_000)) {
                  samples += c.audio.length / 2;
                  yield c;
                }
                if (!signal.aborted) breaker.success();
                settled = !signal.aborted;
                return;
              } catch (err) {
                if (signal.aborted) return;
                failed(err);
                settled = true;
                ctl.abort();
                if (samples) from = pieces.length;
              } finally {
                if (!settled) breaker.release();
              }
            }
            for (let i = from; ; i++) {
              while (pieces[i] === undefined && !ended && !signal.aborted) await new Promise<void>((r) => (wake = r));
              if (signal.aborted || pieces[i] === undefined) return;
              const offset = samples / sr;
              for await (const c of speakFallback(pieces[i]!, signal, pieces[i - 1])) {
                samples += c.audio.length / 2;
                yield c.visemes ? { ...c, visemes: c.visemes.map((v) => ({ ...v, t: Math.round((v.t + offset) * 1000) / 1000 })) } : c;
              }
            }
          },
        };
      };
    }
    return turn;
  }
}
