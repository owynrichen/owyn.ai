// Error containment (docs/architecture/security.md#input-handling-and-crash-containment): a bug hit by one visitor
// closes that visitor's connection and is counted; it never ends the process for everyone else.

/** Where an error was caught. `uncaught` and `rejection` got past every handler: always a bug to fix. */
export const ERROR_SCOPES = ['http', 'upgrade', 'ws', 'timer', 'stt_stream', 'turn', 'uncaught', 'rejection'] as const;
export type ErrorScope = (typeof ERROR_SCOPES)[number];

export type Contain = (scope: ErrorScope, err: unknown) => void;

const word = (x: unknown) => (typeof x === 'string' && /^\w{1,60}$/.test(x) ? x : '');

/** The error's type, code and top stack frames. Never its message, which can quote what the visitor sent. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return `non-error ${typeof err}`;
  const message = String(err.message);
  const stack = String(err.stack ?? '');
  const at = stack.indexOf(message);
  const frames = (at < 0 ? '' : stack.slice(at + message.length))
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^at .+:\d+:\d+\)?$/.test(l))
    .slice(0, 3);
  return [word(err.name) || 'Error', word((err as NodeJS.ErrnoException).code), ...frames].filter(Boolean).join(' ');
}

export function createContain(count: (scope: ErrorScope) => void, log: (msg: string) => void = (m) => console.error(m)): Contain {
  return (scope, err) => {
    count(scope);
    log(`contained error (${scope}): ${describeError(err)}`);
  };
}

/**
 * The last resort, for errors no handler caught. Once serving, the process stays up: exiting would hand one visitor
 * an outage for everybody. Before that (a port in use, bad config) it exits as Node would.
 */
export function installProcessGuards(contain: Contain, serving: () => boolean) {
  const handle = (scope: 'uncaught' | 'rejection') => (err: unknown) => {
    if (serving()) return contain(scope, err);
    console.error('startup failed:', err);
    process.exit(1);
  };
  process.on('uncaughtException', handle('uncaught'));
  process.on('unhandledRejection', handle('rejection'));
}
