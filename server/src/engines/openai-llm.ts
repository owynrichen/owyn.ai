// LLM adapter for any OpenAI-compatible /chat/completions endpoint with SSE streaming (Workers AI, Ollama,
// llama.cpp, vLLM, ...). Reasoning/thinking deltas are ignored; only `content` is spoken.
import type { ChatMessage, LLM, LLMEvents, TokenUsage, ToolCall, ToolOptions } from './types.ts';
import { sseData } from './sse.ts';

export type OpenAICompatOptions = {
  baseUrl: string;
  model: string;
  apiKey: string;
  maxTokens: number;
  /** extra request fields, e.g. {"chat_template_kwargs":{"enable_thinking":false}} for reasoning models */
  extraBody?: Record<string, unknown>;
};

type ToolCallDelta = { index?: number; id?: string | null; function?: { name?: string | null; arguments?: string | null } };

type ChunkJSON = {
  choices?: Array<{ delta?: { content?: string | null; tool_calls?: ToolCallDelta[] | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
};

export class OpenAICompatLLM implements LLM {
  constructor(private o: OpenAICompatOptions) {}

  get model() {
    return this.o.model;
  }

  async *streamChat(messages: ChatMessage[], signal: AbortSignal, onUsage?: (u: TokenUsage) => void, _events?: LLMEvents, tools?: ToolOptions): AsyncIterable<string> {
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
        messages: messages.map(toWire),
        ...(tools?.tools.length
          ? {
              tools: tools.tools.map((t) => ({ type: 'function', function: t })),
              tool_choice: tools.choice,
            }
          : {}),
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
      const calls: ToolCall[] = [];
      yield* this.parse(res.body, (u) => (usage = u), calls);
      if (tools && calls.length) tools.onToolCalls(calls.filter((c) => c.name));
    } finally {
      if (usage) onUsage?.(usage);
    }
  }

  private async *parse(body: ReadableStream<Uint8Array>, setUsage: (u: TokenUsage) => void, calls: ToolCall[]): AsyncIterable<string> {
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
      const delta = json.choices?.[0]?.delta;
      // tool calls stream as fragments keyed by index: the first carries id and name, the rest append arguments
      for (const d of delta?.tool_calls ?? []) {
        const i = d.index ?? calls.length - 1;
        const c = (calls[i] ??= { id: '', name: '', arguments: '' });
        if (d.id) c.id = d.id;
        if (d.function?.name) c.name += d.function.name;
        if (d.function?.arguments) c.arguments += d.function.arguments;
      }
      if (delta?.tool_calls?.length) yield '';
      const text = delta?.content;
      if (text) yield text;
    }
  }
}

/** ChatMessage -> the OpenAI wire format (tool calls and tool results). */
function toWire(m: ChatMessage): Record<string, unknown> {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
  if (m.role === 'assistant' && m.toolCalls?.length) {
    return {
      role: 'assistant',
      content: m.content || null,
      tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })),
    };
  }
  return { role: m.role, content: m.content };
}
