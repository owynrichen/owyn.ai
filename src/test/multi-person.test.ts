// Multi-person attention (owyn-5v7.2): the active-speaker estimate on synthetic mouth-openness tracks with a VAD
// timeline, the attention policy in group conversation, and the server's presence hint.
import { describe, expect, it } from 'vitest';
import { SpeakerEstimator, mouthOpenness } from '../camera/speaker';
import { AttentionPolicy, FaceTracker, type Detection, type Attention } from '../camera/attention';
import { presenceNote } from '../../server/src/persona';

const seeded = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r());

type Turn = { who: number; from: number; to: number };

/**
 * A synthetic conversation: `turns` (who talks when), mouth samples at `fps` per face. The talker's mouth opens and
 * closes at a syllable rate (3-6 Hz, jittered), with short closures between words; listeners hold a near-closed mouth
 * with landmark noise, sometimes a smile/nod (a slow step) and, if `distract`, a silent laugh or chewing (fast
 * movement while nobody speaks). The VAD lags speech onset by 150 ms and holds a 300 ms hangover.
 */
function simulate(turns: Turn[], faces: number, o: { fps?: number; noise?: number; distract?: boolean; seed?: number } = {}) {
  const r = seeded(o.seed ?? 3);
  const fps = o.fps ?? 8;
  const noise = o.noise ?? 0.003;
  const end = Math.max(...turns.map((t) => t.to)) + 1;
  const est = new SpeakerEstimator();
  const talking = (t: number) => turns.find((x) => t >= x.from && t < x.to)?.who ?? null;
  const vad = (t: number) => turns.some((x) => t >= x.from + 0.15 && t < x.to + 0.3);
  const phase = Array.from({ length: faces }, () => r() * 6);
  const rate = Array.from({ length: faces }, () => 3 + r() * 3);
  const base = Array.from({ length: faces }, () => 0.005 + r() * 0.01);
  const out: Array<{ t: number; truth: number | null; est: number | null; source: string; vad: boolean }> = [];
  let distractUntil = -1;
  let distractWho = 0;
  for (let i = 0; i * (1 / fps) < end; i++) {
    const t = i / fps + r() * 0.02;
    const who = talking(t);
    if (o.distract && who === null && distractUntil < t && r() < 0.15) {
      distractUntil = t + 0.8;
      distractWho = Math.floor(r() * faces);
    }
    for (let f = 0; f < faces; f++) {
      let open = base[f]! + noise * gauss(r);
      if (who === f) open += 0.035 * Math.max(0, Math.sin(2 * Math.PI * rate[f]! * t + phase[f]!)) + 0.01 * r();
      else if (o.distract && f === distractWho && t < distractUntil) open += 0.025 * Math.max(0, Math.sin(2 * Math.PI * 4 * t));
      else if (Math.floor(t / 3 + f) % 4 === 0) open += 0.012; // a smile or a nod: a slow step, not movement
      est.mouth(t, f + 1, Math.max(0, open));
    }
    const e = est.update(t, Array.from({ length: faces }, (_, f) => ({ id: f + 1, w: 0.2 - f * 0.03 })), vad(t));
    out.push({ t, truth: who === null ? null : who + 1, est: e.id, source: e.source, vad: vad(t) });
  }
  return { out, turns };
}

/** Accuracy over speech frames from 0.6 s into each turn, and the median delay to the first correct frame. */
function score({ out, turns }: ReturnType<typeof simulate>) {
  const settled = out.filter((x) => x.truth !== null && turns.some((tr) => x.t >= tr.from + 0.6 && x.t < tr.to));
  const acc = settled.filter((x) => x.est === x.truth).length / settled.length;
  const delays = turns.slice(1).map((tr) => {
    const hit = out.find((x) => x.t >= tr.from && x.est === tr.who + 1);
    return hit ? hit.t - tr.from : Infinity;
  });
  delays.sort((a, b) => a - b);
  return { acc, median: delays[Math.floor(delays.length / 2)]!, worst: delays.at(-1)! };
}

const turnTaking = (faces: number, n: number, seed = 5) => {
  const r = seeded(seed);
  const turns: Turn[] = [];
  let t = 1;
  let who = 0;
  for (let i = 0; i < n; i++) {
    const len = 1.5 + r() * 3;
    turns.push({ who, from: t, to: t + len });
    t += len + 0.3 + r() * 0.7;
    who = (who + 1 + Math.floor(r() * (faces - 1))) % faces;
  }
  return turns;
};

describe('active speaker estimate', () => {
  it('two people taking turns: >= 90% of settled speech frames right, switches within ~0.8 s', () => {
    const s = score(simulate(turnTaking(2, 30), 2));
    console.info(`speaker 2 faces: accuracy ${(s.acc * 100).toFixed(1)}%, median switch ${s.median.toFixed(2)} s, worst ${s.worst.toFixed(2)} s`);
    expect(s.acc).toBeGreaterThanOrEqual(0.9);
    expect(s.median).toBeLessThan(0.8);
  });

  it('three people, with silent laughs/chewing between turns and noisier landmarks', () => {
    const s = score(simulate(turnTaking(3, 40, 9), 3, { distract: true, noise: 0.004, seed: 11 }));
    console.info(`speaker 3 faces + distractors: accuracy ${(s.acc * 100).toFixed(1)}%, median switch ${s.median.toFixed(2)} s, worst ${s.worst.toFixed(2)} s`);
    expect(s.acc).toBeGreaterThanOrEqual(0.85);
    expect(s.median).toBeLessThan(1);
  });

  it('a low sample rate (4/s) still works, a bit slower', () => {
    const s = score(simulate(turnTaking(2, 30, 13), 2, { fps: 4, seed: 17 }));
    console.info(`speaker 2 faces @4/s: accuracy ${(s.acc * 100).toFixed(1)}%, median switch ${s.median.toFixed(2)} s`);
    expect(s.acc).toBeGreaterThanOrEqual(0.8);
  });

  it('the closest face when there is no mouth data; the only face when alone', () => {
    const e = new SpeakerEstimator();
    expect(e.update(0, [{ id: 1, w: 0.1 }, { id: 2, w: 0.3 }], true)).toMatchObject({ id: 2, source: 'size' });
    expect(e.update(0.1, [{ id: 1, w: 0.1 }], true)).toMatchObject({ id: 1 });
    expect(e.update(0.2, [], true)).toMatchObject({ id: null, source: 'none' });
  });

  it('a mouth moving in silence does not become the speaker', () => {
    const e = new SpeakerEstimator();
    for (let i = 0; i < 40; i++) {
      const t = i / 8;
      e.mouth(t, 1, 0.01 + (i % 2) * 0.03); // chewing
      e.mouth(t, 2, 0.01);
      e.update(t, [{ id: 1, w: 0.1 }, { id: 2, w: 0.3 }], false);
    }
    expect(e.evidence.get(1)!).toBeLessThan(0);
    expect(e.current.id).toBe(2); // the size fallback, not the chewer
  });

  it('mouth openness from landmarks: inner-lip gap over face height', () => {
    const pts = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5 }));
    pts[10] = { x: 0.5, y: 0.2 };
    pts[152] = { x: 0.5, y: 0.6 };
    pts[13] = { x: 0.5, y: 0.48 };
    pts[14] = { x: 0.5, y: 0.52 };
    expect(mouthOpenness(pts)).toBeCloseTo(0.1, 5);
    expect(mouthOpenness([])).toBe(0);
  });
});

const det = (cx: number, cy: number, w: number, yaw?: number): Detection => ({
  box: { x: cx - w / 2, y: cy - w / 2, w, h: w, score: 0.9, ...(yaw === undefined ? {} : { yaw }) },
  pos: { x: cx, y: cy, z: 1 / w },
});

type Frame = { t: number; dets: Detection[]; state?: 'idle' | 'hearing' | 'thinking' | 'speaking'; speaker?: number | null };

function run(frames: Frame[], rand = seeded(), o?: Partial<AttentionPolicy['o']>) {
  const tr = new FaceTracker();
  const p = new AttentionPolicy(rand);
  if (o) Object.assign(p.o, o);
  return frames.map((f) => ({ t: f.t, ...p.pick(f.t, tr.update(f.t, f.dets), { state: f.state ?? 'idle', speaker: f.speaker === undefined ? undefined : { id: f.speaker, source: 'mouth' } }) }));
}
const steps = (from: number, to: number, dets: Detection[], state?: Frame['state'], speaker?: number | null): Frame[] =>
  Array.from({ length: Math.round((to - from) * 30) }, (_, i) => ({ t: from + i / 30, dets, state, speaker }));

describe('group attention policy', () => {
  const A = det(0.3, 0.5, 0.25);
  const B = det(0.7, 0.5, 0.2);
  const C = det(0.5, 0.45, 0.15);

  it('turn-taking: looks at the active speaker and follows a change at once (eyes jump, head follows in gaze.ts)', () => {
    const out = run([...steps(0, 1, [A, B]), ...steps(1, 4, [A, B], 'hearing', 1), ...steps(4, 7, [A, B], 'hearing', 2), ...steps(7, 9, [A, B], 'hearing', 1)]);
    const at = (t: number) => out.find((o) => o.t >= t)!;
    expect(at(1.1)).toMatchObject({ id: 1, reason: 'speaker' });
    expect(at(4.0)).toMatchObject({ id: 2, reason: 'speaker' }); // the estimate already carries the ~250 ms hysteresis
    expect(at(7.0)).toMatchObject({ id: 1, reason: 'speaker' });
    expect(out.filter((o) => o.t >= 1 && o.reason !== 'speaker')).toHaveLength(0); // no glances while listening
  });

  it('answers whoever asked first, then shares the answer: phrase-long holds, favouring the asker, some quiet glances', () => {
    const frames = [...steps(0, 1, [A, B, C]), ...steps(1, 3, [A, B, C], 'hearing', 2), ...steps(3, 4, [A, B, C], 'thinking'), ...steps(4, 184, [A, B, C], 'speaking')];
    const out = run(frames, seeded(21));
    const think = out.filter((o) => o.t >= 3 && o.t < 4);
    expect(think.every((o) => o.id === 2)).toBe(true);
    const talk = out.filter((o) => o.t >= 4);
    expect(talk[0]).toMatchObject({ id: 2, reason: 'asker' });
    // holds (non-glance) last about a phrase: >= 0.7 * 2.8 s
    const holds: Array<{ id: number; s: number }> = [];
    let start = 0;
    for (let i = 1; i <= talk.length; i++) {
      if (i === talk.length || talk[i]!.id !== talk[i - 1]!.id) {
        if (talk[i - 1]!.reason !== 'glance' && i < talk.length && start > 0) holds.push({ id: talk[i - 1]!.id!, s: talk[i - 1]!.t - talk[start]!.t });
        start = i;
      }
    }
    for (const h of holds) expect(h.s).toBeGreaterThanOrEqual(0.7 * 2.8 * 0.6 - 0.05);
    const time = (id: number) => talk.filter((o) => o.id === id).length;
    expect(time(2)).toBeGreaterThan(time(1));
    expect(time(2)).toBeGreaterThan(time(3));
    expect(time(1)).toBeGreaterThan(0);
    expect(time(3)).toBeGreaterThan(0);
    expect(talk.some((o) => o.reason === 'glance')).toBe(true);
    expect(talk.some((o) => o.reason === 'share')).toBe(true);
  });

  it('looks briefly at a newcomer, even while talking, then back', () => {
    const out = run([...steps(0, 2, [A, B], 'speaking'), ...steps(2, 4, [A, B, C], 'speaking')], seeded(2), { phraseS: 10 });
    const first = out.find((o) => o.id === 3)!;
    expect(first.reason).toBe('newcomer');
    expect(first.t).toBeGreaterThanOrEqual(2.3);
    const back = out.find((o) => o.t > first.t && o.id !== 3)!;
    expect(back.t - first.t).toBeLessThanOrEqual(1.25);
  });

  it('never looks at someone turned away; nobody facing = no target', () => {
    const away = det(0.3, 0.5, 0.3, 0.9);
    const out = run([...steps(0, 3, [away, B], 'speaking'), ...steps(3, 4, [away], 'idle')]);
    expect(out.filter((o) => o.t < 3).every((o) => o.id === 2)).toBe(true);
    expect(out.at(-1)).toMatchObject({ target: null, reason: 'none' });
    // the speaker turning away mid-answer: attention moves to someone facing
    const out2 = run([...steps(0, 1, [A, B], 'hearing', 1), ...steps(1, 2, [A, B], 'speaking'), ...steps(2, 3, [det(0.3, 0.5, 0.25, -0.8), B], 'speaking')]);
    expect(out2.filter((o) => o.t >= 2).every((o: Attention) => o.id === 2)).toBe(true);
  });
});

describe('presence hint', () => {
  it('adds nothing for one person or unknown, a compact group line for 2+, and a newcomer note', () => {
    expect(presenceNote(0, false)).toBe('');
    expect(presenceNote(1, true)).toBe('');
    const two = presenceNote(2, false);
    expect(two).toContain('two people');
    expect(two).toContain('you two');
    expect(two).not.toContain('joined');
    expect(two.length).toBeLessThan(260);
    expect(presenceNote(3, true)).toContain('3 people are in front of you; someone just joined');
  });
});
