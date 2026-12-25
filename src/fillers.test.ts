// Filler loading and the options/scheduler edges (the scheduling policy itself: src/test/thinking.test.ts).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FILLER_OPTIONS, FillerScheduler, fetchFillers, fillerOptionsFrom, loadFillers } from './fillers';
import type { FillerClip } from '../shared/fillers';

const clip = (id: string, kind: FillerClip['kind'] = 'short', early = true): FillerClip => ({ id, text: id, kind, early, file: `${id}.mp3`, bytes: 1, duration: 0.5, visemes: [], hash: id });
const serve = (files: Record<string, Response | Error>) =>
  vi.stubGlobal('fetch', async (url: string) => {
    const r = files[url.replace('/fillers/', '')]!;
    if (r instanceof Error) throw r;
    return r;
  });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('filler options', () => {
  it('?fillers=0 or off disables, a positive number sets the short threshold, junk is ignored', () => {
    expect(fillerOptionsFrom('0')).toBeNull();
    expect(fillerOptionsFrom('off')).toBeNull();
    expect(fillerOptionsFrom('900')!.shortAfterMs).toBe(900);
    for (const p of [null, '', 'soon', '-5']) expect(fillerOptionsFrom(p)).toBe(DEFAULT_FILLER_OPTIONS);
  });
});

describe('filler scheduling edges', () => {
  it('never repeats the only clip back to back', () => {
    const s = new FillerScheduler([clip('a')], DEFAULT_FILLER_OPTIONS, () => 0);
    s.begin(0, { voice: true, service: 'normal', speechSeconds: 1 });
    expect(s.tick(2000)?.id).toBe('a');
    s.begin(5000, { voice: true, service: 'normal', speechSeconds: 1 });
    expect(s.tick(7000)).toBeNull();
    s.cancel();
    s.transcript('late');
    expect(s.active).toBe(false);
  });

  it('plays nothing before the transcript if no clip is noncommittal', () => {
    const s = new FillerScheduler([]);
    s.setClips([clip('a', 'short', false)]);
    s.begin(0, { voice: true, service: 'normal', speechSeconds: 1 });
    expect(s.tick(2000)).toBeNull();
  });
});

describe('loading fillers', () => {
  const manifest = { clips: [clip('ok'), clip('missing'), clip('offline'), clip('garbled')] };
  const files = () => ({
    'manifest.json': Response.json(manifest),
    'ok.mp3': new Response('ok'),
    'missing.mp3': new Response('', { status: 404 }),
    'offline.mp3': new Error('offline'),
    'garbled.mp3': new Response('xx'),
  });

  it('keeps only the clips that could be fetched and decoded (callback or promise decoders)', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    serve(files());
    const callback = {
      decodeAudioData: (d: ArrayBuffer, ok: (b: unknown) => void, fail: (e: Error) => void) => {
        if (new TextDecoder().decode(d) === 'ok') ok({ duration: 1 });
        else fail(new Error('bad audio'));
      },
    };
    const a = await loadFillers(callback as never);
    expect(a.clips.map((c) => c.id)).toEqual(['ok']);
    expect([...a.buffers.keys()]).toEqual(['ok']);
    serve(files());
    const promised = { decodeAudioData: async () => ({ duration: 1 }) };
    const b = await loadFillers(promised as never, fetchFillers());
    expect(b.clips.map((c) => c.id)).toEqual(['ok', 'garbled']);
  });

  it('fails when there is no manifest', async () => {
    serve({ 'manifest.json': new Response('', { status: 404 }) });
    await expect(fetchFillers()).rejects.toThrow('HTTP 404');
  });
});
