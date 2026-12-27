import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listModels } from '../src/models.ts';
import { modelName } from '../../shared/models.ts';

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), 'owyn-models-'));
  const a = join(root, 'a');
  const b = join(root, 'b');
  mkdirSync(a);
  mkdirSync(b);
  writeFileSync(join(root, 'secret.glb'), 'x');
  for (const f of ['head-owyn-b1.glb', 'head.glb', 'head-owyn-a9.glb', 'body.glb', 'body-owyn-a1.glb', 'notes.txt', '.hidden.glb', 'bad name.glb', 'x.y.glb']) writeFileSync(join(a, f), 'abc');
  mkdirSync(join(a, 'dir.glb'));
  mkdirSync(join(a, 'sub'));
  writeFileSync(join(a, 'sub', 'deep.glb'), 'x');
  symlinkSync(join(root, 'secret.glb'), join(a, 'link.glb'));
  writeFileSync(join(b, 'head.glb'), 'longer'); // the first directory wins
  writeFileSync(join(b, 'head-owyn-a10.glb'), 'x');
  return { root, a, b };
};

describe('listModels', () => {
  it('lists plain *.glb names (no bodies) with sizes, head first, natural order', async () => {
    const { a, b } = fixture();
    expect(await listModels([a, b])).toEqual([
      { name: 'head', bytes: 3 },
      { name: 'head-owyn-a9', bytes: 3 },
      { name: 'head-owyn-a10', bytes: 1 },
      { name: 'head-owyn-b1', bytes: 3 },
    ]);
  });
  it('skips missing directories and never leaves the given ones', async () => {
    const { root, a } = fixture();
    const names = (await listModels([join(root, 'missing'), a, join(a, '..', 'a')])).map((m) => m.name);
    expect(names).not.toContain('secret');
    expect(names).not.toContain('link');
    expect(names).not.toContain('deep');
    expect(names).not.toContain('dir');
  });
});

describe('modelName', () => {
  it('accepts plain names, with or without .glb', () => {
    expect(modelName('head-owyn-a6-preview')).toBe('head-owyn-a6-preview');
    expect(modelName('head-owyn-a9.glb')).toBe('head-owyn-a9');
  });
  it('rejects paths, URLs, dots and traversal', () => {
    for (const bad of ['../secret', 'a/b', 'a\\b', 'https://evil.example/x', '//evil/x', '..', '', '.x', 'a..b', 'a.b', 'x'.repeat(80), null]) expect(modelName(bad)).toBe(null);
  });
});
