import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { asset } from './assets';

const manifest = { '/models/head.glb': 'abc', '/camera/x.task': 'def' };

describe('asset URLs', () => {
  it('adds the hash to a path or a full URL, and leaves the rest alone', () => {
    expect(asset('/models/head.glb', manifest)).toBe('/models/head.glb?v=abc');
    expect(asset('https://owyn.ai/camera/x.task', manifest)).toBe('https://owyn.ai/camera/x.task?v=def');
    expect(asset('camera/x.task', manifest)).toBe('camera/x.task?v=def');
    for (const url of ['/models/other.glb', '/models/head.glb?v=1', '/models/head.glb#a']) expect(asset(url, manifest)).toBe(url);
    expect(asset('/models/head.glb')).toBe('/models/head.glb'); // no manifest outside a build
  });

  it('is used by every module that loads a file from public/', () => {
    const dirs = readdirSync('public', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    const path = new RegExp(`(['"\`]/|\\$\\{(m\\.)?base\\})(${dirs.join('|')}|wasm)/|_URL\\b|\\broomUrl\\(|info\\.url|src\\.url`);
    const load = /\b(fetch|loadAsync|createFromOptions)\(/;
    const missing = (readdirSync('src', { recursive: true }) as string[])
      // head.ts only names head URLs; avatar.ts loads them
      .filter((f) => f.endsWith('.ts') && !f.includes('test') && f !== 'head.ts')
      .filter((f) => {
        const s = readFileSync(join('src', f), 'utf8');
        return load.test(s) && path.test(s) && !/from '(\.\.?\/)+assets'/.test(s);
      });
    expect(missing).toEqual([]);
  });
});
