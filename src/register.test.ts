import { describe, expect, it } from 'vitest';
import { ExpressionDirector, type DirectorState } from './expressions';
import { faceRig, smileOf } from './facerig';
import { FaceLife } from './life';
import { Gaze } from './gaze';
import { MouthDriver } from './mouth';
import { reactionTo, Reactions, turnEnd } from './reactions';
import { Register, restrain, softFace } from './register';
import type { Mood } from '../shared/protocol';

const level = (words: string, mood?: Mood, reply = '') => {
  const r = new Register();
  r.visitorSaid(words);
  if (mood) r.mood(mood);
  r.reply(reply);
  return r.level;
};

describe('register', () => {
  it('reads the turn from words, mood and reply', () => {
    expect(level('What do you do?')).toBe('neutral');
    expect(level('haha that was a good joke')).toBe('light');
    expect(level('hi', 'upbeat')).toBe('light');
    expect(level('what about the layoffs', 'curious')).toBe('serious');
    expect(level('you are broken', 'hostile')).toBe('serious');
    expect(level('my dad passed away', 'upbeat')).toBe('grave');
    expect(level('hi', 'distressed')).toBe('grave');
    expect(level('it is bad', undefined, 'Please call or text 988.')).toBe('grave');
    expect(level('do it', undefined, "I can't help with that.")).toBe('grave');
  });

  it('only gets more restrained in a turn, and the turn after a grave one is not light', () => {
    const r = new Register();
    r.mood('sad');
    r.visitorSaid('haha');
    r.mood('upbeat');
    expect(r.level).toBe('grave');
    r.newTurn();
    r.newTurn(); // a barge-in ends the same turn twice
    r.mood('upbeat');
    expect(r.level).toBe('neutral');
    r.newTurn();
    r.mood('upbeat');
    expect(r.level).toBe('light');
    r.mood('sad');
    r.reset();
    r.mood('upbeat');
    expect(r.level).toBe('light');
  });

  it('eases, and lets go only after a while', () => {
    const r = new Register();
    r.mood('sad');
    r.update(0.1);
    expect(r.tone.smile).toBeCloseTo(0.75);
    expect(r.update(1).smile).toBe(0);
    expect(r.update(29, true).soft).toBe(1);
    r.update(2, true);
    expect(r.level).toBe('neutral');
    r.update(1);
    expect(r.tone.smile).toBe(1);
  });

  it('lets no layer smile after sad news', () => {
    for (const words of ['my dad passed away', 'I am so lonely']) {
      const director = new ExpressionDirector(undefined, () => 0.1);
      director.setAutomatic(true);
      const life = new FaceLife(() => 0.1);
      const mouth = new MouthDriver();
      const gaze = new Gaze();
      let worst = 0;
      let t = 0;
      const run = (state: DirectorState, seconds: number) => {
        life.setState(state);
        for (let i = 0; i < seconds * 30; i++, t += 1 / 30) {
          life.tone = director.tone;
          const lf = life.update(1 / 30, gaze);
          const ex = director.update(1 / 30, state, life.phase);
          const all = restrain({ ...lf.morphs }, director.tone);
          const face = restrain({ ...ex.morphs, mouthSmirkLeft: 0.3 }, director.tone);
          for (const [k, v] of Object.entries(softFace(director.tone))) face[k] = Math.max(face[k] ?? 0, v);
          const smile = smileOf(all, face);
          mouth.combine(all, face);
          faceRig(all, smile, true);
          if (director.tone.smile === 0) for (const [k, v] of Object.entries(all)) if (/Smile|Smirk|cheekSquint/.test(k)) worst = Math.max(worst, v);
        }
      };
      run('hearing', 2);
      director.visitorSaid(words);
      run('hearing', 1);
      expect(director.tone.soft).toBe(1);
      run('thinking', 3);
      director.replyDelta('Thanks for telling me. Hi, I love that you did. ');
      run('speaking', 5);
      run('idle', 20);
      expect(worst).toBe(0);
    }
  });
});

describe('smirk through speech', () => {
  it('keeps a smirk while he talks', () => {
    const mouth = new MouthDriver();
    mouth.setTarget({ viseme_aa: 1, jawOpen: 0.4 }, 0);
    mouth.step(0.5);
    const all: Record<string, number> = {};
    mouth.combine(all, { mouthSmirkRight: 0.6, lipBite: 0.5 });
    expect(all.mouthSmirkRight).toBeGreaterThan(0.25);
    expect(all.lipBite ?? 0).toBeLessThan(0.05);
  });
});

describe('listening and turn end', () => {
  const director = () => {
    const d = new ExpressionDirector(undefined, () => 0.9);
    d.setAutomatic(true);
    return d;
  };
  const run = (d: ExpressionDirector, state: DirectorState, seconds: number) => {
    const peak: Record<string, number> = { pitch: 0 };
    for (let i = 0; i < seconds * 30; i++) {
      const f = d.update(1 / 30, state);
      for (const [k, v] of Object.entries(f.morphs)) peak[k] = Math.max(peak[k] ?? 0, v);
      peak.pitch = Math.max(peak.pitch!, -f.pitch);
    }
    return peak;
  };

  it('answers the words once an utterance', () => {
    for (const [words, key] of [['guess what', 'browInnerUp'], ['what do you do', 'browDownLeft'], ['that is hilarious', 'mouthSmileLeft']] as const) {
      expect(reactionTo(words)!.morphs![key]).toBeGreaterThan(0);
      const d = director();
      run(d, 'hearing', 0.5);
      d.visitorSaid(words);
      expect(run(d, 'hearing', 1)[key]).toBeGreaterThan(0.1);
      run(d, 'hearing', 3);
      d.visitorSaid(words);
      expect(run(d, 'hearing', 1)[key] ?? 0).toBeLessThan(0.1);
    }
    expect(reactionTo('I work at a bank')).toBeNull();
    const d = director();
    run(d, 'hearing', 0.5);
    d.visitorSaid('what about the war');
    expect(run(d, 'hearing', 1).browDownLeft).toBeCloseTo(0.08);
  });

  it('ends a turn with a nod or a smile, by register, and not after a barge-in', () => {
    const after = (words: string, cut = false, reply = 'And you?') => {
      const d = director();
      d.visitorSaid(words);
      d.replyDelta(reply);
      run(d, 'speaking', 1);
      if (cut) d.interrupt();
      return run(d, 'idle', 2);
    };
    expect(after('hi').pitch).toBeGreaterThan(0.02);
    expect(after('hi').browInnerUp).toBeGreaterThan(0.1);
    expect(after('what about the war', false, 'Yes.').pitch).toBeGreaterThan(0.01);
    expect(after('my dad passed away').pitch).toBe(0);
    expect(after('hi', true).pitch).toBe(0);
    expect(turnEnd('neutral', false, () => 0)[0]!.morphs!.mouthSmileLeft).toBe(0.2);
  });

  it('keeps the head still with reduced motion', () => {
    const r = new Reactions();
    r.reducedMotion = true;
    r.play({ nod: 3, onset: 0.1, hold: 0.1, release: 0.1 }, 0.1);
    for (let i = 0; i < 20; i++) expect(r.update(0.05).pitch).toBe(0);
  });

  it('nods at a pause inside a sentence only now and then, and never repeats a thinking variant', () => {
    const life = new FaceLife(() => 0.4);
    const gaze = new Gaze();
    const depth = (state: 'hearing' | 'thinking', seconds: number) => {
      life.setState(state);
      let low = 0;
      for (let i = 0; i < seconds * 30; i++) low = Math.min(low, life.update(1 / 30, gaze).headPitch);
      return -low;
    };
    depth('hearing', 3);
    const first = depth('thinking', 0.4);
    depth('hearing', 0.5);
    expect(depth('thinking', 0.4)).toBeLessThan(first - 0.02);
  });
});

describe('speaking', () => {
  const reply = (text: string, setup: (d: ExpressionDirector) => void = () => {}, seconds = 4) => {
    const d = new ExpressionDirector(undefined, () => 0.1);
    d.setAutomatic(true);
    setup(d);
    d.replyDelta(text);
    const peak: Record<string, number> = { pitch: 0 };
    for (let i = 0; i < seconds * 30; i++) {
      const f = d.update(1 / 30, 'speaking');
      for (const [k, v] of Object.entries(f.morphs)) peak[k] = Math.max(peak[k] ?? 0, v);
      peak.pitch = Math.max(peak.pitch!, Math.abs(f.pitch));
    }
    return { d, peak };
  };
  const idle = (d: ExpressionDirector) => {
    const peak: Record<string, number> = {};
    for (let i = 0; i < 60; i++) for (const [k, v] of Object.entries(d.update(1 / 30, 'idle').morphs)) peak[k] = Math.max(peak[k] ?? 0, v);
    return peak;
  };

  it('frowns through a wh-question and raises at the end of any other', () => {
    expect(reply('What do you do?').peak.browDownLeft).toBeCloseTo(0.2);
    expect(reply('Do you code?').peak.browInnerUp).toBeCloseTo(0.3);
    expect(reply('Do you code?', (d) => d.visitorMood('sad')).peak.browInnerUp ?? 0).toBe(0);
  });

  it('keeps smiles small while talking, and the liveliness sets how big', () => {
    const smile = (l: string) => reply('Thanks!', (d) => d.setLiveliness(l)).peak.mouthSmileLeft!;
    expect(smile('normal')).toBeLessThanOrEqual(0.5);
    expect(smile('lively')).toBeLessThanOrEqual(0.5);
    expect(smile('calm')).toBeLessThan(smile('normal'));
    expect(reply('Awesome!', (d) => d.setLiveliness('calm')).d.player.current).not.toBe('grin');
    expect(reply('Wow!').peak.jawOpen).toBeUndefined();
  });

  it('shows the wry smirk after a joke, a smile on a head without it, neither at sad news', () => {
    const after = (setup: (d: ExpressionDirector) => void) => {
      const { d } = reply('I only do puns.', setup, 1);
      d.joke();
      return idle(d);
    };
    expect(after(() => {}).mouthSmirkRight).toBeGreaterThan(0.4);
    expect(after((d) => (d.hasSmirk = false)).mouthSmileLeft).toBeGreaterThan(0.3);
    expect(after((d) => d.visitorMood('sad')).mouthSmirkRight).toBeUndefined();
  });

  it('reads a little bigger on a kiosk, and knows a long reply', () => {
    const near = reply('Do you code?').peak.browInnerUp!;
    expect(reply('Do you code?', (d) => (d.farView = true)).peak.browInnerUp).toBeCloseTo(near * 1.2);
    expect(reply('Yes.').d.longReply).toBe(false);
    expect(reply('a'.repeat(130)).d.longReply).toBe(true);
  });
});
