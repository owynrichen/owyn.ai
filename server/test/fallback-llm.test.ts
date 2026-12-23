import { describe, expect, it } from 'vitest';
import { FallbackLLM } from '../src/engines/fallback-llm.ts';
import type { ChatMessage, LLM, TokenUsage } from '../src/engines/types.ts';

const msgs: ChatMessage[] = [{ role: 'user', content: 'hi there' }];

/** emits `parts` after `delayMs`; throws after `failAt` parts if set */
function fake(model: string, parts: string[], o: { delayMs?: number; failAt?: number } = {}): LLM {
  return {
    model,
    async *streamChat(_m, signal, onUsage) {
      await new Promise<void>((res, rej) => {
        const t = setTimeout(res, o.delayMs ?? 0);
        signal.addEventListener('abort', () => (clearTimeout(t), rej(new Error('aborted'))));
      });
      for (let i = 0; i < parts.length; i++) {
        if (o.failAt === i) throw new Error('boom');
        yield parts[i]!;
      }
      if (o.failAt === parts.length) throw new Error('boom');
      onUsage?.({ inputTokens: 10, outputTokens: parts.length });
    },
  };
}

async function run(llm: LLM, signal = new AbortController().signal) {
  const usage: TokenUsage[] = [];
  const events: string[] = [];
  let text = '';
  let error = '';
  try {
    for await (const d of llm.streamChat(msgs, signal, (u) => usage.push(u), {
      onAttempt: (m, r) => events.push(`${r}:${m}`),
      onFailure: (m, r) => events.push(`fail:${m}:${r}`),
    }))
      text += d;
  } catch (e) {
    error = (e as Error).message;
  }
  return { text, usage, events, error };
}

describe('FallbackLLM', () => {
  it('uses the primary when it is in time', async () => {
    const r = await run(new FallbackLLM(fake('a', ['Hi.']), fake('b', ['Yo.']), { firstTokenTimeoutMs: 100 }));
    expect(r.text).toBe('Hi.');
    expect(r.events).toEqual(['primary:a']);
    expect(r.usage).toEqual([{ inputTokens: 10, outputTokens: 1, model: 'a' }]);
  });

  it('falls back after the first-token timeout and meters both', async () => {
    const r = await run(new FallbackLLM(fake('a', ['Hi.'], { delayMs: 500 }), fake('b', ['Yo.']), { firstTokenTimeoutMs: 30 }));
    expect(r.text).toBe('Yo.');
    expect(r.events).toEqual(['primary:a', 'fail:a:timeout', 'fallback:b']);
    expect(r.usage.map((u) => u.model)).toEqual(['a', 'b']);
  });

  it('falls back on an error before any text', async () => {
    const r = await run(new FallbackLLM(fake('a', ['Hi.'], { failAt: 0 }), fake('b', ['Yo.']), { firstTokenTimeoutMs: 0 }));
    expect(r.text).toBe('Yo.');
    expect(r.events).toContain('fail:a:error');
  });

  it('ends the reply quietly on an error after text was sent', async () => {
    const r = await run(new FallbackLLM(fake('a', ['Hi.', ' More'], { failAt: 1 }), fake('b', ['Yo.']), { firstTokenTimeoutMs: 100 }));
    expect(r.text).toBe('Hi.');
    expect(r.error).toBe('');
    expect(r.events).toEqual(['primary:a', 'fail:a:mid_reply']);
  });

  it('does not fall back when the caller aborts', async () => {
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 10);
    const r = await run(new FallbackLLM(fake('a', ['Hi.'], { delayMs: 500 }), fake('b', ['Yo.']), { firstTokenTimeoutMs: 100 }), ctl.signal);
    expect(r.error).toBe('aborted');
    expect(r.events).toEqual(['primary:a']);
  });

  it('throws when the fallback fails too', async () => {
    const r = await run(new FallbackLLM(fake('a', [], { failAt: 0 }), fake('b', [], { failAt: 0 }), { firstTokenTimeoutMs: 100 }));
    expect(r.error).toBe('boom');
  });
});
