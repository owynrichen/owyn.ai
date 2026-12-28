import { describe, expect, it, vi } from 'vitest';
import { HONK_BEAT, HONK_GAP, Honker } from '../honk';

const due = (h: Honker, t = 0) => h.tick(t, false, false) || h.tick(t + HONK_BEAT + 0.01, false, false);

describe('clown horn timing', () => {
  it('waits until he has been quiet for a beat, once', () => {
    const h = new Honker(() => 0);
    h.turnEnd(true);
    expect(h.tick(1, true, false)).toBe(false);
    expect(h.tick(2, false, false)).toBe(false);
    expect(h.tick(2.1, false, false)).toBe(false);
    expect(h.tick(2.4, false, false)).toBe(true);
    expect(h.tick(3, false, false)).toBe(false);
  });

  it('is dropped when the visitor speaks, and by cancel', () => {
    const h = new Honker(() => 0);
    h.turnEnd(true);
    expect(h.tick(1, false, true)).toBe(false);
    expect(due(h, 2)).toBe(false);
    h.turnEnd(true);
    h.cancel();
    expect(due(h, 4)).toBe(false);
  });

  it('is rate-limited: a few turns apart, and not every time', () => {
    const h = new Honker(() => 0);
    const got: boolean[] = [];
    for (let i = 0; i < 2 * HONK_GAP + 1; i++) {
      h.turnEnd(true);
      got.push(due(h, i * 10));
    }
    expect(got).toEqual([true, false, false, true, false, false, true]);
    const unlucky = new Honker(() => 0.9);
    unlucky.turnEnd(true);
    expect(due(unlucky)).toBe(false);
  });

  it('fetches the sound once, and again after a failure', async () => {
    const fetched = vi.fn().mockResolvedValueOnce(new Response('', { status: 500 })).mockResolvedValue(new Response(new Uint8Array(4)));
    vi.stubGlobal('fetch', fetched);
    const ctx = { decodeAudioData: async () => 'buf' } as unknown as AudioContext;
    const h = new Honker();
    await expect(h.load(ctx)).rejects.toThrow('HTTP 500');
    await expect(h.load(ctx)).resolves.toBe('buf');
    await h.load(ctx);
    expect(fetched).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});
