// Microphone capture with a fake audio graph, and the worklet's 16 kHz PCM16 framing.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Mic } from './mic';

vi.mock('./mic-worklet.js?url', () => ({ default: '/mic-worklet.js' }));

afterEach(() => vi.unstubAllGlobals());

function fakeAudio() {
  const made: any[] = [];
  const node = (kind: string, extra: object = {}) => {
    const n = { kind, to: null as any, connect: (x: any) => (n.to = x), disconnect: vi.fn(), ...extra };
    made.push(n);
    return n;
  };
  const ctx = {
    destination: { kind: 'destination' },
    audioWorklet: { addModule: vi.fn(async () => {}) },
    createMediaStreamSource: () => node('source'),
    createGain: () => node('gain', { gain: { value: 1 } }),
  };
  vi.stubGlobal('AudioWorkletNode', function () {
    return node('worklet', { port: { onmessage: null, close: vi.fn() } });
  });
  const track = { stop: vi.fn() };
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [track] }));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  return { ctx, made, track, getUserMedia };
}

describe('mic', () => {
  it('asks for a clean mono mic, keeps the worklet silent, delivers frames and releases everything', async () => {
    const { ctx, made, track, getUserMedia } = fakeAudio();
    const frames: Int16Array[] = [];
    const mic = new Mic(ctx as never, (p) => frames.push(p));
    expect(mic.active).toBe(false);
    await mic.start();
    await mic.start();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    expect(ctx.audioWorklet.addModule).toHaveBeenCalledWith('/mic-worklet.js');
    expect(mic.active).toBe(true);
    const [source, worklet, sink] = made;
    expect([source.to, worklet.to, sink.to]).toEqual([worklet, sink, ctx.destination]);
    expect(sink.gain.value).toBe(0);
    worklet.port.onmessage({ data: new Int16Array([1, 2]).buffer });
    expect([...frames[0]!]).toEqual([1, 2]);
    mic.stop();
    expect(mic.active).toBe(false);
    expect(track.stop).toHaveBeenCalled();
    expect(worklet.port.close).toHaveBeenCalled();
    expect(source.disconnect).toHaveBeenCalled();
    mic.stop();
  });

  it('passes on a refused permission', async () => {
    const { ctx, getUserMedia } = fakeAudio();
    getUserMedia.mockRejectedValueOnce(new Error('NotAllowedError'));
    const mic = new Mic(ctx as never, () => {});
    await expect(mic.start()).rejects.toThrow('NotAllowedError');
    expect(mic.active).toBe(false);
  });
});

describe('mic worklet', () => {
  async function worklet(rate: number) {
    vi.resetModules();
    const posted: Int16Array[] = [];
    let Processor: any;
    vi.stubGlobal('sampleRate', rate);
    vi.stubGlobal('AudioWorkletProcessor', class {
      port = { postMessage: (b: ArrayBuffer) => posted.push(new Int16Array(b)) };
    });
    vi.stubGlobal('registerProcessor', (name: string, c: unknown) => {
      expect(name).toBe('mic-capture');
      Processor = c;
    });
    // @ts-expect-error plain JS worklet, no types
    await import('./mic-worklet.js');
    return { p: new Processor(), posted };
  }

  it('averages 48 kHz down to 16 kHz and posts 20 ms frames, clipped to PCM16', async () => {
    const { p, posted } = await worklet(48000);
    const block = new Float32Array(960 * 2);
    block.set([0.3, 0.6, 0.9], 0);
    block.fill(2, 3, 6);
    block.fill(-2, 6, 9);
    expect(p.process([[block]])).toBe(true);
    expect(posted.map((f) => f.length)).toEqual([320, 320]);
    expect(posted[0]![0]).toBe(Math.trunc(0.6 * 0x7fff));
    expect(posted[0]![1]).toBe(0x7fff);
    expect(posted[0]![2]).toBe(-0x8000);
  });

  it('keeps a partial frame between blocks and ignores an empty input', async () => {
    const { p, posted } = await worklet(16000);
    expect(p.process([[]])).toBe(true);
    expect(p.process([])).toBe(true);
    p.process([[new Float32Array(200)]]);
    expect(posted).toHaveLength(0);
    p.process([[new Float32Array(200)]]);
    expect(posted).toHaveLength(1);
  });
});
