import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { fake, resetBrowser } from '../test/browser.ts';
import { buildFixtures, CACHE, load, RATE, readWav, writeWav } from './fixtures.ts';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));
vi.mock('playwright-core', async () => (await import('../test/browser.ts')).playwright);
const execFileSync = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync, default: { execFileSync } }));

const fillers = join(CACHE, '..', '..', '..', 'public', 'fillers');
const platform = process.platform;
const setPlatform = (value: string) => Object.defineProperty(process, 'platform', { value });

beforeEach(() => {
  vfs.reset();
  resetBrowser();
  execFileSync.mockReset();
  vfs.vfs.dirs.set(fillers, ['a.mp3', 'manifest.json']);
  vfs.put(join(fillers, 'a.mp3'), 'mp3');
  vfs.put(join(CACHE, 'owyn-a.wav'), null);
  for (let i = 0; i < 6; i++) vfs.put(join(CACHE, `say-${i}.wav`), null);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) vfs.put(join(CACHE, `slow-${i}-${j}.wav`), null);
  vi.stubGlobal('OfflineAudioContext', class {
    async decodeAudioData() {
      return { getChannelData: () => Float32Array.from([0, 0.5, -0.5]) };
    }
  });
});
afterEach(() => {
  setPlatform(platform);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('wav files', () => {
  it('round-trips 16 kHz PCM16, clipping what is out of range', () => {
    writeWav('/virtual/x.wav', Float32Array.from([0, 0.5, -2, 2]));
    const x = readWav('/virtual/x.wav');
    expect(x).toHaveLength(4);
    expect([x[1], x[2], x[3]]).toEqual([expect.closeTo(0.5, 3), expect.closeTo(-1, 3), expect.closeTo(1, 3)]);
  });

  it('skips other chunks and reads the first of several channels; refuses other formats', () => {
    const chunk = (id: string, data: Buffer) => {
      const h = Buffer.alloc(8);
      h.write(id);
      h.writeUInt32LE(data.length, 4);
      return Buffer.concat([h, data, Buffer.alloc(data.length & 1)]);
    };
    const fmt = (rate: number) => {
      const f = Buffer.alloc(16);
      f.writeUInt16LE(2, 2);
      f.writeUInt32LE(rate, 4);
      f.writeUInt16LE(16, 14);
      return chunk('fmt ', f);
    };
    const samples = Buffer.alloc(8);
    samples.writeInt16LE(16384, 0);
    samples.writeInt16LE(-16384, 4);
    const wav = (...c: Buffer[]) => Buffer.concat([Buffer.from('RIFF....WAVE'), ...c]);
    vfs.put('/virtual/s.wav', wav(chunk('LIST', Buffer.from('odd')), fmt(RATE), chunk('data', samples)));
    expect([...readWav('/virtual/s.wav')]).toEqual([0.5, -0.5]);
    vfs.put('/virtual/bad.wav', wav(fmt(44100), chunk('data', samples)));
    expect(() => readWav('/virtual/bad.wav')).toThrow('need 16 kHz PCM16, got 44100 Hz');
    vfs.put('/virtual/empty.wav', wav(fmt(RATE)));
    expect(() => readWav('/virtual/empty.wav')).toThrow('no data chunk');
  });
});

describe('fixtures', () => {
  it('decodes the filler clips with Chrome and speaks the sentences with `say` on macOS', async () => {
    setPlatform('darwin');
    vi.stubEnv('CHROME_PATH', '');
    await buildFixtures();
    expect(fake.launches).toEqual([{ channel: 'chrome' }]);
    expect(readWav(join(CACHE, 'owyn-a.wav'))).toHaveLength(3);
    expect(execFileSync).toHaveBeenCalledTimes(6 + 12);
    expect(execFileSync.mock.calls[0]![1]).toEqual(expect.arrayContaining(['-v', 'Samantha', join(CACHE, 'say-0.wav')]));
  });

  it('keeps what is cached, and has no sentences off macOS', async () => {
    setPlatform('linux');
    vfs.put(join(CACHE, 'owyn-a.wav'), 'cached');
    await buildFixtures();
    expect(fake.launches).toEqual([]);
    expect(execFileSync).not.toHaveBeenCalled();
    setPlatform('darwin');
    for (let i = 0; i < 6; i++) vfs.put(join(CACHE, `say-${i}.wav`), 'x');
    for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) vfs.put(join(CACHE, `slow-${i}-${j}.wav`), 'x');
    await buildFixtures();
    expect(execFileSync).not.toHaveBeenCalled();
    vi.stubEnv('CHROME_PATH', '/c');
    vfs.put(join(CACHE, 'owyn-a.wav'), null);
    await buildFixtures();
    expect(fake.launches).toEqual([{ executablePath: '/c' }]);
  });

  it('loads the cached clips of a kind in order', () => {
    for (const n of ['say-1.wav', 'say-0.wav']) writeWav(join(CACHE, n), Float32Array.from([0.25]));
    vfs.vfs.dirs.set(CACHE, ['say-1.wav', 'owyn-a.wav', 'say-0.wav', 'say.txt']);
    expect(load('say-').map((c) => [c.name, c.x.length])).toEqual([['say-0.wav', 1], ['say-1.wav', 1]]);
  });
});
