import { describe, expect, it } from 'vitest';
import { DEFAULT_HEAD_URL, headUrl } from './head';

const list = ['head', 'head-owyn-a3', 'head-owyn-a6-preview'];

describe('headUrl', () => {
  it('loads a listed model from /models/', () => {
    expect(headUrl('head-owyn-a3', list)).toBe('/models/head-owyn-a3.glb');
    expect(headUrl('head-owyn-a3.glb', list, false)).toBe('/models/head-owyn-a3.glb');
  });
  it('only allows names the server lists (also in production)', () => {
    expect(headUrl('head-owyn-a9', list, true)).toBe(DEFAULT_HEAD_URL);
    expect(headUrl('head-owyn-a6-preview', list, false)).toBe('/models/head-owyn-a6-preview.glb');
  });
  it('without the list: any plain name in dev, the default in production', () => {
    expect(headUrl('head-owyn-a3', null, true)).toBe('/models/head-owyn-a3.glb');
    expect(headUrl('head-owyn-a3', null, false)).toBe(DEFAULT_HEAD_URL);
  });
  it('rejects paths, URLs and traversal', () => {
    for (const bad of ['../secret', 'a/b', 'https://evil.example/x', '//evil/x', '..', '', 'x'.repeat(80), 'a..b']) {
      expect(headUrl(bad, [...list, bad], true)).toBe(DEFAULT_HEAD_URL);
    }
    expect(headUrl(null, list, true)).toBe(DEFAULT_HEAD_URL);
  });
});
