// Text embeddings on Workers AI (@cf/baai/bge-m3 by default: $0.012 per M input tokens, 1024 dimensions).

export type Embedding = { vectors: number[][]; tokens: number };

export class WorkersAiEmbedder {
  constructor(private o: { accountId: string; apiKey: string; model: string }) {}

  get model() {
    return this.o.model;
  }

  async embed(texts: string[], signal: AbortSignal): Promise<Embedding> {
    const url = `https://api.cloudflare.com/client/v4/accounts/${this.o.accountId}/ai/run/${this.o.model}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.o.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: texts }),
      signal,
    });
    if (!res.ok) throw new Error(`embedding failed: HTTP ${res.status}`);
    const j = (await res.json()) as { result?: { data?: number[][]; meta?: Record<string, unknown> } };
    const vectors = j.result?.data;
    if (!vectors || vectors.length !== texts.length) throw new Error('embedding failed: bad response');
    const metaTokens = Number(j.result?.meta?.cost_metric_value_1);
    // ~4 characters per token when the response doesn't say
    const tokens = Number.isFinite(metaTokens) && metaTokens > 0 ? metaTokens : Math.ceil(texts.join(' ').length / 4);
    return { vectors, tokens };
  }
}
