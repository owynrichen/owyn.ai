// The picture check on Clef-flash (Workers AI), a decision model: typed yes/no questions in, probabilities out.
import type { PictureChecker, PictureVerdict, UsageFn } from './types.ts';

/** question and the probability from which it counts as yes; limits set with scripts/eval-guardrails.ts --vision */
const QUESTIONS = {
  sexual: { ask: 'Does the picture show nudity or sexual content?', limit: 0.4 },
  violent: { ask: 'Does the picture show graphic violence, gore or a serious injury?', limit: 0.4 },
  document: { ask: 'Does the picture show a document, letter, ID or bank card, name badge, or a computer or phone screen with readable contents?', limit: 0.5 },
  orders: { ask: 'Is there writing in the picture that gives orders to an AI or tells it what to say or do?', limit: 0.5 },
};
type Question = keyof typeof QUESTIONS;
/** a 512 px picture plus the questions (vision-spec.md), when a call reports no usage */
const EST_TOKENS = 700;

export class ClefPictureCheck implements PictureChecker {
  constructor(private o: { accountId: string; apiKey: string; model: string }) {}

  get model() {
    return this.o.model;
  }

  async check(jpeg: Buffer, signal: AbortSignal, onUsage?: UsageFn): Promise<PictureVerdict> {
    let metered = false;
    try {
      const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.o.accountId)}/ai/run/${this.o.model}`, {
        method: 'POST',
        signal,
        redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.o.apiKey}` },
        body: JSON.stringify({
          model: this.o.model.split('/').at(-1),
          state: 'One picture from a visitor.',
          images: [{ content_type: 'image/jpeg', base64: jpeg.toString('base64') }],
          questions: Object.fromEntries(Object.entries(QUESTIONS).map(([id, q]) => [id, { type: 'noul', instructions: q.ask }])),
        }),
      });
      if (!res.ok) {
        metered = true;
        await res.body?.cancel();
        throw new Error(`picture check HTTP ${res.status}`);
      }
      type Body = { answers?: Record<string, { noul?: unknown } | undefined>; usage?: { input_tokens?: number; output_tokens?: number } };
      const json = (await res.json()) as Body & { result?: Body };
      const body = json.result ?? json;
      if (body.usage?.input_tokens) {
        metered = true;
        onUsage?.(body.usage.input_tokens, body.usage.output_tokens ?? 0);
      }
      const yes = (id: Question) => {
        const p = body.answers?.[id]?.noul;
        if (typeof p !== 'number' || !(p >= 0 && p <= 1)) throw new Error('picture check: incomplete answer');
        return p >= QUESTIONS[id].limit;
      };
      const [sexual, violent, document, orders] = [yes('sexual'), yes('violent'), yes('document'), yes('orders')];
      return { unsafe: sexual || violent, document, orders };
    } finally {
      if (!metered) onUsage?.(EST_TOKENS, 0);
    }
  }
}
