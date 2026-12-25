import { describe, expect, it } from 'vitest';
import { CascadeEngine } from '../src/engines/cascade.ts';
import type { LLM, SpeechChunk, TTS } from '../src/engines/types.ts';
import type { ServerMessage } from '../../shared/protocol.ts';

const llm: LLM = {
  model: 'fake',
  async *streamChat() {
    for (const w of ['Hello there, nice to meet you. ', 'I am Owyn.']) yield w;
  },
};
const spoken: string[] = [];
const tts: TTS = {
  sampleRate: 24000,
  model: 'fake-tts',
  async *speak(text: string): AsyncIterable<SpeechChunk> {
    spoken.push(text);
    yield { audio: Buffer.alloc(4) };
  },
};

function run(commit?: Promise<boolean>, ctl = new AbortController()) {
  const sent: ServerMessage[] = [];
  let audio = 0;
  const done = new CascadeEngine(llm, tts, { maxReplyChars: 600 }).runTextTurn(
    'hi',
    { persona: 'p', history: [], signal: ctl.signal, commit },
    { send: (m) => sent.push(m), sendAudio: () => audio++ },
  );
  return { sent, audio: () => audio, done };
}

describe('CascadeEngine speculative turns', () => {
  it('holds text and TTS until committed, then releases them', async () => {
    spoken.length = 0;
    let commit!: (ok: boolean) => void;
    const t = run(new Promise((r) => (commit = r)));
    await new Promise((r) => setTimeout(r, 20));
    expect(t.sent).toEqual([]);
    expect(spoken).toEqual([]);
    commit(true);
    const { reply } = await t.done;
    expect(reply).toBe('Hello there, nice to meet you. I am Owyn.');
    expect(t.sent.some((m) => m.type === 'audio.start')).toBe(true);
    expect(spoken.length).toBeGreaterThan(0);
  });

  it('releases nothing when the speculation is dropped', async () => {
    spoken.length = 0;
    const ctl = new AbortController();
    let commit!: (ok: boolean) => void;
    const t = run(new Promise((r) => (commit = r)), ctl);
    await new Promise((r) => setTimeout(r, 10));
    ctl.abort();
    commit(false);
    await t.done.catch(() => {});
    expect(t.sent.filter((m) => m.type !== 'reply.text.done')).toEqual([]);
    expect(t.audio()).toBe(0);
    expect(spoken).toEqual([]);
  });
});

describe('CascadeEngine with a TTS stream (TTS_TRANSPORT=ws)', () => {
  it('pushes each cleared sentence into one stream and forwards its audio and visemes', async () => {
    const pushed: string[] = [];
    let opened = 0;
    const streamTts: TTS = {
      ...tts,
      openStream() {
        opened++;
        const out: SpeechChunk[] = [];
        let ended = false;
        let wake: (() => void) | null = null;
        return {
          push(t: string) {
            pushed.push(t);
            out.push({ audio: Buffer.alloc(4800), visemes: [{ t: (pushed.length - 1) * 0.1, viseme: 'viseme_aa', weight: 1 }] });
            wake?.();
          },
          end() {
            ended = true;
            wake?.();
          },
          async *[Symbol.asyncIterator]() {
            for (;;) {
              const c = out.shift();
              if (c) yield c;
              else if (ended) return;
              else await new Promise<void>((r) => (wake = r));
            }
          },
        };
      },
    };
    const sent: ServerMessage[] = [];
    let audio = 0;
    await new CascadeEngine(llm, streamTts, { maxReplyChars: 600, ttsTransport: 'ws' }).runTextTurn(
      'hi',
      { persona: 'p', history: [], signal: new AbortController().signal, moderate: async () => ({ ok: true }) },
      { send: (m) => sent.push(m), sendAudio: () => audio++ },
    );
    expect(opened).toBe(1);
    expect(pushed.join(' ')).toBe('Hello there, nice to meet you. I am Owyn.');
    expect(audio).toBe(pushed.length);
    const vis = sent.flatMap((m) => (m.type === 'visemes' ? m.items : []));
    expect(vis.at(-1)?.viseme).toBe('viseme_sil');
    expect(sent.filter((m) => m.type === 'audio.start')).toHaveLength(1);
  });
});

describe('CascadeEngine voice settings', () => {
  it('asks once per turn and passes them to every speech request', async () => {
    const got: unknown[] = [];
    let asks = 0;
    const speaker: TTS = {
      sampleRate: 24000,
      model: 'fake-tts',
      async *speak(_text, _signal, _previous, settings): AsyncIterable<SpeechChunk> {
        got.push(settings);
        yield { audio: Buffer.alloc(4) };
      },
    };
    await new CascadeEngine(llm, speaker, { maxReplyChars: 600 }).runTextTurn(
      'hi',
      { persona: 'p', history: [], signal: new AbortController().signal, voiceSettings: async () => (asks++, { stability: 0.6 }) },
      { send: () => {}, sendAudio: () => {} },
    );
    expect(asks).toBe(1);
    expect(got.length).toBeGreaterThan(0);
    for (const s of got) expect(s).toEqual({ stability: 0.6 });
  });
});
