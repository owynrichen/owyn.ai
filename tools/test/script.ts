// Test helper: runs a CLI script that does its work on import, with argv set and process.exit caught.
import { vi } from 'vitest';

class Exit {
  constructor(public code: number) {}
}

export async function runScript(load: () => Promise<unknown>, args: string[] = [], file = 'script') {
  const out: string[] = [];
  const err: string[] = [];
  const argv = process.argv;
  const before = process.exitCode;
  process.argv = ['node', file, ...args];
  process.exitCode = undefined;
  const spies = [
    vi.spyOn(console, 'log').mockImplementation((...a) => void out.push(a.join(' '))),
    vi.spyOn(console, 'warn').mockImplementation((...a) => void err.push(a.join(' '))),
    vi.spyOn(console, 'error').mockImplementation((...a) => void err.push(a.join(' '))),
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Exit(Number(code ?? process.exitCode ?? 0));
    }),
  ];
  let code: number | undefined;
  let error: Error | undefined;
  try {
    vi.resetModules();
    await load();
    code = Number(process.exitCode ?? 0);
  } catch (e) {
    if (e instanceof Exit) code = e.code;
    else error = e as Error;
  } finally {
    process.argv = argv;
    process.exitCode = before;
    spies.forEach((s) => s.mockRestore());
  }
  return { code, error, out: out.join('\n'), err: err.join('\n') };
}
