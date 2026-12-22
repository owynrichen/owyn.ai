// CascadeEngine: LLM text streams to the client and is cut into sentences; each sentence goes to TTS as soon as it's
// complete (the next one is prefetched while the current one plays out), and audio + visemes are re-based onto one
// clock per turn: seconds from the turn's first audio sample.
import type { ChatMessage, ConversationEngine, LLM, SpeechChunk, TTS } from './types.ts';
import { SentenceChunker } from './chunker.ts';
import { PCM16_MIME, type ServerMessage } from '../../../shared/protocol.ts';

export type CascadeOptions = { maxReplyChars: number };

/** Starts a TTS request immediately and buffers its chunks until they are consumed. */
class SpeechJob {
  private chunks: SpeechChunk[] = [];
  private done = false;
  private error: unknown = null;
  private wake: (() => void) | null = null;

  constructor(tts: TTS, text: string, signal: AbortSignal, previousText?: string) {
    void (async () => {
      try {
        for await (const c of tts.speak(text, signal, previousText)) this.push(c);
      } catch (err) {
        this.error = err;
      }
      this.done = true;
      this.wake?.();
    })();
  }

  private push(c: SpeechChunk) {
    this.chunks.push(c);
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<SpeechChunk> {
    for (;;) {
      const c = this.chunks.shift();
      if (c) {
        yield c;
        continue;
      }
      if (this.error) throw this.error;
      if (this.done) return;
      await new Promise<void>((r) => (this.wake = r));
      this.wake = null;
    }
  }
}

export class CascadeEngine implements ConversationEngine {
  constructor(private llm: LLM, private tts: TTS, private o: CascadeOptions) {}

  async runTextTurn(
    input: string,
    ctx: { persona: string; history: ChatMessage[]; signal: AbortSignal },
    out: { send(m: ServerMessage): void; sendAudio(pcm: Buffer): void },
  ) {
    const { signal } = ctx;
    const messages: ChatMessage[] = [
      { role: 'system', content: ctx.persona },
      ...ctx.history,
      { role: 'user', content: input },
    ];

    // LLM has its own controller so the reply-length cap can stop it without stopping TTS
    const llmAbort = new AbortController();
    const onAbort = () => llmAbort.abort();
    signal.addEventListener('abort', onAbort, { once: true });

    const sentences: string[] = [];
    let llmDone = false;
    let wakeSpeaker: (() => void) | null = null;
    const notify = () => wakeSpeaker?.();

    const producer = (async () => {
      const chunker = new SentenceChunker();
      let reply = '';
      try {
        for await (let delta of this.llm.streamChat(messages, llmAbort.signal)) {
          if (reply.length + delta.length > this.o.maxReplyChars) {
            delta = delta.slice(0, this.o.maxReplyChars - reply.length);
            llmAbort.abort();
          }
          reply += delta;
          if (delta) out.send({ type: 'reply.text.delta', text: delta });
          sentences.push(...chunker.push(delta));
          notify();
          if (llmAbort.signal.aborted) break;
        }
      } catch (err) {
        if (!llmAbort.signal.aborted) throw err;
      } finally {
        sentences.push(...chunker.flush());
        llmDone = true;
        notify();
      }
      out.send({ type: 'reply.text.done', text: reply });
      return reply;
    })();

    const speaker = (async () => {
      const sr = this.tts.sampleRate;
      let samples = 0;
      let started = false;
      const jobs: SpeechJob[] = [];
      const startJob = (i: number) => {
        if (!jobs[i] && sentences[i] !== undefined) jobs[i] = new SpeechJob(this.tts, sentences[i]!, signal, sentences[i - 1]);
      };
      for (let i = 0; ; i++) {
        while (sentences[i] === undefined && !llmDone) await new Promise<void>((r) => (wakeSpeaker = r));
        if (signal.aborted || sentences[i] === undefined) break;
        startJob(i);
        const offset = samples / sr;
        let prefetched = false;
        for await (const chunk of jobs[i]!) {
          if (signal.aborted) return;
          if (!started) {
            out.send({ type: 'audio.start', mimeType: PCM16_MIME, sampleRate: sr });
            started = true;
          }
          if (chunk.visemes?.length) {
            out.send({ type: 'visemes', items: chunk.visemes.map((v) => ({ ...v, t: Math.round((v.t + offset) * 1000) / 1000 })) });
          }
          if (chunk.audio.length) {
            out.sendAudio(chunk.audio);
            samples += chunk.audio.length / 2;
          }
          if (!prefetched) {
            startJob(i + 1);
            prefetched = true;
          }
        }
        if (started) out.send({ type: 'visemes', items: [{ t: Math.round((samples / sr) * 1000) / 1000, viseme: 'viseme_sil', weight: 0 }] });
      }
    })();

    try {
      const [reply] = await Promise.all([producer, speaker]);
      return { reply };
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
}
