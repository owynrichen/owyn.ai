import { describe, expect, it } from 'vitest';
import { ExpressionDirector, type DirectorState } from './expressions';
import { faceRig, smileOf } from './facerig';
import { FaceLife } from './life';
import { Gaze } from './gaze';
import { MouthDriver } from './mouth';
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
