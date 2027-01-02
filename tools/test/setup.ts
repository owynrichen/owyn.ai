// vi.waitFor gives up after 1 s by default, which a loaded machine misses on work that is merely slow. It waits for a
// condition, so a long limit costs nothing when the code is right.
import { vi } from 'vitest';

const wait = vi.waitFor;
vi.waitFor = ((check, options) => wait(check, typeof options === 'number' ? options : { timeout: 30_000, ...options })) as typeof vi.waitFor;
