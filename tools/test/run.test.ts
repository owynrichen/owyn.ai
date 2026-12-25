import { describe, expect, it } from 'vitest';
import { Exit, run, runScript } from './run.ts';

describe('script test helpers', () => {
  it('restores argv and exitCode and captures output and an implicit exit code', async () => {
    const argv = process.argv;
    const before = process.exitCode;
    const result = await runScript(async () => {
      expect(process.argv.slice(1)).toEqual(['tool.ts', 'arg']);
      console.log('hello', 1);
      console.warn('warning');
      console.error('error');
      process.exitCode = 7;
      process.exit();
    }, ['arg'], 'tool.ts');
    expect(result).toEqual({ code: 7, error: undefined, out: 'hello 1', err: 'warning\nerror' });
    expect(process.argv).toBe(argv);
    expect(process.exitCode).toBe(before);
  });

  it('returns unexpected errors and lets run propagate explicit exits', async () => {
    const error = new Error('failure');
    expect((await runScript(async () => { throw error; })).error).toBe(error);
    await expect(run(async () => process.exit(3))).rejects.toEqual(new Exit(3));
  });
});
