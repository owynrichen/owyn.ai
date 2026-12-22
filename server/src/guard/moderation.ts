// Content moderation with Llama Guard 3 on Workers AI (POST /accounts/{id}/ai/run/@cf/meta/llama-guard-3-8b).
// Llama Guard classifies the last message of a conversation: the user's input, or an assistant reply given the input.
// Any error or unparseable answer counts as unsafe (fail closed).
import type { ChatMessage } from '../engines/types.ts';

export type Verdict = { safe: boolean; categories: string[]; error?: boolean };
export type Usage = { inputTokens: number; outputTokens: number };

export interface Moderator {
  readonly model: string;
  check(conversation: ChatMessage[], onUsage?: (u: Usage) => void): Promise<Verdict>;
}

export class WorkersAIModerator implements Moderator {
  constructor(
    private o: { accountId: string; apiKey: string; model: string; timeoutMs?: number; retries?: number },
    private fetchImpl: typeof fetch = fetch,
  ) {}

  get model() {
    return this.o.model;
  }

  async check(conversation: ChatMessage[], onUsage?: (u: Usage) => void): Promise<Verdict> {
    let v = await this.once(conversation, onUsage);
    for (let i = 0; v.error && i < (this.o.retries ?? 0); i++) v = await this.once(conversation, onUsage);
    return v;
  }

  private async once(conversation: ChatMessage[], onUsage?: (u: Usage) => void): Promise<Verdict> {
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.o.accountId)}/ai/run/${this.o.model}`;
    try {
      const res = await this.fetchImpl(url, {
        method: 'POST',
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 1500),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.o.apiKey}` },
        body: JSON.stringify({ messages: conversation.filter((m) => m.role !== 'system'), max_tokens: 20, temperature: 0 }),
      });
      if (!res.ok) return { safe: false, categories: [], error: true };
      const json = (await res.json()) as {
        result?: { response?: unknown; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      };
      const u = json.result?.usage;
      if (u && onUsage) onUsage({ inputTokens: u.prompt_tokens ?? 0, outputTokens: u.completion_tokens ?? 0 });
      return parseVerdict(json.result?.response);
    } catch {
      return { safe: false, categories: [], error: true };
    }
  }
}

/** Llama Guard answers "safe" or "unsafe\nS1,S10"; Workers AI may also return {safe, categories}. */
export function parseVerdict(r: unknown): Verdict {
  if (r && typeof r === 'object' && 'safe' in r) {
    const o = r as { safe: unknown; categories?: unknown };
    return { safe: o.safe === true, categories: Array.isArray(o.categories) ? o.categories.map(String) : [] };
  }
  if (typeof r !== 'string') return { safe: false, categories: [], error: true };
  const text = r.trim().toLowerCase();
  if (text.startsWith('safe')) return { safe: true, categories: [] };
  if (text.startsWith('unsafe')) {
    return { safe: false, categories: (r.trim().split(/\s+/)[1] ?? '').split(',').filter(Boolean).map((c) => c.toUpperCase()) };
  }
  return { safe: false, categories: [], error: true };
}
