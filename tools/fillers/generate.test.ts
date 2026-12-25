import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { captureConsole, Exit, run } from '../test/run.ts';
import { legacyGraphemes, legacySample, wordsFromLegacyTrack } from './legacy.ts';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));

const CFG = 'tools/fillers/fillers.json';
const MANIFEST = 'public/fillers/manifest.json';
const config = {
  voiceId: 'v1', model: 'm1', format: 'mp3',
  clips: [{ id: 'hmm', text: 'Hi.', kind: 'think', early: true }, { id: 'inhale', text: 'ah', kind: 'breath', model: 'm2' }],
  greetings: [{ id: 'greet', text: 'Hey', audience: 'one', time: 'morning' }, { id: 'anytime', text: 'Yo', audience: 'group' }],
};
const reply = () => new Response(JSON.stringify({
  audio_base64: Buffer.from('audio').toString('base64'),
  alignment: { characters: ['H', 'i'], character_start_times_seconds: [0, 0.1], character_end_times_seconds: [0.1, 0.2004] },
}));
const load = (args: string[] = []) => run(() => import('./generate.ts'), args);

beforeEach(() => {
  vfs.reset();
  vfs.put(CFG, config);
  vfs.put(MANIFEST, null);
  vi.stubEnv('ELEVENLABS_API_KEY', 'test-key');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('filler generation', () => {
  it('makes every clip and greeting once, with visemes except for breaths', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => reply());
    vi.stubGlobal('fetch', fetch);
    captureConsole();
    await load();
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(fetch.mock.calls[0]![0]).toContain('/v1/with-timestamps?output_format=mp3');
    expect(fetch.mock.calls[1]![1].body).toContain('"model_id":"m2"');
    expect(vfs.text('public/fillers/hmm.mp3')).toBe('audio');
    const m = vfs.json(MANIFEST);
    expect(m.clips.map((c: any) => [c.id, c.kind, c.duration, c.visemes.length > 0])).toEqual([['hmm', 'think', 0.2, true], ['inhale', 'breath', 0.2, false]]);
    expect(m.clips[0]).toMatchObject({ early: true, bytes: 5, file: 'hmm.mp3', words: [expect.objectContaining({ word: 'Hi' })] });
    expect(m.greetings[0]).toMatchObject({ audience: 'one', time: 'morning' });
    expect(m.greetings[1]).not.toHaveProperty('time');

    // a second run keeps unchanged clips without calls; a named one is made again, and so is everything with --force
    for (const id of ['hmm', 'inhale', 'greet', 'anytime']) vfs.put(`public/fillers/${id}.mp3`, 'audio');
    fetch.mockClear();
    await load();
    expect(fetch).not.toHaveBeenCalled();
    await load(['greet']);
    expect(fetch).toHaveBeenCalledTimes(1);
    await load(['--force']);
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('keeps the previous clip when the call fails, and leaves out one that never existed', async () => {
    vfs.put(MANIFEST, { clips: [{ id: 'hmm', text: 'Old', file: 'hmm.mp3', bytes: 1, duration: 1, visemes: [], hash: 'stale' }] });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('quota', { status: 429 })));
    const { out } = captureConsole();
    await load();
    expect(vfs.json(MANIFEST).clips).toMatchObject([{ id: 'hmm', text: 'Old' }]);
    expect(vfs.json(MANIFEST).greetings).toEqual([]);
    expect(out()).toContain('hmm: HTTP 429 quota');
  });

  it('handles a reply without alignment', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ audio_base64: '' }))));
    vfs.put(CFG, { ...config, greetings: undefined });
    captureConsole();
    await load();
    expect(vfs.json(MANIFEST).clips[0]).toMatchObject({ duration: 0, visemes: [] });
  });

  it('needs a key', async () => {
    vi.stubEnv('ELEVENLABS_API_KEY', '');
    await expect(load()).rejects.toThrow('ELEVENLABS_API_KEY is not set');
  });

  it('re-derives visemes without any call: from the forced alignment when there is one, else from the words', async () => {
    const words = [{ word: 'map', start: 0, end: 0.3 }];
    vfs.put(MANIFEST, {
      clips: [
        { id: 'a', text: 'map', kind: 'think', words, visemes: [] },
        { id: 'b', text: 'no', kind: 'think', visemes: [{ t: 0, viseme: 'viseme_nn', weight: 1 }, { t: 0.1, viseme: 'viseme_O', weight: 1 }, { t: 0.3, viseme: 'viseme_sil', weight: 1 }] },
        { id: 'c', text: 'ah', kind: 'breath', visemes: [] },
      ],
      greetings: [{ id: 'g', words, visemes: [] }, { id: 'h', visemes: ['kept'] }],
    });
    vfs.put('tools/lipsync/alignments.json', { a: [['M', 0, 0.1], ['AE1', 0.1, 0.2], ['P', 0.2, 0.3]] });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    captureConsole();
    await expect(load(['--revisemes'])).rejects.toBeInstanceOf(Exit);
    expect(fetch).not.toHaveBeenCalled();
    const m = vfs.json(MANIFEST);
    expect(m.clips[0].visemes.map((v: any) => v.phoneme)).toEqual(expect.arrayContaining(['M', 'AE', 'P']));
    expect(m.clips[1].words).toMatchObject([{ word: 'no', start: 0, end: 0.3 }]);
    expect(m.clips[2].visemes).toEqual([]);
    expect(m.greetings[0].visemes.length).toBeGreaterThan(0);
    expect(m.greetings[1].visemes).toEqual(['kept']);
  });

  it('works without alignments or greetings', async () => {
    vfs.put(MANIFEST, { clips: [] });
    vfs.put('tools/lipsync/alignments.json', null);
    await expect(load(['--revisemes'])).rejects.toBeInstanceOf(Exit);
    expect(vfs.json(MANIFEST).clips).toEqual([]);
  });
});

describe('legacy grapheme mapper', () => {
  it('reads digraphs first and marks everything else silent', () => {
    expect(legacyGraphemes('Watch 1')).toEqual([[0, 1, 'viseme_U'], [1, 1, 'viseme_aa'], [2, 3, 'viseme_CH'], [5, 1, 'viseme_sil'], [6, 1, 'viseme_sil']]);
  });

  it('recovers word timings and pauses from a track', () => {
    // "bb, so": the repeated b has one item only
    const track = [[0, 'viseme_PP'], [0.2, 'viseme_sil'], [0.4, 'viseme_SS'], [0.5, 'viseme_O'], [0.7, 'viseme_sil']].map(([t, viseme]) => ({ t: t as number, viseme: viseme as string, weight: 1 }));
    expect(wordsFromLegacyTrack('bb, so', track)).toEqual([
      { word: 'bb', start: 0, end: 0.2, pause: true },
      { word: 'so', start: 0.4, end: 0.7, pause: false },
    ]);
    expect(wordsFromLegacyTrack('so', [])).toMatchObject([{ start: NaN, end: 0 }]);
  });

  it('crossfades from the previous viseme over 60 ms', () => {
    const track = [{ t: 0, viseme: 'a', weight: 1 }, { t: 1, viseme: 'b', weight: 0.5 }];
    expect(legacySample(track, -1)).toEqual({});
    expect(legacySample(track, 1.03)).toEqual({ a: expect.closeTo(0.5), b: expect.closeTo(0.25) });
    expect(legacySample(track, 2)).toEqual({ b: 0.5 });
    expect(legacySample([{ t: 0, viseme: 'a', weight: 1 }, { t: 1, viseme: 'a', weight: 1 }], 1.03).a).toBeCloseTo(1);
  });
});
