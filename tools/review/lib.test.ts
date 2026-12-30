import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { collect, render, renderDone, type Bead } from './lib.ts';

const dir = mkdtempSync(join(tmpdir(), 'review-'));
const put = (file: string, text = '') => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
put('new/a-before.png');
put('new/a-after.png');
put('new/clip one.mp4');
put('new/review.json', JSON.stringify({ title: 'New <thing>', bead: 'x-2', questions: ['Better?'], urls: ['http://localhost:5173/?head=a', 'https://example.com'] }));
put('old/o.png');
put('mentioned/m.png');
put('stray/s.png');
const beads: Bead[] = [
  { id: 'x-1', title: 'Owyn: review old', status: 'closed', labels: ['review'], close_reason: 'Approved', description: 'see review/old/' },
  { id: 'x-2', title: 'Owyn: review new', status: 'open', created_at: '2026-01-02T00:00:00Z' },
  { id: 'x-3', title: 'Owyn: review mentioned', status: 'open', labels: ['review'], description: 'share review/mentioned/. review/../..', created_at: '2026-01-01T00:00:00Z' },
];
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('review index', () => {
  const found = collect(dir, beads);
  const html = render(found);

  it('lists pending items newest first, closed ones as done, the rest as other folders', () => {
    expect(found.items.filter((i) => !i.done).map((i) => i.bead?.id)).toEqual(['x-2', 'x-3']);
    expect(found.items.find((i) => i.done)?.done).toBe('Approved');
    expect(found.other.map((f) => f.name)).toEqual(['stray']);
  });

  it('pairs before/after, escapes text, links relatively and keeps only local URLs', () => {
    expect(html).toContain('<div class="pair">');
    expect(html).toContain('<video controls preload="metadata" src="new/clip%20one.mp4">');
    expect(html).toContain('New &#60;thing&#62;');
    expect(html).toContain('http://localhost:5173/?head=a');
    expect(html).not.toContain('example.com');
  });

  it('keeps done items and other folders off the main page, on done.html', () => {
    const done = renderDone(found);
    expect(html).not.toContain('old/o.png');
    expect(html).not.toContain('stray/s.png');
    expect(html).toContain('<a href="done.html">Done (1) and other folders</a>');
    expect(done).toContain('Done (1)');
    expect(done).toContain('Approved');
    expect(done).toContain('old/o.png');
    expect(done).toContain('stray/s.png');
    expect(done).not.toContain('new/a-before.png');
  });
});
