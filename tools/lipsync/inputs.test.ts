import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { captureConsole, run } from '../test/run.ts';
import { fake, resetBrowser } from '../test/browser.ts';
import { clipsInVfs, SECONDS, stubAudio } from './test/clips.ts';
import { decodeAll, findChrome, loadClips } from './audio.ts';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));
vi.mock('playwright-core', async () => (await import('../test/browser.ts')).playwright);
const execFileSync = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync, default: { execFileSync } }));

beforeEach(() => {
  vfs.reset();
  resetBrowser();
  stubAudio();
  clipsInVfs();
  execFileSync.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('test clips', () => {
  it('maps corpus words to a live track and takes the prebaked tracks as they are, without breaths', () => {
    const clips = loadClips();
    expect(clips.map((c) => [c.id, c.set, c.path])).toEqual([['live-1', 'live', 'tools/lipsync/corpus/live-1.mp3'], ['hmm', 'prebaked', 'public/fillers/hmm.mp3']]);
    expect(clips[0]!.track.map((v) => v.viseme)).toEqual(expect.arrayContaining(['viseme_PP', 'viseme_aa', 'viseme_sil']));
    expect(clips[1]!.track).toHaveLength(3);
    vfs.put('tools/lipsync/corpus/corpus.json', null);
    vfs.put('public/fillers/manifest.json', { clips: [] });
    expect(loadClips()).toEqual([]);
  });

  it('decodes each clip in the browser at the asked rate', async () => {
    const out = await decodeAll(loadClips(), 8000);
    expect([...out.keys()]).toEqual(['live-1', 'hmm']);
    expect(out.get('hmm')!.rate).toBe(8000);
    expect(out.get('hmm')!.pcm).toHaveLength(SECONDS * 8000);
    expect(fake.closed).toBe(1);
    expect((await decodeAll([])).size).toBe(0);
  });

  it('finds a Chrome: the env first, then the usual places, else playwright’s own', () => {
    vi.stubEnv('OWYN_CHROME', '/my/chrome');
    expect(findChrome()).toBe('/my/chrome');
    vi.stubEnv('OWYN_CHROME', '');
    const places = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'];
    const only = (p?: string) => places.forEach((x) => vfs.put(x, x === p ? '' : null));
    for (const p of places) {
      only(p);
      expect(findChrome()).toBe(p);
    }
    only();
    expect(findChrome()).toBeUndefined();
  });
});

describe('align.ts', () => {
  const load = () => run(() => import('./align.ts'), [], 'align.ts');

  it('gives MFA a WAV and the plain text per clip, and keeps the phones it gets back', async () => {
    vfs.put('public/fillers/manifest.json', { clips: [{ id: 'hmm', kind: 'think', text: '[laughs] well-being', file: 'hmm.mp3', words: [{}], visemes: [] }] });
    const given = new Map<string, Buffer>();
    execFileSync.mockImplementation((_bin: string, args: string[]) => {
      for (const [k, v] of vfs.vfs.files) if (k.startsWith(args[1]!) && v) given.set(k.slice(args[1]!.length + 1), v);
      vfs.put(`${args[4]}/hmm.json`, { tiers: { phones: { entries: [[0.12345, 0.2, 'M']] } } });
    });
    const { out } = captureConsole();
    await load();
    expect(given.get('hmm.txt')!.toString()).toBe(' well being');
    const wav = given.get('hmm.wav')!;
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.length).toBe(44 + SECONDS * 16000 * 2);
    expect(execFileSync.mock.calls[0]![1]).toContain('english_us_arpa');
    expect(vfs.json('tools/lipsync/alignments.json')).toEqual({ hmm: [['M', 0.123, 0.2]] });
    expect(out()).toContain('live-1: no alignment');
    expect(out()).toContain('1/2 clips aligned');
    expect(vfs.vfs.removed.some((p) => p.includes('owyn-mfa-'))).toBe(true);
  });

  it('does nothing when imported by another tool', async () => {
    await run(() => import('./align.ts'), [], 'eval.ts');
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

describe('corpus.ts', () => {
  const load = () => run(() => import('./corpus.ts'), [], 'corpus.ts');
  const reply = () => new Response(JSON.stringify({ audio_base64: Buffer.from('mp3!').toString('base64'), alignment: { characters: ['h', 'i'], character_start_times_seconds: [0, 0.1], character_end_times_seconds: [0.1, 0.2] } }));

  beforeEach(() => vfs.put('tools/fillers/fillers.json', { voiceId: 'v', model: 'm', format: 'f' }));

  it('voices only the sentences it does not have yet', async () => {
    vfs.put('tools/lipsync/corpus/corpus.json', [{ id: 'five-fish', text: 'changed', file: 'x', words: [] }]);
    const fetch = vi.fn(async () => reply());
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('ELEVENLABS_API_KEY', 'k');
    captureConsole();
    await load();
    const made = vfs.json('tools/lipsync/corpus/corpus.json');
    expect(fetch).toHaveBeenCalledTimes(made.length);
    expect(made[0]).toMatchObject({ id: 'peter-piper', file: 'peter-piper.mp3', words: [{ word: 'hi', start: 0, end: 0.2 }] });
    expect(vfs.text('tools/lipsync/corpus/peter-piper.mp3')).toBe('mp3!');
    fetch.mockClear();
    await load();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails without a key or on an HTTP error', async () => {
    vfs.put('tools/lipsync/corpus/corpus.json', null);
    vi.stubEnv('ELEVENLABS_API_KEY', '');
    await expect(load()).rejects.toThrow('ELEVENLABS_API_KEY is not set');
    vi.stubEnv('ELEVENLABS_API_KEY', 'k');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })));
    await expect(load()).rejects.toThrow('peter-piper: HTTP 401');
  });
});
