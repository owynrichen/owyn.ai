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
