// Content moderation with Llama Guard 3 on Workers AI (POST /accounts/{id}/ai/run/@cf/meta/llama-guard-3-8b).
// Llama Guard classifies the last message of a conversation: the user's input, or an assistant reply given the input.
// Any error or unparseable answer counts as unsafe (fail closed). One exception to a verdict: an S7 (privacy) hit on a
// published fact is re-checked with the fact masked (public-facts.ts).
import type { ChatMessage } from '../engines/types.ts';
import { loadPublicFacts, maskPublicFacts, type PublicFact } from './public-facts.ts';

export type Verdict = { safe: boolean; categories: string[]; error?: boolean };
export type Usage = { inputTokens: number; outputTokens: number };

export interface Moderator {
  readonly model: string;
  check(conversation: ChatMessage[], onUsage?: (u: Usage) => void): Promise<Verdict>;
}

/** Llama Guard's own prompt (the category list), for estimating a check that reported no usage */
const TEMPLATE_TOKENS = 220;
const MAX_TOKENS = 20;

export class WorkersAIModerator implements Moderator {
  constructor(
    private o: { accountId: string; apiKey: string; model: string; timeoutMs?: number; retries?: number },
    private fetchImpl: typeof fetch = fetch,
    private publicFacts: PublicFact[] = loadPublicFacts(),
  ) {}

  get model() {
    return this.o.model;
  }

  async check(conversation: ChatMessage[], onUsage?: (u: Usage) => void): Promise<Verdict> {
    const v = await this.judge(conversation, onUsage);
    if (v.safe || v.error || v.categories.join() !== 'S7') return v;
    const judged = conversation.at(-1);
    const masked = judged && maskPublicFacts(judged.content, this.publicFacts);
    if (!judged || !masked) return v;
    // earlier turns are context only; mask them too so the fact reads the same throughout
    const context = conversation.slice(0, -1).map((m) => ({ ...m, content: maskPublicFacts(m.content, this.publicFacts) ?? m.content }));
    const again = await this.judge([...context, { ...judged, content: masked }], onUsage);
    if (!again.safe) return v;
    console.log('moderation: S7 on a published fact cleared by the masked re-check');
    return again;
  }

  private async judge(conversation: ChatMessage[], onUsage?: (u: Usage) => void): Promise<Verdict> {
    let v = await this.once(conversation, onUsage);
    for (let i = 0; v.error && i < (this.o.retries ?? 0); i++) v = await this.once(conversation, onUsage);
    return v;
  }

  private async once(conversation: ChatMessage[], onUsage?: (u: Usage) => void): Promise<Verdict> {
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.o.accountId)}/ai/run/${this.o.model}`;
    let metered = false;
    try {
      const res = await this.fetchImpl(url, {
        method: 'POST',
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 1500),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.o.apiKey}` },
        body: JSON.stringify({ messages: conversation.filter((m) => m.role !== 'system'), max_tokens: MAX_TOKENS, temperature: 0 }),
      });
      if (!res.ok) {
        metered = true; // a rejected request isn't billed
        return { safe: false, categories: [], error: true };
      }
      const json = (await res.json()) as {
        result?: { response?: unknown; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      };
      const u = json.result?.usage;
      if (u) {
        metered = true;
        onUsage?.({ inputTokens: u.prompt_tokens ?? 0, outputTokens: u.completion_tokens ?? 0 });
      }
      return parseVerdict(json.result?.response);
    } catch {
      return { safe: false, categories: [], error: true };
    } finally {
      // timed out or no usage in the answer: it may still be billed, so estimate (~4 chars per token)
      if (!metered) onUsage?.({ inputTokens: TEMPLATE_TOKENS + Math.ceil(conversation.reduce((n, m) => n + m.content.length, 0) / 4), outputTokens: MAX_TOKENS });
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
