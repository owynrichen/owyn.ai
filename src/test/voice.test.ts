import { describe, expect, it } from 'vitest';
import { EnergyVad, rms } from '../vad';
import { VoiceInput } from '../voice';
import { next, type ConvState } from '../state';
import { matchCommand, normalizePhrase } from '../../shared/commands';
import { Gaze, anglesTo, eyeLookMorphs } from '../gaze';

const frame = (amp: number) => Int16Array.from({ length: 320 }, (_, i) => Math.round(Math.sin(i / 3) * amp * 32767));
const QUIET = 0.002;
const LOUD = 0.2;

describe('EnergyVad', () => {
  it('ignores noise and short clicks, starts on sustained speech, ends after the hangover', () => {
    const vad = new EnergyVad({ hangoverMs: 700, extendMs: 0 });
    for (let i = 0; i < 50; i++) expect(vad.push(rms(frame(QUIET)))).toBe(null);
    expect(vad.push(rms(frame(LOUD)))).toBe(null); // one 20 ms click
    expect(vad.push(rms(frame(QUIET)))).toBe(null);
    const evs = [];
    for (let i = 0; i < 10; i++) evs.push(vad.push(rms(frame(LOUD))));
    expect(evs.filter(Boolean)).toEqual(['start']);
    const end = [];
    for (let i = 0; i < 40; i++) end.push(vad.push(rms(frame(QUIET))));
    expect(end.indexOf('end')).toBe(34); // 700 ms / 20 ms - 1
  });

  it('waits longer when the utterance looks unfinished (short, or no trailing off)', () => {
    const endAt = (speech: number[]) => {
      const vad = new EnergyVad({ hangoverMs: 500, extendMs: 200, minPhraseMs: 600, tailRatio: 0.8 });
      for (let i = 0; i < 50; i++) vad.push(rms(frame(QUIET)));
      for (const a of speech) vad.push(rms(frame(a)));
      for (let i = 0; i < 60; i++) if (vad.push(rms(frame(QUIET))) === 'end') return { i, ms: vad.lastHangoverMs };
      return null;
    };
    const trailing = [...Array(40).fill(LOUD), ...Array(10).fill(0.06)];
    expect(endAt(trailing)).toEqual({ i: 24, ms: 500 }); // trails off: plain hangover
    expect(endAt(Array(50).fill(LOUD))?.ms).toBe(700); // stops at full loudness: extended
    expect(endAt(Array(15).fill(LOUD))?.ms).toBe(700); // 300 ms "so...": extended
  });

  it('adapts to a loud room and is stricter while Owyn talks', () => {
    const vad = new EnergyVad();
    for (let i = 0; i < 200; i++) vad.push(rms(frame(0.01)));
    const relaxed = vad.threshold();
    vad.strict = true;
    expect(vad.threshold()).toBeGreaterThan(relaxed * 2);
  });
});

function harness(mode: 'ptt' | 'handsfree') {
  const log: string[] = [];
  let bytes = 0;
  const v = new VoiceInput({
    sendAudio: (b) => ((bytes += b.byteLength), true),
    sendEnd: () => void log.push('end'),
    sendCancel: () => log.push('cancel'),
    onSpeechStart: () => log.push('start'),
    onSpeechEnd: (sent) => log.push(sent ? 'sent' : 'dropped'),
    maxSeconds: 2,
  });
  v.setMode(mode);
  return { v, log, bytes: () => bytes };
}

describe('VoiceInput', () => {
  it('ends the utterance on the server endpoint (streaming STT), even when short', () => {
    const sent: string[] = [];
    const v = new VoiceInput({ sendAudio: () => true, sendEnd: () => void sent.push('end'), sendCancel: () => sent.push('cancel'), onSpeechStart() {}, onSpeechEnd: (ok) => sent.push(`speechEnd ${ok}`) });
    v.setMode('ptt');
    v.pttDown();
    v.frame(frame(LOUD));
    v.endpoint();
    v.endpoint(); // not capturing any more: ignored
    v.frame(frame(LOUD));
    expect(sent).toEqual(['end', 'speechEnd true']);
  });

  it('hands-free: sends preroll + speech, then audio.end', () => {
    const { v, log, bytes } = harness('handsfree');
    for (let i = 0; i < 30; i++) v.frame(frame(QUIET));
    for (let i = 0; i < 40; i++) v.frame(frame(LOUD));
    for (let i = 0; i < 40; i++) v.frame(frame(QUIET));
    expect(log).toEqual(['start', 'end', 'sent']);
    expect(bytes()).toBeGreaterThan(40 * 640); // includes preroll and trailing silence
  });

  it('hands-free: caps the utterance length', () => {
    const { v, log } = harness('handsfree');
    for (let i = 0; i < 30; i++) v.frame(frame(QUIET));
    for (let i = 0; i < 200; i++) v.frame(frame(LOUD));
    expect(log.slice(0, 3)).toEqual(['start', 'end', 'sent']);
  });

  it('push-to-talk: a tap is cancelled, a hold is sent', () => {
    const { v, log } = harness('ptt');
    v.pttDown();
    for (let i = 0; i < 3; i++) v.frame(frame(LOUD));
    v.pttUp();
    v.pttDown();
    for (let i = 0; i < 40; i++) v.frame(frame(QUIET));
    v.pttUp();
    expect(log).toEqual(['start', 'cancel', 'dropped', 'start', 'end', 'sent']);
  });

  it('off: sends nothing', () => {
    const { v, log, bytes } = harness('handsfree');
    v.setMode('off');
    for (let i = 0; i < 60; i++) v.frame(frame(LOUD));
    expect(log).toEqual([]);
    expect(bytes()).toBe(0);
  });
});

describe('conversation state', () => {
  const run = (events: Parameters<typeof next>[1][]) => events.reduce<ConvState>((s, e) => next(s, e), 'intro');
  it('goes through a voice turn', () => {
    expect(run([{ type: 'speechStart' }])).toBe('intro'); // nothing before the tap
    expect(run([{ type: 'start' }, { type: 'speechStart' }])).toBe('hearing');
    expect(run([{ type: 'start' }, { type: 'speechStart' }, { type: 'speechEnd', sent: true }])).toBe('thinking');
    expect(run([{ type: 'start' }, { type: 'speechStart' }, { type: 'speechEnd', sent: false }])).toBe('idle');
    const speaking = run([{ type: 'start' }, { type: 'textSent' }, { type: 'audioStart' }, { type: 'turnEnd' }]);
    expect(speaking).toBe('speaking'); // turn.end arrives before playback finishes
    expect(next(speaking, { type: 'playbackDone' })).toBe('idle');
  });
  it('barge-in and commands', () => {
    expect(next('speaking', { type: 'speechStart' })).toBe('hearing');
    expect(next('thinking', { type: 'turnEnd' })).toBe('idle'); // voice command or empty transcript
    expect(next('speaking', { type: 'interrupt' })).toBe('idle');
  });
});

describe('voice commands', () => {
  it('matches configured phrases with filler and mishearings of "Owyn"', () => {
    expect(normalizePhrase('Owyn, show the controls!')).toBe('show the controls');
    expect(matchCommand('Show controls.')).toBe('reveal');
    expect(matchCommand('Owyn, show the controls.')).toBe('reveal');
    expect(matchCommand('How in, show the controls')).toBe('reveal');
    expect(matchCommand('hide the controls please')).toBe('hide');
    expect(matchCommand('Can you tell me how to show the controls on a mixing desk?')).toBe(null);
    expect(matchCommand('')).toBe(null);
    expect(matchCommand('open sesame', { reveal: ['open sesame'], hide: [] })).toBe('reveal');
  });
});

describe('gaze', () => {
  it('maps directions to ARKit eye keys', () => {
    const m = eyeLookMorphs(0.3, -0.2);
    expect(m.eyeLookOutLeft).toBeGreaterThan(0);
    expect(m.eyeLookInRight).toBeGreaterThan(0);
    expect(m.eyeLookInLeft).toBe(0);
    expect(m.eyeLookDownLeft).toBeGreaterThan(0);
    expect(anglesTo({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 1 }).yaw).toBeCloseTo(Math.PI / 4);
  });
  it('turns the head part of the way and the eyes the rest', () => {
    const g = new Gaze();
    g.lookAt({ x: 0.3, y: 0, z: 1 });
    let p = g.update(0.016, { x: 0, y: 0, z: 0 });
    for (let i = 0; i < 300; i++) p = g.update(0.016, { x: 0, y: 0, z: 0 });
    const yaw = Math.atan2(0.3, 1);
    expect(p.headYaw).toBeCloseTo(yaw * 0.4, 2);
    expect(p.headYaw + p.eyeYaw).toBeCloseTo(yaw, 1);
  });
});

describe('VoiceInput provisional pause', () => {
  it('reports a pause ~pauseMs after the last speech frame, a resume when speech returns, and the true end of speech', () => {
    let now = 0;
    const log: string[] = [];
    let pauseAt = -1;
    const v = new VoiceInput({
      sendAudio: () => true,
      sendEnd: () => void log.push('end'),
      sendCancel: () => log.push('cancel'),
      onSpeechStart: () => log.push('start'),
      onSpeechEnd: (sent) => log.push(sent ? 'sent' : 'dropped'),
      onSpeechPause: (at) => {
        pauseAt = at;
        log.push(`pause@${now}`);
      },
      onSpeechResume: () => log.push(`resume@${now}`),
      now: () => now,
      vad: { hangoverMs: 500, extendMs: 0 },
    });
    v.setMode('handsfree');
    const feed = (amp: number, n: number) => {
      for (let i = 0; i < n; i++) {
        now += 20;
        v.frame(frame(amp));
      }
    };
    feed(QUIET, 50);
    feed(LOUD, 40); // speech until t = 1800
    feed(QUIET, 10); // a 200 ms mid-sentence pause
    feed(LOUD, 20); // speech until t = 2400
    feed(QUIET, 30);
    expect(log).toEqual(['start', 'pause@1960', 'resume@2020', 'pause@2560', 'end', 'sent']);
    expect(pauseAt).toBe(2400);
    expect(v.lastSpeechEndAt).toBe(2400);
  });
});

describe('ConvState provisional thinking', () => {
  it('goes hearing -> thinking on a pause, back on a resume, and stays thinking when the utterance is sent', () => {
    let s: ConvState = next('hearing', { type: 'speechPause' });
    expect(s).toBe('thinking');
    expect(next(s, { type: 'speechResume' })).toBe('hearing');
    expect(next(s, { type: 'speechEnd', sent: true })).toBe('thinking');
    expect(next(s, { type: 'speechEnd', sent: false })).toBe('idle');
    s = next('speaking', { type: 'speechPause' });
    expect(s).toBe('speaking');
  });
});
