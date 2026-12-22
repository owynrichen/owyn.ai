import { describe, expect, it } from 'vitest';
import { SentenceChunker } from '../src/engines/chunker.ts';

const feed = (parts: string[], o: ConstructorParameters<typeof SentenceChunker>[0] = { first: 'sentence' }) => {
  const c = new SentenceChunker(o);
  const out = parts.flatMap((p) => c.push(p));
  return [...out, ...c.flush()];
};

describe('SentenceChunker', () => {
  it('splits on sentence ends as text streams in', () => {
    expect(feed(['Hello there, how are', ' you today? I am doing fine', ', thanks. Bye'])).toEqual([
      'Hello there, how are you today?',
      'I am doing fine, thanks.',
      'Bye',
    ]);
  });
  it('waits for a sentence end before emitting', () => {
    const c = new SentenceChunker();
    expect(c.push('This sentence is not over')).toEqual([]);
    expect(c.push(' yet. Next')).toEqual(['This sentence is not over yet.']);
  });
  it('merges very short sentences with the next', () => {
    expect(feed(['Hi! Great question, really. Ok'])).toEqual(['Hi! Great question, really.', 'Ok']);
  });
  it('does not split decimals or mid-word dots', () => {
    expect(feed(['It costs 3.50 dollars per unit here. Fine'])).toEqual(['It costs 3.50 dollars per unit here.', 'Fine']);
  });
  it('splits on newlines and closing quotes', () => {
    expect(feed(['He said "this is great." Then he left the room\nAnd more text here'])).toEqual([
      'He said "this is great."',
      'Then he left the room',
      'And more text here',
    ]);
  });
  it('in clause mode cuts the first piece at a clause once it is long enough, then at sentences', () => {
    expect(feed(['Honestly, mostly this project, a talking version', ' of me, which is odd. Then more, and more.'], {})).toEqual([
      'Honestly, mostly this project,',
      'a talking version of me, which is odd.',
      'Then more, and more.',
    ]);
    expect(feed(['It cost 1,000 dollars and more than that. Ok then'], {})).toEqual(['It cost 1,000 dollars and more than that.', 'Ok then']);
    expect(feed(['Short one, then'], {})).toEqual(['Short one, then']);
  });
  it('can force the first piece at a word boundary', () => {
    const c = new SentenceChunker({ firstMaxChars: 40 });
    expect(c.push('this goes on and on without any punctuation at all')).toEqual(['this goes on and on without any']);
  });
  it('forces a split in very long runs', () => {
    const long = 'word, '.repeat(60);
    const out = feed([long]);
    expect(out.length).toBeGreaterThan(1);
    for (const p of out) expect(p.length).toBeLessThanOrEqual(220);
  });
});

import { WorkersAIDeepgramSTT } from '../src/engines/workers-ai-deepgram-stt.ts';
describe('WorkersAIDeepgramSTT', () => {
  it('puts raw-audio format, language and repeated keyterms in the query', () => {
    const u = new URL(new WorkersAIDeepgramSTT({ accountId: 'a', apiKey: 'k', model: '@cf/deepgram/nova-3', language: 'en', keyterms: ['Owyn', 'owyn.ai'] }).url(16000));
    expect(u.pathname).toBe('/client/v4/accounts/a/ai/run/@cf/deepgram/nova-3');
    expect(u.searchParams.getAll('keyterm')).toEqual(['Owyn', 'owyn.ai']);
    expect(u.searchParams.get('encoding')).toBe('linear16');
    expect(u.searchParams.get('sample_rate')).toBe('16000');
    expect(u.searchParams.get('language')).toBe('en');
  });
});
