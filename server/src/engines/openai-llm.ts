// LLM adapter for any OpenAI-compatible /chat/completions endpoint with SSE streaming (Workers AI, Ollama,
// llama.cpp, vLLM, ...). Reasoning/thinking deltas are ignored; only `content` is spoken.
import type { ChatMessage, LLM } from './types.ts';
import { sseData } from './sse.ts';

export type OpenAICompatOptions = {
  baseUrl: string;
  model: string;
  apiKey: string;
  maxTokens: number;
  /** extra request fields, e.g. {"chat_template_kwargs":{"enable_thinking":false}} for reasoning models */
  extraBody?: Record<string, unknown>;
};

type ChunkJSON = { choices?: Array<{ delta?: { content?: string | null } }> };

export class OpenAICompatLLM implements LLM {
  constructor(private o: OpenAICompatOptions) {}

  async *streamChat(messages: ChatMessage[], signal: AbortSignal): AsyncIterable<string> {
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
        max_tokens: this.o.maxTokens,
      }),
    });
    if (!res.ok || !res.body) {
      throw new Error(`LLM HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
    }
    for await (const data of sseData(res.body)) {
      if (data === '[DONE]') return;
      let json: ChunkJSON;
      try {
        json = JSON.parse(data);
      } catch {
        continue;
      }
      const text = json.choices?.[0]?.delta?.content;
      if (text) yield text;
    }
  }
}
