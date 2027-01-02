import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cueFor, EXPRESSIONS_LIBRARY, ExpressionDirector, ExpressionPlayer, findExpression } from '../expressions';
import { MouthDriver } from '../mouth';
import { Settings } from '../settings/store';

const measured = JSON.parse(readFileSync('tools/lipsync/owyn-expressions.json', 'utf8')).expressions as Array<{ weights: Record<string, number>; onsetMs?: number }>;

/** steps a player or director `secs` at 60 fps, returning every frame */
function run<T>(secs: number, step: (dt: number) => T): T[] {
  return Array.from({ length: Math.round(secs * 60) }, () => step(1 / 60));
}

describe('expression library', () => {
  it("keeps Owyn's measured weights", () => {
    for (const e of EXPRESSIONS_LIBRARY.filter((x) => x.source === 'measured')) {
      const own = Object.fromEntries(Object.entries(e.weights).filter(([k]) => !e.added?.includes(k)).map(([k, v]) => [k, e.measured?.[k] ?? v]));
      expect(measured.some((m) => JSON.stringify(m.weights) === JSON.stringify(own) && m.onsetMs === e.onsetMs), e.id).toBe(true);
    }
    expect(EXPRESSIONS_LIBRARY.filter((e) => e.source === 'provisional').map((e) => e.id)).toEqual(['surprised', 'concerned', 'wry', 'thinking']);
    expect(findExpression('smile')?.id).toBe('warm');
  });

  it('rises, holds, releases and ends', () => {
    const p = new ExpressionPlayer();
    p.play('warm');
    const f = run(3, (dt) => p.update(dt).morphs.mouthSmileLeft ?? 0);
    const e = findExpression('warm')!;
    expect(Math.max(...f)).toBeCloseTo(e.weights.mouthSmileLeft! * e.level, 2);
    expect(f.at(-1)).toBe(0);
    expect(p.current).toBe(null);
    expect(Math.max(...f.slice(1).map((v, i) => Math.abs(v - f[i]!)))).toBeLessThan(0.08);
  });

  it('replaces one with another without a jump', () => {
    const p = new ExpressionPlayer();
    p.play('grin');
    const a = run(0.6, (dt) => p.update(dt).morphs.mouthSmileLeft ?? 0);
    p.play('considering');
    const b = run(1, (dt) => p.update(dt).morphs.mouthSmileLeft ?? 0);
    expect(Math.abs(b[0]! - a.at(-1)!)).toBeLessThan(0.08);
    expect(b.at(-1)).toBe(0);
  });

  it('keeps the head still and is slower with reduced motion', () => {
    const p = new ExpressionPlayer();
    p.reducedMotion = true;
    p.play('agree');
    const f = run(1, (dt) => p.update(dt));
    expect(f.every((x) => !x.yaw && !x.pitch && !x.roll)).toBe(true);
    expect(f[8]!.morphs.mouthSmileLeft).toBeLessThan(0.15);
  });
});

describe('expression mouth under speech', () => {
  const smile = findExpression('grin')!.weights;
  const talking = (w: Record<string, number>) => {
    const d = new MouthDriver();
    d.setTarget(w, 0);
    for (let i = 0; i < 30; i++) d.step(1 / 60);
    const all: Record<string, number> = {};
    d.combine(all, smile);
    return all;
  };
  it('gives the mouth up for p/b/m, f/v and ch/sh, keeping brows and eyes', () => {
    const shapes: Array<Record<string, number>> = [{ lipClosed: 1 }, { lipTuck: 1, jawOpen: 0.1 }, { lipFlare: 1 }, { viseme_PP: 1 }];
    for (const w of shapes) {
      const all = talking(w);
      for (const k of ['mouthSmileLeft', 'mouthUpperUpLeft', 'mouthLowerDownRight', 'mouthPressRight']) expect(all[k] ?? 0, k).toBeCloseTo(0, 3);
      expect(all.browInnerUp).toBeCloseTo(smile.browInnerUp!, 3);
      expect(all.eyeSquintLeft).toBeCloseTo(smile.eyeSquintLeft!, 3);
    }
  });
  it('keeps most of the smile on an open vowel, not the lip lifts', () => {
    const all = talking({ jawOpen: 0.4, lipSpread: 0.3 });
    expect(all.mouthSmileLeft).toBeGreaterThan(smile.mouthSmileLeft! * 0.5);
    expect(all.mouthUpperUpLeft ?? 0).toBeLessThan(0.05);
  });

  it('takes over the lips he presses in a pause, whatever part of the face it moves', () => {
    const d = new MouthDriver();
    d.setTarget({ mouthPressLeft: 0.4, mouthShrugLower: 0.8 }, 18, true);
    for (let i = 0; i < 60; i++) d.step(1 / 60);
    const paused: Record<string, number> = {};
    d.combine(paused);
    expect(paused.mouthShrugLower).toBeGreaterThan(0.7);
    const raised: Record<string, number> = {};
    d.combine(raised, { browInnerUp: 0.6 });
    expect(raised.mouthShrugLower).toBeLessThan(0.01);
    // and he isn't talking: a smile shows in full
    const smile: Record<string, number> = {};
    d.combine(smile, { mouthUpperUpLeft: 0.6 });
    expect(smile.mouthUpperUpLeft).toBeCloseTo(0.6);
  });
});

describe('expression director', () => {
  const director = (automatic = true) => {
    const d = new ExpressionDirector(new ExpressionPlayer(), () => 0.3);
    d.setAutomatic(automatic);
    return d;
  };
  const shown = (d: ExpressionDirector, secs: number, state: 'speaking' | 'thinking' | 'idle' | 'hearing', phase: string | null = null) => {
    const seen: string[] = [];
    run(secs, (dt) => {
      d.update(dt, state, phase);
      const c = d.player.current;
      if (c && seen.at(-1) !== c) seen.push(c);
    });
    return seen;
  };

  it('finds cues in words, not in ordinary sentences', () => {
    expect(cueFor('Thanks for asking!')?.id).toBe('warm');
    expect(cueFor('Hmm, it depends.')?.id).toBe('considering');
    expect(cueFor('I run an engineering group.')).toBeUndefined();
  });

  it('cues rarely: at most twice a reply, well apart', () => {
    const d = director();
    d.replyDelta('Thanks for asking! Thanks again. '.repeat(2) + 'I work on software, and a lot of it is about teams and how they talk. '.repeat(3) + 'Wow. Hmm. Not really. Ha ha.');
    const seen = shown(d, 30, 'speaking');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.length).toBeLessThanOrEqual(2);
  });

  it("doesn't smile at bad news", () => {
    const d = director();
    d.visitorSaid('My dog died last week.');
    d.replyDelta('Thanks for telling me. ');
    expect(shown(d, 5, 'speaking')).toEqual([]);
    expect(shown(d, 5, 'thinking', 'considering')).toEqual([]);
    expect(d.tone).toMatchObject({ smile: 0, soft: 1 });
  });

  it("follows the server's mood: no smiles at hostility or distress, warm when upbeat", () => {
    for (const mood of ['hostile', 'distressed'] as const) {
      const d = director();
      d.visitorMood(mood);
      d.replyDelta('Thanks for telling me. ');
      expect(shown(d, 5, 'speaking')).toEqual([]);
    }
    const happy = director();
    happy.visitorMood('upbeat');
    expect(shown(happy, 2, 'speaking')).toEqual(['warm']);
    const off = director(false);
    off.visitorMood('upbeat');
    expect(shown(off, 2, 'speaking')).toEqual([]);
  });

  it('loops a forced one, and off means none', () => {
    const d = director();
    d.force('grin');
    expect(shown(d, 8, 'idle')).toEqual(['grin']);
    d.force('off');
    d.replyDelta('Thanks! ');
    run(1, (dt) => d.update(dt, 'idle'));
    expect(shown(d, 60, 'speaking')).toEqual([]);
  });

  it('resolves the automatic setting from defaults, URL and live changes', () => {
    const defaults = new Settings({ storage: null });
    expect(defaults.bool('expressions')).toBe(true);
    const enabled = new Settings({ search: '?expressions=1', storage: null });
    expect(enabled.bool('expressions')).toBe(true);
    const disabled = new Settings({ search: '?expressions=0', storage: null });
    expect(disabled.bool('expressions')).toBe(false);
    const d = director(false);
    enabled.on('expressions', (v) => d.setAutomatic(v === true));
    d.setAutomatic(enabled.bool('expressions') === true);
    d.replyDelta('Thanks!');
    expect(shown(d, 1, 'speaking')).toEqual(['warm']);
    enabled.set('expressions', false);
    expect(shown(d, 1, 'speaking').at(-1)).toBe('warm'); // existing expression fades out
    expect(d.player.current).toBeNull();
  });

  it('gates every automatic trigger without replaying disabled cues', () => {
    for (const automatic of [false, true]) {
      const d = () => director(automatic);
      const thinking = d();
      expect(shown(thinking, 1, 'thinking', 'considering')).toEqual(automatic ? ['considering'] : []);
      const sad = d();
      sad.visitorSaid('My dog died.');
      expect(shown(sad, 1, 'thinking', 'considering')).toEqual([]);
      expect(sad.tone.soft).toBe(1); // the still face shows either way
      const listening = d();
      expect(shown(listening, 5, 'hearing')).toEqual(automatic ? ['listener'] : []);
      const reply = d();
      reply.replyDelta('Thanks!');
      expect(shown(reply, 1, 'speaking')).toEqual(automatic ? ['warm'] : []);
      const idle = d();
      expect(shown(idle, 40, 'idle')).toEqual(automatic ? ['polite'] : []);
    }
    const d = director(false);
    d.replyDelta('Thanks!');
    expect(shown(d, 1, 'speaking')).toEqual([]);
    d.setAutomatic(true);
    expect(shown(d, 1, 'speaking')).toEqual([]);
  });

  it('allows forced loops and buttons while automatic reactions are off', () => {
    const d = director(false);
    d.force('grin');
    expect(shown(d, 8, 'idle')).toEqual(['grin']);
    d.force(null);
    run(1, (dt) => d.update(dt, 'idle'));
    d.fire('warm');
    expect(shown(d, 1, 'idle')).toEqual(['warm']);
    d.setAutomatic(true);
    d.setAutomatic(false);
    expect(shown(d, 0.2, 'idle')).toEqual(['warm']);
  });
});
