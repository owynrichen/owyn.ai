import { describe, expect, it } from 'vitest';
import { DEFAULT_PRESENCE, Presence, type PresenceTrack } from '../attract/presence';
import { GreetingPicker, Handoff, dayPart } from '../attract/greetings';
import { AttractController, attractConfigFrom, type AttractDeps } from '../attract';
import type { GreetingClip } from '../../shared/fillers';
import type { ConvState } from '../state';

const face = (id: number, w = 0.15, cx = 0.5, yaw?: number): PresenceTrack => ({ id, w, cx, yaw });
const idle = { conversing: false, greeting: false };

/** Runs `p` at 10 Hz from t0 to t1 with tracks(t); returns every greeting with its time. */
function run(p: Presence, t0: number, t1: number, tracks: (t: number) => PresenceTrack[], ctx = idle) {
  const out: Array<{ t: number; ids: number[]; group: number; target: number }> = [];
  for (let t = t0; t <= t1 + 1e-9; t += 0.1) {
    const g = p.update(t, tracks(t), ctx);
    if (g) out.push({ t, ...g });
  }
  return out;
}

describe('presence', () => {
  it('greets someone who stays in the band for the dwell time', () => {
    const p = new Presence();
    const g = run(p, 0, 3, () => [face(1)]);
    expect(g).toHaveLength(1);
    expect(g[0]!.t).toBeGreaterThanOrEqual(DEFAULT_PRESENCE.dwellS - 1e-6);
    expect(g[0]!.t).toBeLessThan(DEFAULT_PRESENCE.dwellS + 0.2);
    expect(p.lastGreet?.target).toBe(1);
    // without a hand-off running (the controller's), the next frame is the cooldown
    expect(p.state).toBe('cooldown');
  });

  it('greets sooner when a face grows (walking up)', () => {
    const p = new Presence();
    const g = run(p, 0, 3, (t) => [face(1, 0.08 + t * 0.06)]);
    expect(g[0]!.t).toBeLessThan(DEFAULT_PRESENCE.dwellS);
  });

  it('ignores a passer-by moving sideways, too far, or turned away', () => {
    const passing = new Presence();
    expect(run(passing, 0, 3, (t) => [face(1, 0.15, 0.1 + t * 0.4)])).toHaveLength(0);
    const far = new Presence();
    expect(run(far, 0, 3, () => [face(1, 0.04)])).toHaveLength(0);
    const away = new Presence();
    expect(run(away, 0, 3, () => [face(1, 0.15, 0.5, 0.7)])).toHaveLength(0);
    const brief = new Presence();
    expect(run(brief, 0, 3, (t) => (t < 0.8 ? [face(1)] : []))).toHaveLength(0);
  });

  it('greets a group once, counting everyone who has been there a moment', () => {
    const p = new Presence();
    const g = run(p, 0, 5, () => [face(1, 0.2, 0.3), face(2, 0.15, 0.7)]);
    expect(g).toHaveLength(1);
    expect(g[0]!.group).toBe(2);
    expect(g[0]!.target).toBe(1); // the closer one
  });

  it('does not re-greet within the cooldowns, and greets again after them', () => {
    const p = new Presence({ ...DEFAULT_PRESENCE, globalCooldownS: 60, trackCooldownS: 120, leaveS: 4 });
    expect(run(p, 0, 3, () => [face(1)])).toHaveLength(1);
    // same person stays: never again (per-track)
    expect(run(p, 3.1, 100, () => [face(1)])).toHaveLength(0);
    // they leave; someone new arrives inside the global cooldown -> no greeting, and they count as greeted
    const q = new Presence({ ...DEFAULT_PRESENCE, globalCooldownS: 60 });
    run(q, 0, 3, () => [face(1)]);
    run(q, 3.1, 10, () => []);
    expect(q.state).toBe('idle');
    expect(run(q, 10.1, 30, () => [face(2)])).toHaveLength(0);
    expect(q.state).toBe('cooldown');
    // later, after the cooldown, a fresh arrival is greeted
    run(q, 30.1, 70, () => []);
    expect(run(q, 70.1, 73, () => [face(3)])).toHaveLength(1);
  });

  it('goes back to idle after nobody is seen for leaveS', () => {
    const p = new Presence();
    run(p, 0, 3, () => [face(1)]);
    run(p, 3.1, 3.1 + DEFAULT_PRESENCE.leaveS - 0.5, () => []);
    expect(p.state).not.toBe('idle');
    run(p, 6.7, 8, () => []);
    expect(p.state).toBe('idle');
  });

  it('never greets during a conversation, nor the people who were in it', () => {
    const p = new Presence({ ...DEFAULT_PRESENCE, globalCooldownS: 0 });
    expect(run(p, 0, 5, () => [face(1)], { conversing: true, greeting: false })).toHaveLength(0);
    expect(p.state).toBe('engaged');
    expect(run(p, 5.1, 10, () => [face(1)])).toHaveLength(0);
  });
});

const clip = (id: string, audience: GreetingClip['audience'], time?: GreetingClip['time']): GreetingClip => ({ id, text: id, audience, time, file: `${id}.mp3`, bytes: 1, duration: 1, visemes: [], hash: '' });
const CLIPS = [clip('hi', 'single'), clip('chat', 'single'), clip('come', 'any'), clip('two', 'pair'), clip('all', 'group'), clip('morning', 'any', 'morning'), clip('nudge', 'nudge')];

describe('greeting selection', () => {
  it('suits the audience and the time of day', () => {
    const p = new GreetingPicker(CLIPS);
    for (let i = 0; i < 20; i++) expect(['hi', 'chat', 'come']).toContain(p.pick('greet', 1, 15)!.id);
    expect(p.pick('greet', 2, 15)!.id).toBe('two');
    expect(p.pick('greet', 4, 15)!.id).toBe('all');
    expect(p.pick('nudge', 1, 15)!.id).toBe('nudge');
    const ids = new Set(Array.from({ length: 30 }, () => p.pick('greet', 1, 9)!.id));
    expect(ids.has('morning')).toBe(true);
    expect(dayPart(9)).toBe('morning');
    expect(dayPart(20)).toBe('evening');
  });

  it('does not repeat recent greetings', () => {
    let i = 0;
    const seq = [0, 0, 0, 0, 0, 0];
    const p = new GreetingPicker(CLIPS, () => seq[i++ % seq.length]!);
    const got = [p.pick('greet', 1, 15)!.id, p.pick('greet', 1, 15)!.id, p.pick('greet', 1, 15)!.id];
    expect(new Set(got).size).toBe(3);
    // the pool (3) is exhausted: still never the same one twice in a row
    expect(p.pick('greet', 1, 15)!.id).not.toBe(got[2]);
  });
});

describe('hand-off timing', () => {
  it('listens after the greeting, nudges once, then gives up', () => {
    const h = new Handoff({ waitS: 10, nudge: true });
    h.start(0, 1.5);
    expect(h.tick(1)).toBeNull();
    expect(h.tick(1.5)).toBe('listen');
    expect(h.tick(11)).toBeNull();
    expect(h.tick(11.5)).toBe('nudge');
    h.nudgeStarted(11.5, 2);
    expect(h.tick(13.4)).toBeNull();
    expect(h.tick(13.5)).toBeNull(); // nudge done -> last wait
    expect(h.phase).toBe('last-wait');
    expect(h.tick(23.4)).toBeNull();
    expect(h.tick(23.5)).toBe('idle');
    expect(h.active).toBe(false);
  });

  it('stops as soon as the visitor speaks', () => {
    const h = new Handoff();
    h.start(0, 1);
    h.tick(1);
    h.engaged();
    expect(h.tick(50)).toBeNull();
  });
});

describe('attract controller', () => {
  function rig(query = 'attract=1&camera=1') {
    const log: string[] = [];
    let tracks: Array<{ id: number; box: { x: number; y: number; w: number; h: number; score: number } }> = [];
    let state: ConvState = 'idle';
    const deps: AttractDeps = {
      cameraOn: () => true,
      tracks: () => tracks,
      prefer: (id) => log.push(`prefer ${id}`),
      play: (c) => (log.push(`play ${c.id}`), 1.5),
      greetFace: (k) => log.push(`face ${k}`),
      setWaiting: (on) => log.push(`waiting ${on}`),
      state: () => state,
      busy: () => false,
      openMic: () => log.push('mic'),
    };
    const a = new AttractController(attractConfigFrom(new URLSearchParams(query)), deps);
    a.setClips(CLIPS);
    return { a, log, setTracks: (t: typeof tracks) => (tracks = t), setState: (s: ConvState) => (state = s) };
  }
  const person = { id: 7, box: { x: 0.4, y: 0.3, w: 0.18, h: 0.22, score: 0.9 } };

  it('kiosk: greets, opens the mic, nudges once, then idles', () => {
    const { a, log, setTracks } = rig();
    a.tick(0, 15);
    expect(log).toContain('waiting true');
    setTracks([person]);
    for (let t = 0.1; t < 30; t += 0.1) a.tick(t, 15);
    expect(log.filter((l) => l.startsWith('play'))).toHaveLength(2);
    expect(log.find((l) => l.startsWith('play'))).toMatch(/play (hi|chat|come)/);
    expect(log.at(-1)).not.toBe('mic');
    expect(log).toContain('mic');
    expect(log).toContain('face nudge');
    expect(a.handoff.active).toBe(false);
  });

  it('web (no ?camera=1): never opens the mic; speech ends the hand-off', () => {
    const { a, log, setTracks, setState } = rig('attract=1');
    setTracks([person]);
    for (let t = 0; t < 4; t += 0.1) a.tick(t, 15);
    expect(log).not.toContain('mic');
    setState('hearing');
    a.tick(4.1, 15);
    expect(a.handoff.active).toBe(false);
    expect(a.presence.state).toBe('engaged');
  });
});

describe('attract face', () => {
  it('greets with a smile, a brow flash and a nod; waiting looks around the room', async () => {
    const { FaceLife } = await import('../life');
    const gaze = { lastSaccade: 0, offsetYaw: 0, offsetPitch: 0 } as unknown as import('../gaze').Gaze;
    const life = new FaceLife(() => 0.3);
    life.setState('idle');
    for (let i = 0; i < 60; i++) life.update(1 / 60, gaze);
    life.greet('greet');
    let smile = 0;
    let brow = 0;
    let nod = 0;
    for (let i = 0; i < 120; i++) {
      const f = life.update(1 / 60, gaze);
      smile = Math.max(smile, f.morphs.mouthSmileLeft ?? 0);
      brow = Math.max(brow, f.morphs.browOuterUpLeft ?? 0);
      nod = Math.min(nod, f.headPitch);
    }
    expect(smile).toBeGreaterThan(0.4);
    expect(brow).toBeGreaterThan(0.3);
    expect(nod).toBeLessThan(-0.04);
    life.setWaiting(true);
    let maxYaw = 0;
    for (let i = 0; i < 60 * 20; i++) {
      life.update(1 / 60, gaze);
      maxYaw = Math.max(maxYaw, Math.abs(gaze.offsetYaw));
    }
    expect(maxYaw).toBeGreaterThan(8 * (Math.PI / 180));
  });
});
