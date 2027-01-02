// What each part of the page takes of a picture's time on the processor, for ?perf=1. Nothing is timed until someone asks.

export type Spans = Record<string, number>;
let on: Spans | null = null;
let under = 0;

/** starts collecting for one picture (null: stops) */
export const collect = (into: Spans | null) => void ((on = into), (under = 0));

/** Runs `fn`, its time counted as `part`'s; what is timed inside it is not counted twice. */
export function span<T>(part: string, fn: () => T): T {
  const into = on;
  if (!into) return fn();
  const outer = under, t0 = performance.now();
  under = 0;
  try {
    return fn();
  } finally {
    const ms = performance.now() - t0;
    into[part] = (into[part] ?? 0) + ms - under;
    under = outer + ms;
  }
}
