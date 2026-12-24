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
      yield* withoutMarkup(this.parse(res.body, (u) => (usage = u), calls));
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

/** [start, end] of markup Gemma sometimes writes as text; no end = drop the rest of the reply */
const MARKUP: Array<[string, string?]> = [['<|tool_call'], ['<|channel>', '<channel|>']];

/**
 * Drops Gemma's control markup from the text: a tool call written as text (seen with tool_choice "none") and empty
 * "thought" channels, so they are never shown or spoken. A tail that could start a marker is held for the next delta.
 */
export async function* withoutMarkup(deltas: AsyncIterable<string>): AsyncIterable<string> {
  let buf = '';
  // set while inside markup: its end marker, or '' for "drop the rest"
  let until: string | null = null;
  for await (const d of deltas) {
    // '' marks a streaming tool call (FallbackLLM's liveness signal)
    if (!d) {
      yield d;
      continue;
    }
    buf += d;
    let out = '';
    for (;;) {
      if (until !== null) {
        const at = until ? buf.indexOf(until) : -1;
        if (at < 0) {
          buf = until ? buf.slice(-(until.length - 1)) : '';
          break;
        }
        buf = buf.slice(at + until.length);
        until = null;
      }
      const next = MARKUP.map(([start, end]) => ({ at: buf.indexOf(start), start, end }))
        .filter((m) => m.at >= 0)
        .sort((a, b) => a.at - b.at)[0];
      if (next) {
        out += buf.slice(0, next.at);
        buf = buf.slice(next.at + next.start.length);
        until = next.end ?? '';
        continue;
      }
      let keep = 0;
      for (const [start] of MARKUP) for (let n = Math.min(buf.length, start.length - 1); n > keep; n--) if (start.startsWith(buf.slice(-n))) keep = n;
      out += buf.slice(0, buf.length - keep);
      buf = buf.slice(buf.length - keep);
      break;
    }
    if (out) yield out;
  }
  if (until === null && buf) yield buf;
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
