// The VAD state machine with synthetic probability and energy sequences (neural mode), and VoiceInput with an
// asynchronous scorer: frames wait for their window's probability, a stalled scorer falls back, a failed one hands
// over to the energy VAD.
import { describe, expect, it } from 'vitest';
import { EnergyVad, type VadEvent } from '../vad';
import { VoiceInput, type SpeechScorer } from '../voice';

const QUIET = 0.002;
const LOUD = 0.1;
const settle = (vad: EnergyVad) => {
  for (let i = 0; i < 50; i++) vad.push(QUIET, 0.01);
};
/** Pushes n frames of (rms, prob); returns the index of each event. */
const feed = (vad: EnergyVad, n: number, rms: number, prob: number) => {
  const evs: [number, VadEvent][] = [];
  for (let i = 0; i < n; i++) {
    const e = vad.push(rms, prob);
    if (e) evs.push([i, e]);
  }
  return evs;
};

describe('neural VAD state machine', () => {
  it('starts after neuralStartMs of confident speech and ends after the hangover', () => {
    const vad = new EnergyVad({ neuralStartMs: 80, hangoverMs: 400, extendMs: 0 });
    settle(vad);
    expect(feed(vad, 3, LOUD, 0.9)).toEqual([]);
    expect(feed(vad, 1, LOUD, 0.9)).toEqual([[0, 'start']]); // 4 x 20 ms
    expect(feed(vad, 30, LOUD, 0.9)).toEqual([]);
    expect(feed(vad, 25, QUIET, 0.05)).toEqual([[19, 'end']]);
    expect(vad.lastHangoverMs).toBe(400);
  });

  it('ignores loud non-speech (music, clatter) and quiet speech-like noise below the energy gate', () => {
    const vad = new EnergyVad();
    settle(vad);
    expect(feed(vad, 100, 0.3, 0.1)).toEqual([]); // loud but the model says no
    expect(feed(vad, 100, 0.0005, 0.95)).toEqual([]); // model says speech, but it's below the noise gate
  });

  it('keeps going through dips with hysteresis (negProb), but not through real silence', () => {
    const vad = new EnergyVad({ prob: 0.5, negProb: 0.35, hangoverMs: 200, extendMs: 0 });
    settle(vad);
    expect(feed(vad, 10, LOUD, 0.9).map((e) => e[1])).toEqual(['start']);
    expect(feed(vad, 50, LOUD, 0.4)).toEqual([]); // 0.4 would not start, but it keeps an utterance alive
    expect(feed(vad, 20, LOUD, 0.2)).toEqual([[9, 'end']]);
  });

  it('extends the wait when the utterance looks unfinished', () => {
    const vad = new EnergyVad({ hangoverMs: 400, extendMs: 300, minPhraseMs: 600 });
    settle(vad);
    feed(vad, 15, LOUD, 0.9); // a 300 ms "so..."
    expect(feed(vad, 40, QUIET, 0.05)).toEqual([[34, 'end']]);
    expect(vad.lastHangoverMs).toBe(700);
  });

  it('barge-in (Owyn talking) needs a confident probability, above the strict energy bar, for bargeMs', () => {
    const vad = new EnergyVad({ bargeProb: 0.85, bargeMs: 200 });
    settle(vad);
    vad.strict = true;
    // his own voice leaking back: speech to the model, but quiet
    expect(feed(vad, 100, 0.01, 0.97)).toEqual([]);
    // a visitor, loud but the model is unsure
    expect(feed(vad, 10, LOUD, 0.7)).toEqual([]);
    // a visitor, confidently: 200 ms
    expect(feed(vad, 10, LOUD, 0.95)).toEqual([[9, 'start']]);
  });

  it('counts barge-in speech leakily: one dip inside a word does not restart the count', () => {
    const vad = new EnergyVad({ bargeProb: 0.85, bargeMs: 200 });
    settle(vad);
    vad.strict = true;
    expect(feed(vad, 6, LOUD, 0.95)).toEqual([]); // 120 ms
    expect(feed(vad, 1, LOUD, 0.6)).toEqual([]); // dip: -40 ms
    expect(feed(vad, 6, LOUD, 0.95)).toEqual([[5, 'start']]); // 80 + 120 = 200 ms
  });

  it('falls back to the energy rules when no probability comes with the frame', () => {
    const vad = new EnergyVad({ startMs: 120 });
    for (let i = 0; i < 50; i++) vad.push(QUIET);
    const evs: VadEvent[] = [];
    for (let i = 0; i < 6; i++) evs.push(vad.push(LOUD));
    expect(evs.indexOf('start')).toBe(5);
    expect(vad.lastProb).toBe(-1);
  });
});

/** A scorer that answers when the test says so (like the worker), in 512-sample windows. */
class FakeScorer implements SpeechScorer {
  ready = true;
  failed = false;
  onScore: ((p: number, end: number) => void) | null = null;
  fed = 0;
  scored = 0;
  feed(pcm: Int16Array) {
    this.fed += pcm.length;
  }
  reset() {
    this.fed = this.scored = 0;
  }
  /** answers every complete window so far with probability p */
  answer(p: number) {
    while (this.scored + 512 <= this.fed) {
      this.scored += 512;
      this.onScore?.(p, this.scored);
    }
  }
}

const frame = (amp: number) => Int16Array.from({ length: 320 }, (_, i) => Math.round(Math.sin(i / 3) * amp * 32767));

function input() {
  const log: string[] = [];
  let frames = 0;
  const v = new VoiceInput({
    sendAudio: () => (frames++, true),
    sendEnd: () => void log.push('end'),
    sendCancel: () => log.push('cancel'),
    onSpeechStart: () => log.push('start'),
    onSpeechEnd: (sent) => log.push(sent ? 'sent' : 'dropped'),
    vad: { neuralStartMs: 80, hangoverMs: 300, extendMs: 0 },
  });
  v.setMode('handsfree');
  const s = new FakeScorer();
  v.setScorer(s);
  return { v, s, log, frames: () => frames };
}

describe('VoiceInput with a neural scorer', () => {
  it('holds frames until their window is scored, then decides them in order (preroll intact)', () => {
    const { v, s, log, frames } = input();
    for (let i = 0; i < 30; i++) v.frame(frame(0.002)), s.answer(0.02);
    for (let i = 0; i < 6; i++) v.frame(frame(0.3));
    expect(log).toEqual([]); // not scored yet
    s.answer(0.95);
    expect(log).toEqual(['start']);
    expect(v.vadKind).toBe('silero');
    expect(frames()).toBeGreaterThanOrEqual(15); // the 300 ms preroll went out with the start
    for (let i = 0; i < 30; i++) v.frame(frame(0.3)), s.answer(0.95);
    for (let i = 0; i < 25; i++) v.frame(frame(0.002)), s.answer(0.02);
    expect(log).toEqual(['start', 'end', 'sent']);
  });

  it('decides on the last probability when the scorer falls behind (no frame waits more than 8 frames)', () => {
    const { v, s, log } = input();
    s.answer(0.95);
    for (let i = 0; i < 20; i++) v.frame(frame(0.3));
    expect(v.stale).toBe(12);
    expect(log).toEqual([]); // the last probability seen was "silence"
    s.answer(0.95);
    expect(log).toEqual(['start']);
  });

  it('switches to the energy VAD when the scorer fails', () => {
    const { v, s, log } = input();
    for (let i = 0; i < 30; i++) v.frame(frame(0.002)), s.answer(0.02);
    s.failed = true;
    expect(v.vadKind).toBe('energy');
    for (let i = 0; i < 10; i++) v.frame(frame(0.3));
    expect(log).toEqual(['start']);
  });

  it('push-to-talk ignores the scorer', () => {
    const { v, s, log } = input();
    v.setMode('ptt');
    v.pttDown();
    for (let i = 0; i < 20; i++) v.frame(frame(0.3));
    v.pttUp();
    expect(s.fed).toBe(0);
    expect(log).toEqual(['start', 'end', 'sent']);
  });
});
