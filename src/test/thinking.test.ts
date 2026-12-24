import { describe, expect, it } from 'vitest';
import { DEFAULT_FILLER_OPTIONS, FillerScheduler, fillerOptionsFrom } from '../fillers';
import { FaceLife, thinkPhase, HEARD, CONSIDER } from '../life';
import { Gaze } from '../gaze';
import type { FillerClip } from '../../shared/fillers';
import manifest from '../../public/fillers/manifest.json';

const clip = (id: string, kind: FillerClip['kind'], duration = 0.6): FillerClip => ({ id, text: id, kind, file: `${id}.mp3`, bytes: 1, duration, visemes: [], hash: '' });
const CLIPS = [{ ...clip('hmm', 'short'), early: true }, { ...clip('so', 'short'), early: true }, clip('right', 'short'), clip('mmhm', 'short'), clip('give', 'long', 1.8), clip('inhale', 'breath', 2)];
const seq = (...v: number[]) => {
  let i = 0;
  return () => v[i++ % v.length]!;
};

/** Runs a turn: ticks every 10 ms up to `until`, returns [ms, id] of each filler started. */
function run(s: FillerScheduler, until: number, transcriptAt = 300) {
  const out: Array<[number, string]> = [];
  s.begin(0, { voice: true, service: 'normal' });
  for (let t = 0; t <= until; t += 10) {
    if (t === transcriptAt) s.transcript('what do you do?');
    const c = s.tick(t);
    if (c) out.push([t, c.id]);
  }
  return out;
}

// the timings these tests were written for (the defaults are tuned from production latency)
const OPTS = { ...DEFAULT_FILLER_OPTIONS, shortAfterMs: 750, longAfterMs: 2500 };

describe('FillerScheduler', () => {
  it('waits for the threshold, then plays one short filler, then a long one only past the considering threshold', () => {
    const s = new FillerScheduler(CLIPS, OPTS, seq(0));
    const got = run(s, 5000);
    expect(got[0]).toEqual([750, 'hmm']);
    expect(got[1]![0]).toBe(2500);
    expect(['give', 'inhale']).toContain(got[1]![1]);
    expect(got).toHaveLength(2);
  });

  it('plays nothing when the real audio comes first, or before the transcript says there is something to answer', () => {
    const s = new FillerScheduler(CLIPS, OPTS);
    s.begin(0, { voice: true, service: 'normal' });
    s.transcript('hi');
    expect(s.tick(500)).toBe(null);
    s.cancel(); // audio.start
    expect(s.tick(800)).toBe(null);
    expect(s.tick(3000)).toBe(null);
    s.begin(0, { voice: true, service: 'normal' });
    expect(s.tick(1000)).toBe(null); // no transcript yet
    s.transcript('');
    expect(s.tick(1500)).toBe(null); // empty: nothing will be said
  });

  it('lets a real utterance get a noncommittal clip before the transcript, and stops if the transcript is empty', () => {
    const s = new FillerScheduler(CLIPS, OPTS, seq(0.99));
    s.begin(0, { voice: true, service: 'normal', speechSeconds: 0.3 });
    expect(s.tick(1000)).toBe(null); // too short to be sure it was speech
    s.begin(0, { voice: true, service: 'normal', speechSeconds: 2 });
    expect(s.tick(740)).toBe(null);
    expect(s.tick(750)?.id).toBe('so'); // only early clips, even with rand at the end of the list
    s.begin(0, { voice: true, service: 'normal', speechSeconds: 2 });
    s.transcript('');
    expect(s.tick(800)).toBe(null);
  });

  it('never fires for typed turns or a degraded service, and stops on a voice command', () => {
    const s = new FillerScheduler(CLIPS, OPTS);
    for (const [voice, service] of [[false, 'normal'], [true, 'text_only'], [true, 'closed']] as const) {
      s.begin(0, { voice, service });
      s.transcript('hello');
      expect(s.tick(3000)).toBe(null);
    }
    s.begin(0, { voice: true, service: 'normal' });
    s.transcript('show the menu');
    s.cancel(); // ui.command
    expect(s.tick(1000)).toBe(null);
  });

  it('starts a long filler directly when the transcript itself is late', () => {
    const s = new FillerScheduler(CLIPS, OPTS, seq(0));
    const got = run(s, 4000, 2600);
    expect(got[0]![0]).toBe(2600);
    expect(['give', 'inhale']).toContain(got[0]![1]);
    expect(got).toHaveLength(1);
  });

  it('does not repeat recent clips across turns, nor stack while one plays', () => {
    const s = new FillerScheduler(CLIPS, { ...OPTS, longAfterMs: 1000 }, seq(0));
    const firsts: string[] = [];
    for (let turn = 0; turn < 8; turn++) {
      const got = run(s, 1300);
      firsts.push(got[0]![1]);
      // the long one waits for the short one's end plus a gap (750 + 600 + 600 ms)
      expect(got.length).toBe(1);
    }
    for (let i = 1; i < firsts.length; i++) expect(firsts[i]).not.toBe(firsts[i - 1]);
    expect(new Set(firsts.slice(0, 3)).size).toBe(3);
  });

  it('reads its threshold from ?fillers=', () => {
    expect(fillerOptionsFrom('0')).toBe(null);
    expect(fillerOptionsFrom('600')?.shortAfterMs).toBe(600);
    expect(fillerOptionsFrom(null)?.shortAfterMs).toBe(DEFAULT_FILLER_OPTIONS.shortAfterMs);
  });

  it('plays a lookup clip only on a tool hint, never as an ordinary filler', () => {
    const lookup = clip('look', 'lookup', 1);
    const s = new FillerScheduler([...CLIPS, lookup], OPTS, seq(0));
    s.begin(0, { voice: true, service: 'normal' });
    s.transcript('what is the news?');
    const plain: string[] = [];
    for (let t = 0; t < 6000; t += 50) {
      const c = s.tick(t);
      if (c) plain.push(c.kind);
    }
    expect(plain).not.toContain('lookup');
    const s2 = new FillerScheduler([...CLIPS, lookup], OPTS, seq(0));
    s2.begin(0, { voice: true, service: 'normal' });
    s2.transcript('what is the news?');
    s2.lookupHint();
    expect(s2.tick(10)?.id).toBe('look');
  });

  it('ships a small manifest with both kinds and valid visemes', () => {
    const clips = manifest.clips as FillerClip[];
    expect(clips.filter((c) => c.kind === 'short').length).toBeGreaterThanOrEqual(6);
    expect(clips.filter((c) => c.kind !== 'short').length).toBeGreaterThanOrEqual(2);
    expect(clips.reduce((n, c) => n + c.bytes, 0)).toBeLessThan(500_000);
    for (const c of clips) for (const v of c.visemes) expect(v.viseme).toMatch(/^viseme_(sil|PP|FF|TH|DD|kk|CH|SS|nn|RR|aa|E|I|O|U)$/);
  });
});

const ARKIT = new Set(
  ('eyeBlinkLeft eyeLookDownLeft eyeLookInLeft eyeLookOutLeft eyeLookUpLeft eyeSquintLeft eyeWideLeft eyeBlinkRight eyeLookDownRight ' +
    'eyeLookInRight eyeLookOutRight eyeLookUpRight eyeSquintRight eyeWideRight jawForward jawLeft jawRight jawOpen mouthClose ' +
    'mouthFunnel mouthPucker mouthLeft mouthRight mouthSmileLeft mouthSmileRight mouthFrownLeft mouthFrownRight mouthDimpleLeft ' +
    'mouthDimpleRight mouthStretchLeft mouthStretchRight mouthRollLower mouthRollUpper mouthShrugLower mouthShrugUpper ' +
    'mouthPressLeft mouthPressRight mouthLowerDownLeft mouthLowerDownRight mouthUpperUpLeft mouthUpperUpRight browDownLeft ' +
    'browDownRight browInnerUp browOuterUpLeft browOuterUpRight cheekPuff cheekSquintLeft cheekSquintRight noseSneerLeft ' +
    'noseSneerRight tongueOut').split(' '),
);

/** Steps a FaceLife at 60 fps for `secs`, returning the last frame. */
function step(life: FaceLife, gaze: Gaze, secs: number) {
  let f = life.update(1 / 60, gaze);
  for (let i = 1; i < secs * 60; i++) f = life.update(1 / 60, gaze);
  return f;
}

describe('FaceLife thinking', () => {
  it('moves through heard -> thinking -> considering and only uses ARKit names', () => {
    expect([thinkPhase(0), thinkPhase(HEARD + 0.01), thinkPhase(CONSIDER + 0.01)]).toEqual(['heard', 'thinking', 'considering']);
    const life = new FaceLife(seq(0.3, 0.7, 0.1, 0.9, 0.5));
    const gaze = new Gaze();
    life.setState('idle');
    step(life, gaze, 1);
    life.setState('hearing');
    step(life, gaze, 1);
    life.setState('thinking');
    expect(life.phase).toBe('heard');
    const keys = new Set<string>();
    let f = step(life, gaze, 1.2);
    Object.keys(f.morphs).forEach((k) => keys.add(k));
    expect(life.phase).toBe('thinking');
    // looking away: up and to one side
    expect(gaze.offsetPitch).toBeGreaterThan(0);
    expect(Math.abs(gaze.offsetYaw)).toBeGreaterThan(0.02);
    expect(f.morphs.eyeSquintLeft).toBeGreaterThan(0.05);
    f = step(life, gaze, 3);
    Object.keys(f.morphs).forEach((k) => keys.add(k));
    expect(life.phase).toBe('considering');
    expect(f.morphs.mouthRollLower).toBeGreaterThan(0.1);
    for (const k of keys) expect(ARKIT.has(k), k).toBe(true);
  });

  it('acknowledges within a few frames of the end of speech', () => {
    for (const r of [0.1, 0.5, 0.9]) {
      const life = new FaceLife(() => r);
      const gaze = new Gaze();
      life.setState('hearing');
      const before = step(life, gaze, 1);
      life.setState('thinking');
      const f = step(life, gaze, 0.15);
      const moved =
        Math.abs(f.headPitch - before.headPitch) > 0.4 * (Math.PI / 180) ||
        (f.morphs.browInnerUp ?? 0) - (before.morphs.browInnerUp ?? 0) > 0.1 ||
        (f.morphs.jawOpen ?? 0) > 0.02;
      expect(moved, `rand ${r}`).toBe(true);
    }
  });

  it('varies the acknowledgement between turns and returns eye contact when speaking starts', () => {
    const life = new FaceLife(seq(0.2, 0.8, 0.4, 0.6));
    const gaze = new Gaze();
    const styles: string[] = [];
    for (let i = 0; i < 4; i++) {
      life.setState('thinking');
      styles.push((life as unknown as { style: { ack: string } }).style.ack);
      step(life, gaze, 1.5);
      expect(Math.abs(gaze.offsetYaw) + Math.abs(gaze.offsetPitch)).toBeGreaterThan(0.02);
      life.setState('speaking');
      step(life, gaze, 1 / 60);
      expect(gaze.offsetYaw).toBe(0);
      expect(gaze.offsetPitch).toBe(0);
      life.setState('idle');
    }
    for (let i = 1; i < styles.length; i++) expect(styles[i]).not.toBe(styles[i - 1]);
  });
});

describe('FillerScheduler: phase-2 timing (from the true end of speech)', () => {
  it('starts a short acknowledgement from shortHintMs once the server says the reply is slow, else from shortAfterMs', () => {
    const o = DEFAULT_FILLER_OPTIONS;
    expect(o.shortHintMs).toBeLessThanOrEqual(900);
    expect(o.longAfterMs).toBeLessThanOrEqual(2600);
    const first = (hintAt: number | null) => {
      const s = new FillerScheduler(CLIPS, o, seq(0));
      s.begin(0, { voice: true, service: 'normal', speechSeconds: 2 });
      for (let t = 0; t <= 5000; t += 10) {
        if (t === 450) s.transcript('what do you do?');
        if (t === hintAt) s.slowHint();
        const c = s.tick(t);
        if (c) return [t, c.kind] as const;
      }
      return null;
    };
    expect(first(900)).toEqual([900, 'short']); // hint after the threshold: plays as it arrives
    expect(first(500)).toEqual([o.shortHintMs, 'short']);
    expect(first(null)).toEqual([o.shortAfterMs, 'short']);
  });

  it('a new turn forgets the previous turn\'s hint', () => {
    const s = new FillerScheduler(CLIPS, DEFAULT_FILLER_OPTIONS, seq(0));
    s.begin(0, { voice: true, service: 'normal' });
    s.slowHint();
    s.begin(10_000, { voice: true, service: 'normal' });
    s.transcript('hi');
    expect(s.tick(10_000 + DEFAULT_FILLER_OPTIONS.shortHintMs + 10)).toBe(null);
  });
});

describe('FaceLife: provisional "heard" reaction', () => {
  it('nods clearly within ~250 ms and looks up and away within ~350 ms', () => {
    for (const r of [0.1, 0.5, 0.9]) {
      const life = new FaceLife(() => r);
      const gaze = new Gaze();
      life.setState('hearing');
      const before = step(life, gaze, 1);
      life.setState('thinking');
      const f = step(life, gaze, 0.22);
      expect(before.headPitch - f.headPitch, `nod, rand ${r}`).toBeGreaterThan(3 * (Math.PI / 180));
      step(life, gaze, 0.13);
      expect(gaze.offsetPitch, `look up, rand ${r}`).toBeGreaterThan(4 * (Math.PI / 180));
      expect(Math.abs(gaze.offsetYaw), `look aside, rand ${r}`).toBeGreaterThan(5 * (Math.PI / 180));
    }
  });

  it('eases back to listening without a jump when the visitor goes on', () => {
    const life = new FaceLife(seq(0.3, 0.7));
    const gaze = new Gaze();
    life.setState('hearing');
    let prev = step(life, gaze, 1);
    life.setState('thinking');
    prev = step(life, gaze, 0.2); // mid-nod
    life.setState('hearing');
    let worstPitch = 0;
    let worstMorph = 0;
    for (let i = 0; i < 30; i++) {
      const f = life.update(1 / 60, gaze);
      worstPitch = Math.max(worstPitch, Math.abs(f.headPitch - prev.headPitch));
      for (const k of new Set([...Object.keys(f.morphs), ...Object.keys(prev.morphs)])) if (!k.startsWith('eyeBlink')) worstMorph = Math.max(worstMorph, Math.abs((f.morphs[k] ?? 0) - (prev.morphs[k] ?? 0)));
      prev = f;
    }
    expect(worstPitch).toBeLessThan(0.6 * (Math.PI / 180)); // per frame
    expect(worstMorph).toBeLessThan(0.1);
    expect(gaze.offsetYaw).toBeLessThan(2 * (Math.PI / 180)); // eye contact
  });
});
