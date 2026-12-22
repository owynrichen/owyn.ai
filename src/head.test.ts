import { describe, expect, it } from 'vitest';
import { DEFAULT_HEAD_URL, headUrl } from './head';

describe('headUrl', () => {
  it('loads a named candidate from /models/ in dev', () => {
    expect(headUrl('head-owyn-a3', true)).toBe('/models/head-owyn-a3.glb');
    expect(headUrl('head-owyn-a3.glb', true)).toBe('/models/head-owyn-a3.glb');
  });
  it('ignores the param in production builds', () => {
    expect(headUrl('head-owyn-a3', false)).toBe(DEFAULT_HEAD_URL);
  });
  it('rejects paths, URLs and traversal', () => {
    for (const bad of ['../secret', 'a/b', 'https://evil.example/x', '//evil/x', '..', '', 'x'.repeat(80), 'a..b']) {
      expect(headUrl(bad, true)).toBe(DEFAULT_HEAD_URL);
    }
    expect(headUrl(null, true)).toBe(DEFAULT_HEAD_URL);
  });
});
