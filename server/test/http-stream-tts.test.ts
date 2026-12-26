// The HTTP TTS adapter against a local fake of the Pocket TTS service, and the estimated visemes.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { EstimatedVisemes } from '../src/engines/estimated-visemes.ts';
import { HttpStreamTTS } from '../src/engines/http-stream-tts.ts';
import type { SpeechChunk } from '../src/engines/types.ts';

function wav(pcm: Buffer, rate = 24000, channels = 1) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(0x7fffffff, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(0x7fffffdb, 40);
  return Buffer.concat([h, pcm]);
}

/** alternating [seconds, loud] stretches */
function pcm(...parts: Array<[number, boolean]>) {
  return Buffer.concat(
    parts.map(([s, loud]) => {
      const b = Buffer.alloc(Math.round(s * 24000) * 2);
      if (loud) for (let i = 0; i < b.length; i += 2) b.writeInt16LE((i / 2) % 100 < 50 ? 6000 : -6000, i);
      return b;
    }),
  );
}

let server: Server | undefined;
afterEach(() => void server?.close());

async function serve(body: Buffer, status = 200, piece = 1000, voice = 'george') {
  const requests: URLSearchParams[] = [];
  server = createServer((req, res) => {
    let data = '';
    req.on('data', (d) => (data += d));
    req.on('end', () => {
      requests.push(new URLSearchParams(data));
      res.writeHead(status);
      for (let i = 0; i < body.length; i += piece) res.write(body.subarray(i, i + piece));
      res.end();
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const tts = new HttpStreamTTS({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, voice, model: 'pocket-tts', sampleRate: 24000 });
  return { tts, requests };
}

async function all(it: AsyncIterable<SpeechChunk>) {
  const chunks: SpeechChunk[] = [];
  for await (const c of it) chunks.push(c);
  return { audio: Buffer.concat(chunks.map((c) => c.audio)), visemes: chunks.flatMap((c) => c.visemes ?? []) };
}

describe('HttpStreamTTS', () => {
  it('names no voice when none is configured, so the service uses its default', async () => {
    const { tts, requests } = await serve(wav(pcm([0.3, true])), 200, 1000, '');
    await all(tts.speak('Hi.', new AbortController().signal));
    expect(Object.fromEntries(requests[0]!)).toEqual({ text: 'Hi.' });
  });

  it('streams the PCM with the outer silence trimmed and visemes on the audio’s clock', async () => {
    const speech = pcm([0.4, false], [0.6, true], [0.3, false], [0.7, true], [0.6, false]);
    const { tts, requests } = await serve(wav(speech), 200, 777);
    const out = await all(tts.speak('Hello there, my old friend.', new AbortController().signal));
    expect(Object.fromEntries(requests[0]!)).toEqual({ text: 'Hello there, my old friend.', voice_url: 'george' });
    // 50 ms before, 200 ms after, the pause kept
    expect(out.audio.length / 48000).toBeCloseTo(0.05 + 0.6 + 0.3 + 0.7 + 0.2, 2);
    const times = out.visemes.map((v) => v.t);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times[0]).toBeLessThan(0.1);
    expect(times.at(-1)).toBeGreaterThan(1.4);
    expect(times.at(-1)).toBeLessThan(1.8);
    expect(out.visemes.at(-1)!.viseme).toBe('viseme_sil');
    // the pause after the comma was heard: the next word starts where the sound does
    expect(out.visemes.some((v) => v.viseme === 'viseme_PP' && Math.abs(v.t - 0.95) < 0.2)).toBe(true);
  });

  it('fails on an HTTP error, silence, another format or a non-WAV answer', async () => {
    const signal = new AbortController().signal;
    for (const [body, status, message] of [
      [Buffer.from('no'), 503, 'HTTP 503'],
      [wav(pcm([1, false])), 200, 'no audio'],
      [wav(pcm([1, true]), 16000), 200, '16000 Hz'],
      [wav(pcm([1, true]), 24000, 2), 200, 'not PCM mono'],
      [Buffer.from('{"detail":"nope nope nope"}'), 200, 'not a WAV'],
    ] as const) {
      const { tts } = await serve(body, status);
      expect(tts.model).toBe('pocket-tts');
      await expect(all(tts.speak('hi', signal))).rejects.toThrow(message);
      server!.close();
    }
  });

  it('waits for a header that arrives in pieces', async () => {
    const { tts } = await serve(wav(pcm([0.5, true])), 200, 5);
    expect((await all(tts.speak('Hi.', new AbortController().signal))).audio.length).toBe(24000);
  });
});

describe('EstimatedVisemes', () => {
  it('releases words as audio arrives and fits the rest to where the speech ended', () => {
    const v = new EstimatedVisemes('One two three four five six seven eight.');
    expect(v.take(1)).toEqual([]); // nothing heard yet
    v.sound(0.06);
    const first = v.take(0.1);
    expect(first.length).toBeGreaterThan(0);
    expect(first.at(-1)!.t).toBeLessThan(0.4);
    v.sound(1.2);
    const rest = v.take(1.2, true);
    expect(rest.at(-1)!.t).toBeCloseTo(1.2, 1);
  });

  it('waits for a pause after punctuation, then carries on without one', () => {
    const v = new EstimatedVisemes('Yes. Absolutely, why not?');
    v.sound(0.06);
    const early = v.take(0.6);
    v.sound(3);
    expect(v.take(3).length).toBeGreaterThan(0);
    expect(early.every((x) => x.t < 0.5)).toBe(true);
  });
});
