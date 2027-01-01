import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { drift, PUBLIC, RECORD, record, setting, tagline } from './set';

let root = '';
const at = (f: string) => path.join(root, f);
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('the icon set', () => {
  it('takes its words from the link description', () => {
    expect(tagline('<meta property="og:description" content="A. B." />')).toBe('A. B.');
    expect(() => tagline('<html>')).toThrow('og:description');
  });

  it('sets them by their place: the clause after the first comma and the last sentence bold, the middle small', () => {
    const shown = setting('A copy, just because. A voice. Not real.').map((s) => [s.small, s.words.map((w) => (w.bold ? w.word.toUpperCase() : w.word)).join(' ')]);
    expect(shown).toEqual([[false, 'A copy, JUST BECAUSE.'], [true, 'A voice.'], [false, 'NOT REAL.']]);
  });

  it('sees a changed head, words or file', () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-icons-'));
    for (const f of [...Object.values(PUBLIC), RECORD]) fs.mkdirSync(path.dirname(at(f)), { recursive: true });
    for (const f of Object.values(PUBLIC)) fs.writeFileSync(at(f), f);
    fs.writeFileSync(at('index.html'), '<meta property="og:description" content="Old words." />');
    const live = { head: 'head-owyn-c1', sha256: 'abc' };
    fs.writeFileSync(at(RECORD), JSON.stringify(record(root, live)));
    expect(drift(root, live)).toEqual([]);
    fs.writeFileSync(at('index.html'), '<meta property="og:description" content="New words." />');
    fs.rmSync(at('public/og.jpg'));
    expect(drift(root, { head: 'head-owyn-c2', sha256: 'abc' })).toEqual([
      'head is head-owyn-c1, should be head-owyn-c2',
      'tagline is Old words., should be New words.',
      'public/og.jpg is not the file that was rendered',
    ]);
  });
});
