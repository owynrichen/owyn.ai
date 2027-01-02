// What the face does in the scripted conversations, counted per state: brow raises, nods, smiles and time smiling.
// No rendering. Usage: npx tsx tools/expressions/counts.ts [--src <another checkout>/src]
//   --src: count another version of the client (the one before a change)
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SCENARIOS, trackOf, type Scenario } from './scenarios.ts';

const FPS = 30;
const DEG = Math.PI / 180;
/** thinking (s) between the visitor's last word and the reply */
const THINK = 1.2;
const IDLE = 5;

export type State = 'hearing' | 'thinking' | 'speaking' | 'idle';
export type Counts = { seconds: number; raises: number; nods: number; smiles: number; smiling: number };

/** rising edges of `v` above `on`, ready again below `off` */
function edges(on: number, off: number) {
  let up = false;
  return (v: number) => {
    const rose = !up && v > on;
    if (v > on) up = true;
    else if (v < off) up = false;
    return rose ? 1 : 0;
  };
}

export async function count(src: string, scenarios: Scenario[] = SCENARIOS, rounds = 4, rand: () => number = seeded(7)) {
  const load = (m: string) => import(pathToFileURL(resolve(src, m)).href);
  const [{ ExpressionDirector }, { FaceLife }, { Gaze }, { prosodyAt }] = await Promise.all([load('expressions.ts'), load('life.ts'), load('gaze.ts'), load('prosody.ts')]);
  // versions before the register have none of this
  const register = await load('register.ts').catch(() => null);
  const director = new ExpressionDirector(undefined, rand);
  director.setAutomatic(true);
  const life = new FaceLife(rand);
  const gaze = new Gaze();
  const out = Object.fromEntries((['hearing', 'thinking', 'speaking', 'idle'] as State[]).map((s) => [s, { seconds: 0, raises: 0, nods: 0, smiles: 0, smiling: 0 }])) as Record<State, Counts>;
  const raised = edges(0.3, 0.15), nodded = edges(2 * DEG, 0.8 * DEG), smiled = edges(0.25, 0.12);
  // the head's slow drift and breathing are not nods: measured against the last second's level
  let level = 0;

  const frame = (state: State, t = -1, track: unknown[] = []) => {
    const dt = 1 / FPS;
    life.setState(state);
    if (director.tone) life.tone = director.tone;
    const beat = t >= 0 ? prosodyAt(track, t) : undefined;
    const lf = life.update(dt, gaze, beat);
    const ex = director.update(dt, state, life.phase);
    const m: Record<string, number> = { ...lf.morphs };
    for (const [k, v] of Object.entries(ex.morphs as Record<string, number>)) m[k] = (m[k] ?? 0) + v;
    if (register) {
      register.restrain(m, director.tone);
      for (const [k, v] of Object.entries(register.softFace(director.tone) as Record<string, number>)) m[k] = Math.max(m[k] ?? 0, v);
    }
    const pitch = lf.headPitch + ex.pitch;
    level += (pitch - level) * (1 - Math.exp(-dt / 0.6));
    const smile = ((m.mouthSmileLeft ?? 0) + (m.mouthSmileRight ?? 0) + (m.mouthSmirkLeft ?? 0) + (m.mouthSmirkRight ?? 0)) / 2;
    const c = out[state];
    c.seconds += dt;
    c.raises += raised(((m.browOuterUpLeft ?? 0) + (m.browInnerUp ?? 0)) / 2);
    c.nods += nodded(level - pitch);
    c.smiles += smiled(smile);
    if (smile > 0.15) c.smiling += dt;
  };
  const run = (state: State, seconds: number) => {
    for (let i = 0; i < Math.round(seconds * FPS); i++) frame(state);
  };

  run('idle', IDLE);
  for (let round = 0; round < rounds; round++) {
    for (const s of scenarios) {
      let at = 0;
      for (const [start, length, text] of s.bursts) {
        if (start > at) run(at ? 'thinking' : 'idle', start - at);
        run('hearing', length);
        director.visitorSaid(text);
        at = start + length;
      }
      director.visitorMood(s.mood);
      run('thinking', THINK);
      const { track, seconds } = trackOf(s.reply);
      director.replyDelta(s.reply);
      if (s.joke) director.joke?.();
      for (let i = 0; i < Math.round(seconds * FPS); i++) frame('speaking', i / FPS, track);
      run('idle', IDLE);
    }
  }
  return out;
}

/** a repeatable Math.random */
export function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

export function table(c: Record<State, Counts>): string {
  const per = (n: number, s: number) => (s ? ((n * 60) / s).toFixed(1) : '0');
  const rows = Object.entries(c).map(([k, v]) => `| ${k} | ${v.seconds.toFixed(0)} | ${per(v.raises, v.seconds)} | ${per(v.nods, v.seconds)} | ${per(v.smiles, v.seconds)} | ${Math.round((100 * v.smiling) / Math.max(1, v.seconds))} % |`);
  return ['| state | s | brow raises/min | nods/min | smiles/min | time smiling |', '| --- | --- | --- | --- | --- | --- |', ...rows].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const i = process.argv.indexOf('--src');
  console.log(table(await count(i > 0 ? process.argv[i + 1]! : 'src')));
}
