import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../tools/test/script';

const h = vi.hoisted(() => ({ said: [] as string[], keyterms: [] as string[][], flux: 'Hey Owen', nova: 'Hey Owyn' as string | Error }));
vi.mock('node:child_process', async () => {
  const realFs = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    execFileSync: (_c: string, a: string[]) => {
      const wav = a[a.indexOf('-o') + 1]!;
      h.said.push(a[1]!);
      realFs.writeFileSync(wav, Buffer.concat([Buffer.from('RIFF....WAVEdata\0\0\0\0'), Buffer.alloc(640, 1)]));
    },
  };
});
vi.mock('../server/src/engines/workers-ai-flux-stt.ts', () => ({
  WorkersAIFluxSTT: class {
    constructor(private o: { keyterms: string[] }) {
      h.keyterms.push(o.keyterms);
    }
    open(_rate: number, on: (e: object) => void) {
      return {
        push: () => {},
        close: () => {},
        forceEnd: () => on(h.flux.startsWith('ERR') ? { type: 'error', error: 'down' } : { type: 'final', transcript: h.flux }),
      };
    }
  },
}));
vi.mock('../server/src/engines/workers-ai-deepgram-stt.ts', () => ({
  WorkersAIDeepgramSTT: class {
    async transcribe() {
      if (h.nova instanceof Error) throw h.nova;
      return h.nova;
    }
  },
}));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-stt-'));
const realSetInterval = globalThis.setInterval;
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
beforeEach(() => {
  h.said.length = h.keyterms.length = 0;
  // the script paces audio in real time (20 ms frames)
  vi.stubGlobal('setInterval', (f: () => void) => realSetInterval(f, 0));
  vi.stubEnv('VARIANTS', '{"Owyn":["Owyn"]}');
  vi.stubEnv('ELEVENLABS_API_KEY', '');
});
const run = (...args: string[]) => runScript(() => import('./stt-names'), args);

describe('STT name harness', () => {
  it('makes say clips once, scores both engines and shows what post-correction rescues', async () => {
    const dir = path.join(tmp, 'a');
    const real = path.join(tmp, 'real.wav');
    fs.writeFileSync(real, Buffer.concat([Buffer.from('RIFF....WAVEdata\0\0\0\0'), Buffer.alloc(100)]));
    const raw = path.join(tmp, 'raw.pcm');
    fs.writeFileSync(raw, Buffer.alloc(100));
    const r = await run(dir, real, raw);
    expect(r.error).toBeUndefined();
    expect(h.said).toHaveLength(20);
    expect(h.keyterms[0]).toEqual(['Owyn']);
    expect(r.out).toContain('flux [Owyn]');
    expect(r.out).toContain('FIX Hey Owen');
    expect(r.out).toMatch(/flux \[Owyn\]\s+0\/22\s+22\/22/);
    expect(r.out).toMatch(/nova-3 \[Owyn\]\s+22\/22\s+22\/22/);
    h.said.length = 0;
    await run(dir);
    expect(h.said).toEqual([]);
  }, 20000);

  it('adds ElevenLabs clips when a key is set and counts engine errors as misses', async () => {
    const dir = path.join(tmp, 'a');
    vi.stubEnv('ELEVENLABS_API_KEY', 'test-key');
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => (fetched.push(String(url)), new Response(new Uint8Array(64))));
    h.flux = 'ERR';
    h.nova = new Error('boom');
    const r = await run(dir);
    expect(fetched).toHaveLength(5);
    expect(r.out).toContain('MISS ERR down');
    expect(r.out).toContain('MISS ERR boom');
    expect(r.out).toMatch(/nova-3 \[Owyn\]\s+0\/25/);
  }, 20000);

  it('uses the default keyterm variants and fails loudly on an ElevenLabs error', async () => {
    vi.stubEnv('VARIANTS', undefined);
    vi.stubEnv('ELEVENLABS_API_KEY', 'test-key');
    vi.stubGlobal('fetch', async () => new Response('', { status: 401 }));
    expect((await run(path.join(tmp, 'b'))).error?.message).toBe('elevenlabs 401');
  });
});
