import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// an invalid workflow file fails on GitHub only after the push, without running anything
describe('GitHub workflows', () => {
  it.each(readdirSync('.github/workflows'))('%s is valid YAML', (file) => {
    expect(parse(readFileSync(`.github/workflows/${file}`, 'utf8'))).toHaveProperty('jobs');
  });
});
