// CascadeEngine: LLM text streams to the client and is cut into sentences; each sentence goes to TTS as soon as it's
// complete (the next one is prefetched while the current one plays out), and audio + visemes are re-based onto one
// clock per turn: seconds from the turn's first audio sample.
import type { ChatMessage, CheckResult, ConversationEngine, LLM, SpeechChunk, ToolCall, ToolOptions, TTS, TurnContext, TurnOutput, VoiceSettings } from './types.ts';
import { JokeMark } from './joke-mark.ts';
import { SentenceChunker, type ChunkerOptions } from './chunker.ts';
import { PCM16_MIME } from '../../../shared/protocol.ts';
import { withNotes } from '../persona.ts';

/** LLM requests that may end in tool calls; the next one must answer in text */
const MAX_TOOL_ROUNDS = 2;
/** added to the last result before the text-only round; without it the model may try to call again */
const LAST_ROUND_NOTE = '\n(No more lookups this turn: answer now, in plain speech, from the results above.)';
/** said when lookups ran but the model produced no words */
export const NO_ANSWER = "I looked, but I couldn't pin that down.";

export type CascadeOptions = {
  maxReplyChars: number;
  chunker?: Partial<ChunkerOptions>;
  /** ws = one TTS stream per reply (TTS.openStream) when the adapter has one; http = a request per sentence */
  ttsTransport?: 'http' | 'ws';
};

/** Starts a TTS request immediately and buffers its chunks until they are consumed. */
class SpeechJob {
  private chunks: SpeechChunk[] = [];
  private done = false;
  private error: unknown = null;
  private wake: (() => void) | null = null;

  constructor(tts: TTS, text: string, signal: AbortSignal, previousText?: string, settings?: VoiceSettings) {
    void (async () => {
      try {
        for await (const c of tts.speak(text, signal, previousText, settings)) this.push(c);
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

  private streaming(tts: TTS) {
    return this.o.ttsTransport === 'ws' && !!tts.openStream;
  }

  prewarm() {
    if (this.streaming(this.tts)) this.tts.prewarm?.();
  }

  async runTextTurn(input: string, ctx: TurnContext, out: TurnOutput) {
    const { signal } = ctx;
    const tts = ctx.tts ?? this.tts;
    const voice = ctx.voice !== false;
    const usage = out.usage ?? (() => {});
    const marked = new Set<string>();
    const mark = (m: Parameters<NonNullable<TurnOutput['mark']>>[0]) => {
      if (marked.has(m) && m !== 'tool_end') return;
      marked.add(m);
      out.mark?.(m);
    };
    const messages: ChatMessage[] = [
      { role: 'system', content: ctx.persona },
      ...ctx.history,
      ...(ctx.stage ? [{ role: 'system' as const, content: ctx.stage }] : []),
      { role: 'user', content: ctx.data ? `${input}\n\n${ctx.data}` : input },
    ];
    const gated = !!(ctx.moderate || ctx.inputCheck || ctx.commit || ctx.screen);
    const refusal = ctx.refusal ?? "Sorry, I can't help with that one. Ask me something else?";

    // LLM has its own controller so the reply-length cap can stop it without stopping TTS
    const llmAbort = new AbortController();
    const onAbort = () => llmAbort.abort();
    signal.addEventListener('abort', onAbort, { once: true });

    // sentences cleared for display and speech, in order
    const sentences: string[] = [];
    let llmDone = false;
    let moderated = false;
    const jokes = new JokeMark();
    let wakeSpeaker: (() => void) | null = null;
    const notify = () => wakeSpeaker?.();

    // With moderation, raw deltas are held back: each sentence is checked (checks run in parallel, released in order)
    // and only then sent as text and queued for speech; `screen` runs last, in order. A failed check replaces the rest of the reply with `refusal`.
    let released = '';
    // a speculative turn releases nothing (and so starts no TTS) until it is committed
    const committed = ctx.commit ?? Promise.resolve(true);
    let gate: Promise<void> = committed.then(async (ok) => {
      if (!ok) return llmAbort.abort();
      const r = await ctx.inputCheck;
      if (r && !r.ok) block(r.refusal);
    });
    const block = (custom?: string) => {
      if (moderated) return;
      moderated = true;
      llmAbort.abort();
      const said = custom ?? refusal;
      const line = (released ? ' ' : '') + said;
      released += line;
      mark('first_release');
      out.send({ type: 'reply.text.delta', text: line });
      sentences.push(said);
      notify();
    };
    const release = (sentence: string) => {
      const verdict: Promise<CheckResult> = ctx.moderate ? ctx.moderate(input, sentence).catch(() => ({ ok: false })) : Promise.resolve({ ok: true });
      gate = gate.then(async () => {
        const v = await verdict;
        if (moderated || signal.aborted) return;
        if (!v.ok) return block(v.refusal);
        const instead = ctx.screen?.(sentence);
        if (instead) return block(instead);
        const text = (released ? ' ' : '') + sentence;
        released += text;
        mark('first_release');
        out.send({ type: 'reply.text.delta', text });
        sentences.push(sentence);
        notify();
      });
    };

    const producer = (async () => {
      const chunker = new SentenceChunker(this.o.chunker);
      if (ctx.say !== undefined) {
        mark('first_release');
        out.send({ type: 'reply.text.delta', text: ctx.say });
        out.send({ type: 'reply.text.done', text: ctx.say });
        sentences.push(...chunker.push(ctx.say), ...chunker.flush());
        llmDone = true;
        notify();
        return ctx.say;
      }
      let reply = '';
      let current = this.llm.model;
      const events = {
        onAttempt: (model: string, role: 'primary' | 'fallback') => {
          current = model;
          out.llmModel?.(model, role);
        },
        onFailure: (model: string, reason: 'timeout' | 'error' | 'mid_reply') => out.llmFailure?.(model, reason),
      };
      const tools = ctx.tools;
      let convo = messages;
      const notes = ctx.knowledge ? await ctx.knowledge.catch(() => '') : '';
      if (notes) convo = [{ role: 'system', content: withNotes(ctx.persona, notes) }, ...messages.slice(1)];
      mark('llm_start');
      let looked = false;
      try {
        // one LLM request per round; a round that ends in tool calls runs them and asks again with the results
        for (let round = 0; ; round++) {
          // per model and round: a fallback may answer after the primary was abandoned
          const reported = new Set<string>();
          const onUsage = (u: { inputTokens: number; outputTokens: number; model?: string }) => {
            const model = u.model ?? this.llm.model;
            reported.add(model);
            usage('llm_in', model, u.inputTokens);
            usage('llm_out', model, u.outputTokens);
          };
          let calls: ToolCall[] = [];
          const offer = !!tools && tools.specs.length > 0;
          const toolOpts: ToolOptions | undefined = offer
            ? { tools: tools!.specs, choice: tools!.remaining() > 0 && round < MAX_TOOL_ROUNDS ? 'auto' : 'none', onToolCalls: (c) => (calls = c) }
            : undefined;
          let roundText = '';
          const take = (delta: string) => {
            reply += delta;
            roundText += delta;
            const done = chunker.push(delta);
            if (done.length) mark('llm_first_chunk');
            if (gated) done.forEach(release);
            else {
              if (done.length) mark('first_release');
              if (delta) out.send({ type: 'reply.text.delta', text: delta });
              sentences.push(...done);
              notify();
            }
          };
          try {
            for await (let delta of this.llm.streamChat(convo, llmAbort.signal, onUsage, events, toolOpts)) {
              if (delta) mark('llm_first_token');
              delta = jokes.push(delta);
              if (reply.length + delta.length > this.o.maxReplyChars) {
                delta = delta.slice(0, this.o.maxReplyChars - reply.length);
                llmAbort.abort();
              }
              take(delta);
              if (llmAbort.signal.aborted) break;
            }
            const rest = jokes.flush();
            if (rest && !llmAbort.signal.aborted) take(rest.slice(0, this.o.maxReplyChars - reply.length));
          } finally {
            if (!reported.has(current)) {
              // aborted early or no usage support: estimate (~4 chars per token)
              usage('llm_in', current, Math.ceil(convo.reduce((n, m) => n + m.content.length, 0) / 4));
              usage('llm_out', current, Math.ceil(roundText.length / 4));
            }
          }
          if (!tools || !calls.length || llmAbort.signal.aborted || round >= MAX_TOOL_ROUNDS) {
            if (looked && !reply.trim() && !llmAbort.signal.aborted) {
              reply = NO_ANSWER;
              const done = chunker.push(NO_ANSWER);
              if (gated) done.forEach(release);
              else {
                out.send({ type: 'reply.text.delta', text: NO_ANSWER });
                sentences.push(...done);
              }
            }
            break;
          }
          // tools run only for a committed turn whose input passed moderation: never on speculation
          if (!(await committed)) break;
          const checked = await ctx.inputCheck;
          if ((checked && !checked.ok) || moderated || llmAbort.signal.aborted) break;
          // anything said before the call ("let me check") is released as is
          const said = chunker.flush();
          if (gated) said.forEach(release);
          else sentences.push(...said);
          mark('tool_start');
          const results: ChatMessage[] = [];
          for (const call of calls) {
            const content = tools.remaining() > 0 ? await tools.run(call, llmAbort.signal) : JSON.stringify({ error: 'not run: the tool budget for this turn is used up; answer without it' });
            results.push({ role: 'tool', toolCallId: call.id, content });
            if (llmAbort.signal.aborted) break;
          }
          mark('tool_end');
          if (llmAbort.signal.aborted) break;
          looked = true;
          const last = results.at(-1);
          if (last && (tools.remaining() <= 0 || round + 1 >= MAX_TOOL_ROUNDS)) last.content += LAST_ROUND_NOTE;
          convo = [...convo, { role: 'assistant', content: roundText, toolCalls: calls }, ...results];
        }
      } catch (err) {
        if (!llmAbort.signal.aborted) throw err;
      } finally {
        const rest = chunker.flush();
        if (rest.length) mark('llm_first_chunk');
        if (rest.length && !gated) mark('first_release');
        if (gated) rest.forEach(release);
        else sentences.push(...rest);
        await gate.catch(() => {});
        llmDone = true;
        notify();
      }
      const text = gated ? released : reply;
      out.send({ type: 'reply.text.done', text });
      return text;
    })();

    const speaker = (async () => {
      if (!voice) {
        while (!llmDone) await new Promise<void>((r) => (wakeSpeaker = r));
        return;
      }
      const sr = tts.sampleRate;
      let samples = 0;
      let started = false;
      let settings: VoiceSettings | undefined;
      let asked = false;
      const voiceSettings = async () => {
        if (!asked) settings = await ctx.voiceSettings?.().catch(() => undefined);
        asked = true;
      };
      if (this.streaming(tts)) {
        // one stream for the whole reply: cleared sentences are pushed as they come, audio is already gapless
        while (sentences[0] === undefined && !llmDone) await new Promise<void>((r) => (wakeSpeaker = r));
        if (signal.aborted || sentences[0] === undefined) return;
        await voiceSettings();
        const stream = tts.openStream!(signal, settings);
        let fed = 0;
        const feeder = (async () => {
          for (;;) {
            while (fed < sentences.length) {
              const text = sentences[fed++]!;
              usage('tts', tts.model, text.length);
              stream.push(text);
            }
            if (llmDone || signal.aborted) break;
            await new Promise<void>((r) => (wakeSpeaker = r));
          }
          stream.end();
        })();
        for await (const chunk of stream) {
          if (signal.aborted) break;
          if (!started) {
            out.send({ type: 'audio.start', mimeType: PCM16_MIME, sampleRate: sr });
            started = true;
          }
          if (chunk.visemes?.length) out.send({ type: 'visemes', items: chunk.visemes });
          if (chunk.audio.length) {
            out.sendAudio(chunk.audio);
            samples += chunk.audio.length / 2;
          }
        }
        notify();
        await feeder;
        if (started && !signal.aborted) out.send({ type: 'visemes', items: [{ t: Math.round((samples / sr) * 1000) / 1000, viseme: 'viseme_sil', weight: 0 }] });
        return;
      }
      const jobs: SpeechJob[] = [];
      const startJob = (i: number) => {
        if (!jobs[i] && sentences[i] !== undefined) {
          usage('tts', tts.model, sentences[i]!.length);
          jobs[i] = new SpeechJob(tts, sentences[i]!, signal, sentences[i - 1], settings);
        }
      };
      for (let i = 0; ; i++) {
        while (sentences[i] === undefined && !llmDone) await new Promise<void>((r) => (wakeSpeaker = r));
        if (signal.aborted || sentences[i] === undefined) break;
        await voiceSettings();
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
      return { reply, moderated, ...(jokes.found && !moderated ? { joke: true } : {}) };
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
}
