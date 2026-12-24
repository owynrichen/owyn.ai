// Wraps a primary LLM with a fallback: if the primary has not produced a token within `firstTokenTimeoutMs`, or
// fails before any text was yielded, it is aborted and the fallback gets the same messages. A failure after text was
// yielded ends the reply where it stopped (nothing already shown or spoken can be retracted).
import type { ChatMessage, LLM, LLMEvents, TokenUsage, ToolOptions } from './types.ts';

export type FallbackOptions = {
  /** 0 = no timeout (fall back only on errors) */
  firstTokenTimeoutMs: number;
  log?: (msg: string) => void;
};

const estimateInput = (messages: ChatMessage[]) => Math.ceil(messages.reduce((n, m) => n + m.content.length, 0) / 4);

export class FallbackLLM implements LLM {
  constructor(private primary: LLM, private fallback: LLM | null, private o: FallbackOptions) {}

  get model() {
    return this.primary.model;
  }

  async *streamChat(messages: ChatMessage[], signal: AbortSignal, onUsage?: (u: TokenUsage) => void, ev?: LLMEvents, tools?: ToolOptions): AsyncIterable<string> {
    const attempts = this.fallback ? [this.primary, this.fallback] : [this.primary];
    for (let i = 0; i < attempts.length; i++) {
      const llm = attempts[i]!;
      const last = i === attempts.length - 1;
      const ctl = new AbortController();
      const onAbort = () => ctl.abort();
      signal.addEventListener('abort', onAbort, { once: true });
      let timedOut = false;
      const timer =
        !last && this.o.firstTokenTimeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              ctl.abort();
            }, this.o.firstTokenTimeoutMs)
          : null;
      let yielded = false;
      let reported = false;
      const usage = (u: TokenUsage) => {
        reported = true;
        onUsage?.({ ...u, model: llm.model });
      };
      ev?.onAttempt?.(llm.model, i === 0 ? 'primary' : 'fallback');
      try {
        for await (const delta of llm.streamChat(messages, ctl.signal, usage, undefined, tools)) {
          // '' = a tool call is streaming: the model is alive, but nothing was shown yet, so a failure still falls back
          if (timer) clearTimeout(timer);
          if (delta) yielded = true;
          yield delta;
        }
        return;
      } catch (err) {
        if (signal.aborted) throw err;
        const why = timedOut ? `no first token in ${this.o.firstTokenTimeoutMs} ms` : err instanceof Error ? err.message.slice(0, 200) : String(err);
        if (yielded) {
          this.o.log?.(`llm ${llm.model} failed mid-reply (${why}); ending the reply`);
          ev?.onFailure?.(llm.model, 'mid_reply');
          return;
        }
        ev?.onFailure?.(llm.model, timedOut ? 'timeout' : 'error');
        if (last) throw err;
        this.o.log?.(`llm ${llm.model} ${why}; falling back to ${attempts[i + 1]!.model}`);
      } finally {
        if (timer) clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        // an abandoned attempt is usually billed for its prompt: meter an estimate
        if (!reported && !yielded) onUsage?.({ inputTokens: estimateInput(messages), outputTokens: 0, model: llm.model });
      }
    }
  }
}
