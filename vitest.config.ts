import { availableParallelism, loadavg } from 'node:os';
import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// On a shared, busy machine: only the workers there are free cores for (never fewer than two). CI and an idle machine
// get vitest's own number.
const cores = availableParallelism();
const free = Math.floor(cores - loadavg()[0]!);

export default mergeConfig(viteConfig, defineConfig({
  test: {
    maxWorkers: Math.min(Math.max(free, 2), Math.max(cores - 1, 1)),
    // guards against hangs, not speed checks: the heavy tests take many times longer under coverage on a loaded machine
    testTimeout: 120_000,
    hookTimeout: 120_000,
    expect: { poll: { timeout: 30_000 } },
    setupFiles: ['tools/test/setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,js}', 'server/src/**/*.ts', 'shared/**/*.ts', 'tools/**/*.{ts,mjs}', 'scripts/**/*.ts'],
      exclude: [
        '**/*.test.{ts,mjs}', '**/test/**', '**/*.d.ts', // tests and their helpers
        // verification harnesses run by hand against real Chrome, a running server or live providers: test code, not product
        'scripts/check-*.ts', 'scripts/smoke-*.ts', 'tools/webgpu/page.ts', 'tools/webgpu/parity.ts',
        'tools/expressions/clips.ts', // films the client in a real Chrome
        'tools/icons/make.ts', // draws the icons in a real Chrome; server/test/web-meta.test.ts checks what it made
      ],
      reporter: ['text', 'json-summary', 'html'],
      // The floor only goes up: raise it when coverage rises (docs/architecture/testing.md). Never below 90 (branches 85).
      thresholds: { lines: 96, statements: 95, functions: 95, branches: 88 },
    },
  },
}));
