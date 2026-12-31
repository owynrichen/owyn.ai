// @vitest-environment jsdom
// "Remember me": what counts as a request and a name (shared/remember.ts), and what the browser keeps (src/remember.ts).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanName, matchMemory } from '../../shared/remember';
import { canRemember, forget, remember, remembered, REMEMBER_KEY } from '../remember';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('what is asked', () => {
  it.each([
    ["Remember me, I'm Sam.", 'Sam'],
    ['remember me i am sam please', 'Sam'],
    ['Can you remember me? My name is Mary-Jane.', 'Mary-Jane'],
    ['Please remember me. My name is Mary-Jane.', 'Mary-Jane'],
    ['Hi, remember me as José', 'José'],
    ['Remember my name is O’Brien', "O'Brien"],
    ["I'm Dr. Ada Lovelace, remember me", 'Dr. Ada Lovelace'],
    ['remember me', null],
    ["Remember me, I'm going to bed", null],
    ["Remember me, I'm the guy from yesterday", null],
  ])('%s', (text, name) => {
    const m = matchMemory(text);
    expect(m).toEqual({ remember: name });
  });

  it('forgets', () => {
    for (const t of ['Forget me.', 'please forget my name', 'forget about me now']) expect(matchMemory(t)).toEqual({ forget: true });
  });

  it('leaves talk about remembering alone', () => {
    for (const t of ['Do you remember me?', 'forget it', 'Forget me not is my favourite flower', 'I remember my name is on the list of people who were there yesterday', 'x'.repeat(130)]) expect(matchMemory(t)).toBeNull();
  });

  it('takes only names', () => {
    for (const bad of [42, '', 'R2D2', 'a b', 'one two three four', 'x'.repeat(41), 'Sam; drop table']) expect(cleanName(bad)).toBeNull();
  });
});

describe('what the browser keeps', () => {
  it('keeps the name and the day for a year', () => {
    const day = new Date('2026-12-30T10:00:00Z');
    expect(canRemember()).toBe(true);
    expect(remember('sam', day)).toEqual({ name: 'Sam', since: '2026-12-30' });
    expect(JSON.parse(localStorage.getItem(REMEMBER_KEY)!)).toEqual({ v: 1, name: 'Sam', since: '2026-12-30' });
    expect(remembered(new Date('2027-12-29T23:00:00Z'))).toEqual({ name: 'Sam', since: '2026-12-30' });
    expect(remembered(new Date('2027-12-30T00:00:00Z'))).toBeNull();
    expect(localStorage.getItem(REMEMBER_KEY)).toBeNull();
    expect(remember('42')).toBeNull();
    remember('Sam');
    forget();
    expect(remembered()).toBeNull();
  });

  it('removes what it cannot read', () => {
    for (const bad of ['{', '{"v":2,"name":"Sam","since":"2026-12-30"}', '{"v":1,"name":"Sam"}']) {
      localStorage.setItem(REMEMBER_KEY, bad);
      expect(remembered()).toBeNull();
      expect(localStorage.getItem(REMEMBER_KEY)).toBeNull();
    }
  });

  it('copes with blocked storage', () => {
    vi.stubGlobal('localStorage', undefined);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('blocked'); } });
    expect(canRemember()).toBe(false);
    expect(remember('Sam')).toBeNull();
    expect(remembered()).toBeNull();
    expect(() => forget()).not.toThrow();
  });
});
