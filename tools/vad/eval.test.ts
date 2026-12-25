// The VAD evaluation on tone bursts in place of speech, with Silero faked (the real model takes too long over the
// scenes); the real VoiceInput and energy VAD run.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureConsole, run } from '../test/run.ts';

const fx = vi.hoisted(() => ({ clips: {} as Record<string, number[]>, written: [] as string[] }));
vi.mock('./fixtures', () => ({
  RATE: 16000,
  CACHE: '/virtual/cache',
  buildFixtures: async () => {},
  writeWav: (p: string) => fx.written.push(p),
  // tone bursts of the given lengths (s)
  load: (prefix: string) => (fx.clips[prefix] ?? []).map((s, i) => ({ name: `${prefix}${i}`, x: Float32Array.from({ length: s * 16000 }, (_, k) => 0.4 * Math.sin(k / 3)) })),
}));
vi.mock('node:fs', async (real) => ({ ...(await real<object>()), mkdirSync: () => undefined }));
vi.mock('onnxruntime-web', () => ({ env: { wasm: {}, versions: { web: '0.0' } } }));

/** probability of a 512-sample window, from its loudness */
const silero = vi.hoisted(() => ({ score: (_rms: number) => 0 }));
vi.mock('../../src/silero', () => ({
  SILERO_WINDOW: 512,
  SileroModel: {
    create: async () => ({
      lastMs: 0.5,
      reset() {},
      async feed(pcm: Int16Array) {
        const rms = Math.sqrt(pcm.reduce((a, v) => a + v * v, 0) / pcm.length) / 32768;
        return [{ prob: silero.score(rms) }];
      },
    }),
  },
}));

const load = (args: string[] = []) => run(() => import('./eval.ts'), args, 'eval.ts');
type Summary = { falseStarts: number; falseBarge: number; missed: string; premature: number; clipped: number; startMs: string; endMs: string };
const totals = (lines: string[], kind: string) => JSON.parse(lines.find((l) => l.startsWith(`  ${kind}`))!.slice(9)) as Summary;

beforeEach(() => {
  fx.clips = { 'owyn-': [1, 0.5], 'say-': [1, 1.2], 'slow-0-': [0.6, 0.6], 'slow-1-': [0.5, 0.5] };
  fx.written.length = 0;
  silero.score = (rms) => (rms > 0.08 ? 0.99 : 0.01);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// The sweep replays six full-length scenes across every VAD setting, including the real energy VAD.
describe('VAD evaluation', { timeout: 240_000 }, () => {
  it('scores each scene with both VADs, and sweeps the settings with --sweep', async () => {
    const { lines, out } = captureConsole();
    await load(['--sweep', '--write']);
    expect(out()).toContain('Silero v5, onnxruntime-web 0.0');
    for (const scene of ['quiet room', 'music', 'noise + clatter', 'echo -20 dB (barge-in)', 'echo -12 dB (barge-in)', 'slow talker']) {
      expect(lines.filter((l) => l.startsWith(scene))).toHaveLength(2);
    }
    const silero = totals(lines, 'silero');
    expect(silero.missed).toMatch(/^\d+\/\d+$/);
    expect(+silero.missed.split('/')[0]!).toBeLessThan(+silero.missed.split('/')[1]! / 4);
    const quiet = JSON.parse(lines.find((l) => l.startsWith('quiet room') && l.includes('energy'))!.slice(45)) as Summary;
    expect(quiet).toMatchObject({ falseStarts: 0, missed: '0/3', premature: 0 });
    const [p50] = quiet.startMs.split('/').map(Number);
    expect(p50).toBeGreaterThan(0);
    expect(p50).toBeLessThan(400);
    expect(out()).toContain('sweep (all scenes):');
    expect(out()).toContain('hangover 500+300');
    expect(out()).toContain('barge 0.95 320');
    expect(fx.written).toHaveLength(6);
    expect(fx.written[0]).toBe('/virtual/cache/scenes/quiet-room.wav');
  });

  it('counts every utterance as missed when nothing is heard, and lists them with VAD_DEBUG', async () => {
    silero.score = () => 0;
    vi.stubEnv('VAD_DEBUG', '1');
    fx.clips = { 'say-': [1], 'owyn-': [0.5] };
    const { lines, out } = captureConsole();
    await load();
    const [missed, all] = totals(lines, 'silero').missed.split('/');
    expect(missed).toBe(all);
    expect(totals(lines, 'silero').startMs).toBe('NaN/NaN');
    expect(out()).toContain('missed quiet room silero utt0');
    // no slow phrases: no slow-talker scene
    expect(out()).not.toContain('slow talker (');
  });

  it('counts starts with nobody talking as false ones', async () => {
    silero.score = () => 0.99;
    const { lines } = captureConsole();
    await load();
    const s = totals(lines, 'silero');
    expect(s.falseStarts + s.falseBarge).toBeGreaterThan(0);
  });

  it('says how to get fixtures when there are none', async () => {
    fx.clips = {};
    captureConsole();
    await expect(load()).rejects.toThrow('no fixtures');
  });
});
