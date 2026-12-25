import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MOODS } from '../../shared/protocol.ts';
import { estimateMood, mergeMood, MoodClassifier, moodVoice, parseMood, parseTone, toneNote } from '../src/mood.ts';

const tone = parseTone(readFileSync(new URL('../../config/tone.md', import.meta.url), 'utf8'));

describe('estimateMood', () => {
  it.each([
    ['I just got the job, I am so excited!', 'upbeat'],
    ['How do wings make lift?', 'curious'],
    ['This stupid thing never works, so annoying.', 'frustrated'],
    ['My dog died this morning.', 'sad'],
    ["I can't cope anymore.", 'distressed'],
    ['Lately I keep thinking about hurting myself', 'distressed'],
    ["I don't see the point in getting up anymore.", 'distressed'],
    ["You're a worthless idiot.", 'hostile'],
    ['I work in logistics too.', 'neutral'],
    ["I'm not excited about it.", 'neutral'],
    ['How do I kill a stuck process?', 'curious'],
    ['That made me die laughing.', 'neutral'],
  ])('%s -> %s', (text, mood) => expect(estimateMood(text)).toBe(mood));
});

describe('mergeMood', () => {
  it('keeps distress from either reader', () => {
    expect(mergeMood('distressed', 'upbeat')).toBe('distressed');
    expect(mergeMood('neutral', 'distressed')).toBe('distressed');
  });
  it('lets the model refine, but not blank out matched words', () => {
    expect(mergeMood('neutral', 'sad')).toBe('sad');
    expect(mergeMood('frustrated', 'neutral')).toBe('frustrated');
    expect(mergeMood('sad', null)).toBe('sad');
  });
});

describe('config/tone.md', () => {
  it('has a general line and notes for the moods that change tone', () => {
    for (const k of ['general', 'upbeat', 'frustrated', 'sad', 'distressed', 'hostile', 'after_heavy'] as const) expect(tone[k]?.note).toBeTruthy();
  });
  it('keeps the crisis wording for distress', () => expect(tone.distressed!.note).toMatch(/emergency services[\s\S]*988/));
  it('adds the mood, and stays gentle the turn after a heavy one', () => {
    expect(toneNote(tone, 'sad', 'neutral')).toContain(tone.sad!.note);
    expect(toneNote(tone, 'curious', 'sad')).toContain(tone.after_heavy!.note);
    expect(toneNote(tone, 'sad', 'sad')).not.toContain(tone.after_heavy!.note);
    expect(toneNote({}, 'sad', 'neutral')).toBe('');
  });
});

describe('moodVoice', () => {
  const base = { stability: 0.5, similarity_boost: 0.9, style: 0, speed: 1 };
  it('moves the saved settings, within limits', () => {
    expect(moodVoice(base, { stability: 0.1, speed: -0.05 })).toEqual({ ...base, stability: 0.6, speed: 0.95 });
    expect(moodVoice(base, { stability: 5, style: 5, speed: -5 })).toEqual({ ...base, stability: 0.65, style: 0.2, speed: 0.92 });
    for (const m of MOODS) {
      const v = moodVoice(base, tone[m]?.voice);
      if (v) expect(v.similarity_boost).toBe(0.9);
    }
  });
  it('leaves the voice alone without saved settings or deltas', () => {
    expect(moodVoice(null, { stability: 0.1 })).toBeUndefined();
    expect(moodVoice(base, undefined)).toBeUndefined();
  });
});

describe('MoodClassifier', () => {
  const reply = (response: unknown) => (async () => new Response(JSON.stringify({ result: { response } }))) as typeof fetch;
  const classify = (f: typeof fetch) => new MoodClassifier({ accountId: 'a', apiKey: 'k', model: 'm' }, f).classify('hi', new AbortController().signal);
  it('reads a one-word answer and ignores anything else', async () => {
    expect(await classify(reply('Sad.'))).toBe('sad');
    expect(await classify(reply("I'm a large language model"))).toBeNull();
    expect(await classify((async () => new Response('no', { status: 500 })) as typeof fetch)).toBeNull();
    expect(parseMood(undefined)).toBeNull();
  });
});
