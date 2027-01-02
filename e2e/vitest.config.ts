import { defineConfig } from 'vitest/config';

// Browser smoke tests (npm run test:browser; docs/architecture/testing.md). Separate from `npm test`: they need Chrome.
export default defineConfig({
  test: {
    root: new URL('..', import.meta.url).pathname,
    include: ['e2e/**/*.e2e.ts'],
    // a guard against hangs, not a speed check: software GL on a busy machine is many times slower
    testTimeout: 400_000,
    hookTimeout: 300_000,
    fileParallelism: false,
  },
});
