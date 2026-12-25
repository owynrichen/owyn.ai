import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default mergeConfig(viteConfig, defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,js}', 'server/src/**/*.ts', 'shared/**/*.ts', 'tools/**/*.{ts,mjs}', 'scripts/**/*.ts'],
      exclude: ['**/*.test.{ts,mjs}', '**/test/**', '**/*.d.ts'],
      reporter: ['text', 'json-summary', 'html'],
      // The floor only goes up: raise it when coverage rises (docs/architecture/testing.md). Target 90 (branches 85).
      thresholds: { lines: 36, statements: 35, functions: 29, branches: 35 },
    },
  },
}));
