import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main, pipeRedacted, redact, secretValues } from './redact';

// made-up values, assembled so secret scanners don't read them as keys
const KEY = ['abcd', 'efgh', '1234', '5678'].join('');

afterEach(() => vi.restoreAllMocks());

function captured() {
  const out: string[] = [];
  for (const s of [process.stdout, process.stderr]) vi.spyOn(s, 'write').mockImplementation((chunk) => (out.push(String(chunk)), true));
  return () => out.join('');
}

describe('redact', () => {
  it('takes only long values of secret-named variables, longest first', () => {
    expect(secretValues({ CF_API_TOKEN: KEY, ELEVENLABS_API_KEY: `${KEY}-more`, LLM_MODEL: 'some-model-name', X_KEY: 'short', EMPTY_SECRET: undefined, KEYBOARD: 'qwertyuiop' })).toEqual([`${KEY}-more`, KEY]);
  });

  it('masks known values anywhere, also URL-encoded', () => {
    expect(redact(`failed for ${KEY}!`, [KEY])).toBe('failed for [redacted]!');
    expect(redact('u?k=a%2Fb%3Dcdefgh', ['a/b=cdefgh'])).toBe('u?k=[redacted]');
  });

  it.each([
    [`CF_API_TOKEN=${KEY}`, 'CF_API_TOKEN=[redacted]'],
    [`export LLM_API_KEY='${KEY}'`, 'export LLM_API_KEY=[redacted]'],
    [`{"TURNSTILE_SECRET": "${KEY} x"}`, '{"TURNSTILE_SECRET": [redacted]}'],
    [`authorization: Bearer ${KEY}`, 'authorization: Bearer [redacted]'],
    [`key ${'sk_'}${KEY}${KEY}`, 'key [redacted]'],
    [`${'gh'}p_${KEY}${KEY}`, '[redacted]'],
    [`${'AGE-SECRET-'}KEY-1ABC`, '[redacted]'],
    ['spent today $0.0123, 5 tokens', 'spent today $0.0123, 5 tokens'],
    ['LLM_MODEL=@cf/google/gemma', 'LLM_MODEL=@cf/google/gemma'],
  ])('%#: masks by name or format', (line, masked) => expect(redact(line)).toBe(masked));

  it('masks a value split across chunks', async () => {
    const from = new PassThrough();
    const to = new PassThrough();
    const done = pipeRedacted(from, to, [KEY]);
    from.write(`a ${KEY.slice(0, 5)}`);
    from.end(`${KEY.slice(5)} b\nlast`);
    await done;
    to.end();
    expect((await to.toArray()).join('')).toBe('a [redacted] b\nlast\n');
  });

  it('runs a command, masks both streams and passes the exit code on', async () => {
    const text = captured();
    const env = { PATH: process.env.PATH, MY_TOKEN: KEY };
    expect(await main([process.execPath, '-e', 'console.log(process.env.MY_TOKEN); console.error("e " + process.env.MY_TOKEN); process.exit(3)'], env)).toBe(3);
    expect(text()).not.toContain(KEY);
    expect(text()).toContain('e [redacted]');
    expect(await main([process.execPath, '-e', 'process.kill(process.pid, "SIGTERM"); setTimeout(() => {}, 5000)'], env)).toBe(143);
    expect(await main(['/nonexistent/command'], env)).toBe(127);
  });

  it('filters stdin without a command', async () => {
    const text = captured();
    const stdin = new PassThrough();
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(stdin as never);
    stdin.end(`A_KEY=${KEY}\n`);
    expect(await main([], {})).toBe(0);
    expect(text()).toBe('A_KEY=[redacted]\n');
  });
});
