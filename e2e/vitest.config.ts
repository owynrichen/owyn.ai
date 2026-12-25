import { defineConfig } from 'vitest/config';

// Browser smoke tests (npm run test:browser; docs/architecture/testing.md). Separate from `npm test`: they need Chrome.
export default defineConfig({
  test: {
    root: new URL('..', import.meta.url).pathname,
    include: ['e2e/**/*.e2e.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
