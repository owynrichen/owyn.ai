// Runs a tool that works on import: with these arguments, fresh each time.
import { vi } from 'vitest';

export class Exit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

/** `script` names argv[1]: tools that check it only run when it ends in their own file name. */
export async function run<T>(load: () => Promise<T>, args: string[] = [], script = 'script.ts'): Promise<T> {
  vi.resetModules();
  const argv = process.argv;
  process.argv = ['node', `/repo/${script}`, ...args];
  const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Exit(Number(code ?? 0));
  });
  try {
    return await load();
  } finally {
    process.argv = argv;
    exit.mockRestore();
  }
}

/** Silences console output and returns it as lines. */
export function captureConsole() {
  const lines: string[] = [];
  const tables: unknown[] = [];
  for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(' ')));
  vi.spyOn(console, 'table').mockImplementation((t: unknown) => void tables.push(t));
  return { lines, tables, out: () => lines.join('\n') };
}
