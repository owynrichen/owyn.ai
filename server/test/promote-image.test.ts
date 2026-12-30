import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const script = 'scripts/promote-image.py';
const original = readFileSync('deploy/k8s/overlays/prod/kustomization.yaml', 'utf8');
const digest = `sha256:${'a'.repeat(64)}`;
const tag = 'test-123';
const dirs: string[] = [];

function fixture(content = original): string {
  const dir = mkdtempSync(join(tmpdir(), 'promote-test-'));
  dirs.push(dir);
  const file = join(dir, 'kustomization.yaml');
  writeFileSync(file, content);
  return file;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('promotion image edit', () => {
  it('changes only the app tag and digest and is idempotent', () => {
    const file = fixture();
    const expected = original.replace(
      /(- digest: )sha256:[0-9a-f]{64}(\n  name: ghcr\.io\/owynrichen\/owyn\.ai\n  newTag: )"?[A-Za-z0-9._-]+"?/,
      `$1${digest}$2"${tag}"`,
    );
    expect(expected).not.toBe(original);
    execFileSync('python3', [script, file, tag, digest]);
    expect(readFileSync(file, 'utf8')).toBe(expected);
    execFileSync('python3', [script, file, tag, digest]);
    expect(readFileSync(file, 'utf8')).toBe(expected);
  });

  it('quotes an all-digit tag so YAML keeps it a string', () => {
    const file = fixture();
    execFileSync('python3', [script, file, '6369459', digest]);
    expect(readFileSync(file, 'utf8')).toContain('  newTag: "6369459"\n');
    execFileSync('python3', [script, file, tag, digest]);
    expect(readFileSync(file, 'utf8')).toContain(`  newTag: "${tag}"\n`);
  });

  it.each([
    ['missing app', original.replace('  name: ghcr.io/owynrichen/owyn.ai\n', '  name: another\n'), tag, digest],
    ['duplicate app', original.replace('images:\n', `images:\n- digest: ${digest}\n  name: ghcr.io/owynrichen/owyn.ai\n  newTag: old\n`), tag, digest],
    ['unexpected field', original.replace('  name: ghcr.io/owynrichen/owyn.ai\n', '  newName: other\n  name: ghcr.io/owynrichen/owyn.ai\n'), tag, digest],
    ['bad tag', original, 'bad tag', digest],
    ['bad digest', original, tag, 'sha256:abcd'],
  ])('rejects %s without modifying the file', (_name, content, newTag, newDigest) => {
    const file = fixture(content);
    const result = spawnSync('python3', [script, file, newTag, newDigest]);
    expect(result.status).not.toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(content);
  });
});
