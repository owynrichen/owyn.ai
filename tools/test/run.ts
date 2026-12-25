// Runs a tool that works on import: with these arguments, fresh each time.
import { vi } from 'vitest';

export class Exit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

/** `script` names argv[1]: tools that check it only run when it ends in their own file name. */
export async function run<T>(load: () => Promise<T>, args: string[] = [], script = 'script.ts'): Promise<T> {
  return runWithArgv(load, args, `/repo/${script}`);
}

async function runWithArgv<T>(load: () => Promise<T>, args: string[], script: string): Promise<T> {
  vi.resetModules();
  const argv = process.argv;
  process.argv = ['node', script, ...args];
  const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Exit(Number(code ?? process.exitCode ?? 0));
  });
  try {
    return await load();
  } finally {
    process.argv = argv;
    exit.mockRestore();
  }
}

/** Run a CLI and capture its output, exit code and any unexpected error. */
export async function runScript(load: () => Promise<unknown>, args: string[] = [], file = 'script') {
  const out: string[] = [];
  const err: string[] = [];
  const before = process.exitCode;
  process.exitCode = undefined;
  const spies = [
    vi.spyOn(console, 'log').mockImplementation((...a) => void out.push(a.join(' '))),
    vi.spyOn(console, 'warn').mockImplementation((...a) => void err.push(a.join(' '))),
    vi.spyOn(console, 'error').mockImplementation((...a) => void err.push(a.join(' '))),
  ];
  let code: number | undefined;
  let error: Error | undefined;
  try {
    await runWithArgv(load, args, file);
    code = Number(process.exitCode ?? 0);
  } catch (e) {
    if (e instanceof Exit) code = e.code;
    else error = e as Error;
  } finally {
    process.exitCode = before;
    spies.forEach((s) => s.mockRestore());
  }
  return { code, error, out: out.join('\n'), err: err.join('\n') };
}

/** Silences console output and returns it as lines. */
export function captureConsole() {
  const lines: string[] = [];
  const tables: unknown[] = [];
  for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(' ')));
  vi.spyOn(console, 'table').mockImplementation((t: unknown) => void tables.push(t));
  return { lines, tables, out: () => lines.join('\n') };
}
