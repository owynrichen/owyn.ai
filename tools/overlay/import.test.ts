import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/script';
import { beadOf, clock, parseNotes, type Note } from './notes';

const calls = vi.hoisted(() => [] as string[][]);
vi.mock('node:child_process', () => ({ execFileSync: (cmd: string, args: string[]) => (calls.push([cmd, ...args]), 'owyn-vwb.99\n') }));

const note = (over: Partial<Note> = {}): Note => ({ id: 'n-001', t: 12.345, clip: 'reading', head: 'head-owyn-b10', mode: 'lips', text: 'smile  too\nflat', word: 'peppers', phone: 'EH1', gaps: [{ measure: 'cornerUp', his: 6, ours: 2.04 }], ...over });
const file = (notes: unknown[]) => ({ kind: 'overlay-notes', notes });

describe('notes', () => {
  it('keeps only well-formed notes', () => {
    expect(parseNotes(null)).toEqual([]);
    expect(parseNotes({ kind: 'other', notes: [note()] })).toEqual([]);
    expect(parseNotes(file([note(), null, note({ id: '../x' }), note({ text: ' ' }), note({ clip: 'a b' }), note({ t: NaN })]))).toEqual([note({ text: 'smile too flat' })]);
  });
  it('writes a bead with the moment, the sound and the numbers', () => {
    const { title, description } = beadOf(parseNotes(file([note({ id: 'n-002', t: 70, word: undefined, phone: undefined, gaps: undefined }), note({ gaps: [{ measure: 'cornerUp', his: 6, ours: 2.04 }, { measure: 'bogus' as never, his: 1, ours: 1 }] })])));
    expect(title).toContain('2 on head-owyn-b10');
    expect(description).toContain('- reading 0:12.35, head-owyn-b10, lips ("peppers", sound EH1): smile too flat\n  Measured there: mouth corners up 2.0 mm (Owyn 6.0)\n- reading 1:10.00, head-owyn-b10, lips: smile too flat\n');
    expect(description).not.toContain('bogus');
    expect(clock(61.5)).toBe('1:01.50');
  });
});

describe('overlay:import', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-notes-'));
    fs.mkdirSync(path.join(dir, 'video-overlay'));
    vi.stubEnv('OWYN_REVIEW_DIR', dir);
    vi.stubEnv('HOME', dir);
    calls.length = 0;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const imp = (...args: string[]) => runScript(() => import('./import'), args);

  it('files the notes in Downloads once', async () => {
    expect((await imp()).out).toContain('No new notes in 0 file(s)');
    fs.mkdirSync(path.join(dir, 'Downloads'));
    fs.writeFileSync(path.join(dir, 'Downloads/overlay-notes-1.json'), JSON.stringify(file([note()])));
    fs.writeFileSync(path.join(dir, 'Downloads/other.json'), 'not json');
    expect((await imp()).out).toContain('✓ owyn-vwb.99: 1 note(s)');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.slice(0, 2)).toEqual(['bd', 'create']);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'video-overlay/notes.json'), 'utf8'))[0]).toMatchObject({ id: 'n-001', bead: 'owyn-vwb.99' });
    // a later download holds the old notes too
    const later = path.join(dir, 'later.json');
    fs.writeFileSync(later, JSON.stringify(file([note(), note({ id: 'n-002', text: 'brows' })])));
    expect((await imp(later)).out).toContain('1 note(s)');
    expect(calls[1]!.join(' ')).not.toContain('flat');
    expect((await imp(later)).out).toContain('No new notes');
  });
});
