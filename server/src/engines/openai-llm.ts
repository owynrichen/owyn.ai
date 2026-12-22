// LLM adapter for any OpenAI-compatible /chat/completions endpoint with SSE streaming (Workers AI, Ollama,
// llama.cpp, vLLM, ...). Reasoning/thinking deltas are ignored; only `content` is spoken.
import type { ChatMessage, LLM, TokenUsage } from './types.ts';
import { sseData } from './sse.ts';

export type OpenAICompatOptions = {
  baseUrl: string;
  model: string;
  apiKey: string;
  maxTokens: number;
  /** extra request fields, e.g. {"chat_template_kwargs":{"enable_thinking":false}} for reasoning models */
  extraBody?: Record<string, unknown>;
};

type ChunkJSON = {
  choices?: Array<{ delta?: { content?: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
};

export class OpenAICompatLLM implements LLM {
  constructor(private o: OpenAICompatOptions) {}

  get model() {
    return this.o.model;
  }

  async *streamChat(messages: ChatMessage[], signal: AbortSignal, onUsage?: (u: TokenUsage) => void): AsyncIterable<string> {
    const res = await fetch(`${this.o.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        ...(this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {}),
      },
      body: JSON.stringify({
        ...this.o.extraBody,
        model: this.o.model,
        messages,
        stream: true,
        // the final chunk carries token usage for spend metering (ignored by servers that don't support it)
        stream_options: { include_usage: true },
        max_tokens: this.o.maxTokens,
      }),
    });
    if (!res.ok || !res.body) {
      throw new Error(`LLM HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
    }
    let usage: TokenUsage | null = null;
    try {
      yield* this.parse(res.body, (u) => (usage = u));
    } finally {
      if (usage) onUsage?.(usage);
    }
  }

  private async *parse(body: ReadableStream<Uint8Array>, setUsage: (u: TokenUsage) => void): AsyncIterable<string> {
    for await (const data of sseData(body)) {
      if (data === '[DONE]') return;
      let json: ChunkJSON;
      try {
        json = JSON.parse(data);
      } catch {
        continue;
      }
      // some servers send usage on every chunk (cumulative), others once at the end: keep the latest
      const u = json.usage;
      if (u && (u.prompt_tokens || u.completion_tokens)) setUsage({ inputTokens: u.prompt_tokens ?? 0, outputTokens: u.completion_tokens ?? 0 });
      const text = json.choices?.[0]?.delta?.content;
      if (text) yield text;
    }
  }
}
